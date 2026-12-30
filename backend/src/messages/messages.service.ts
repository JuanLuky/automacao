import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { randomUUID } from "crypto";
import { Message, MessageOrigin, MessageTipo } from "./entities/message.entity";
import { Conversation } from "../conversations/entities/conversation.entity";
import { ConversationTipo } from "../conversations/enums/conversation-tipo.enum";
import { CreateMessageDto } from "./dto/create-message.dto";
import { EventsGateway } from "../websocket/events.gateway";
import { EvolutionService } from "../integrations/evolution/evolution.service";
import { MediaStorageService } from "./media-storage.service";
import { BotSessionsService } from "../bot-sessions/bot-sessions.service";
import { User, UserRole } from "../users/entities/user.entity";
import {
  UsuarioAutenticado,
  garantirAcessoConversa,
} from "../auth/usuario-autenticado";
import {
  Paginado,
  montarPaginado,
  normalizarPaginacao,
} from "../common/paginacao";

const LEGENDA_PADRAO_POR_TIPO: Record<string, string> = {
  [MessageTipo.IMAGEM]: "[imagem]",
  [MessageTipo.AUDIO]: "[áudio]",
  [MessageTipo.DOCUMENTO]: "[documento]",
  [MessageTipo.VIDEO]: "[vídeo]",
};

const MEDIATYPE_EVOLUTION_POR_TIPO: Record<
  string,
  "image" | "document" | "video" | "audio"
> = {
  [MessageTipo.IMAGEM]: "image",
  [MessageTipo.DOCUMENTO]: "document",
  [MessageTipo.VIDEO]: "video",
  [MessageTipo.AUDIO]: "audio",
};

// Extraído pra fora de create() pra ser reaproveitado por editar() — a
// mensagem editada precisa manter a mesma assinatura "*Nome - SETOR:*" que
// foi mandada da primeira vez.
function formatarNome(nome: string): string {
  const conectivos = ["da", "de", "do", "dos", "das"];

  return nome
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((parte) => !conectivos.includes(parte))
    .slice(0, 2)
    .map((parte) => parte.charAt(0).toUpperCase() + parte.slice(1))
    .join(" ");
}

// A Evolution API deriva o mimetype da mensagem de áudio que chega no
// WhatsApp pela EXTENSÃO do "fileName" que mandamos — não pelo campo
// "mimetype" nem pelo conteúdo real do arquivo (confirmado comparando o
// mimetype devolvido por ela pra um áudio gravado no navegador, nome
// "gravacao-...webm", vs um áudio de arquivo, nome "....mp3": os dois já
// tinham sido convertidos pra ogg/opus por normalizarAudioParaWhatsapp, mas
// só o primeiro voltou marcado "video/webm" — o cliente não toca isso como
// nota de voz). Por isso o nome do arquivo precisa refletir a extensão real
// depois da conversão, não a original.
function trocarExtensaoParaOgg(nomeArquivo: string | undefined): string | undefined {
  if (!nomeArquivo) return nomeArquivo;
  return `${nomeArquivo.replace(/\.[^./\\]+$/, "")}.ogg`;
}

function montarAssinatura(remetente: User | null): string | null {
  if (!remetente) return null;
  return `*${formatarNome(remetente.nome)}${
    remetente.departamento ? ` - ${remetente.departamento.nome}:` : ":"
  }*`;
}

// remoteJid que a Evolution API exige em Message.key pra editar/apagar: pra
// cliente é o telefone (sem @s.whatsapp.net em Conversation.telefone) com o
// sufixo de JID individual; pra grupo, Conversation.telefone já é o JID
// completo com @g.us (ver Conversation.telefone).
function construirRemoteJid(conversa: Conversation): string {
  return conversa.tipo === ConversationTipo.GRUPO
    ? conversa.telefone
    : `${conversa.telefone}@s.whatsapp.net`;
}

// Janelas de tempo que o próprio WhatsApp impõe (não a Evolution API) —
// editar: 15 minutos após o envio; apagar para todos: 60 horas. Checadas
// aqui pra bloquear antes de gastar uma chamada à Evolution API e devolver
// uma mensagem de erro clara, em vez de deixar a Evolution API recusar e
// estourar um erro genérico.
const JANELA_EDICAO_MS = 15 * 60 * 1000;
const HORAS_LIMITE_APAGAR = 60;
const JANELA_APAGAR_MS = HORAS_LIMITE_APAGAR * 60 * 60 * 1000;

// Nota acrescentada ao texto original quando o cliente edita uma mensagem
// num chat @lid: o Baileys usado pela Evolution API não decodifica o
// conteúdo novo nesse caso (ver editarPorEvolutionId), mas o WhatsApp ainda
// avisa QUAL mensagem foi editada — melhor sinalizar isso ao atendente do
// que ficar em silêncio.
const NOTA_EDICAO_CONTEUDO_DESCONHECIDO =
  "\n\n✏️Editada pelo cliente, confira direto no WhatsApp.";

type MessageSemSenha = Omit<Message, "atendente"> & {
  atendente?: Omit<User, "senha_hash"> | null;
};

// Mesmo padrão de UsersService: nunca deixar senha_hash sair na resposta
// HTTP nem no payload do evento de socket.
function semSenha(atendente: User): Omit<User, "senha_hash">;
function semSenha(atendente: User | null): Omit<User, "senha_hash"> | null;
function semSenha(
  atendente: User | null | undefined,
): Omit<User, "senha_hash"> | null | undefined {
  if (!atendente) {
    return atendente;
  }
  const { senha_hash: _senha_hash, ...resto } = atendente;
  return resto;
}

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    @InjectRepository(Message)
    private readonly messagesRepository: Repository<Message>,
    @InjectRepository(Conversation)
    private readonly conversationsRepository: Repository<Conversation>,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly eventsGateway: EventsGateway,
    private readonly evolutionService: EvolutionService,
    private readonly mediaStorage: MediaStorageService,
    private readonly botSessionsService: BotSessionsService,
  ) {}

  // Carrega a conversa e garante que o usuário do painel pode acessá-la
  // (isolamento por departamento — ver auth/usuario-autenticado.ts).
  private async buscarConversaDoUsuario(
    conversationId: string,
    usuario: UsuarioAutenticado,
  ): Promise<Conversation> {
    const conversa = await this.conversationsRepository.findOne({
      where: { id: conversationId },
    });
    if (!conversa) {
      throw new NotFoundException("Conversa não encontrada.");
    }
    garantirAcessoConversa(usuario, conversa);
    return conversa;
  }

  // Histórico paginado da mais recente pra mais antiga: pagina=1 traz as
  // últimas `por_pagina` mensagens (padrão 50, teto 100), pagina=2 as
  // anteriores, e assim por diante — o painel abre na página 1 e o botão
  // "carregar anteriores" busca as próximas. Dentro da página a ordem é
  // cronológica (ASC), pronta pra exibir. Antes devolvia o histórico
  // inteiro numa chamada (auditoria 17/12/2026, P1-4).
  async findByConversation(
    conversationId: string,
    usuario: UsuarioAutenticado,
    pagina?: number,
    porPagina?: number,
  ): Promise<Paginado<MessageSemSenha>> {
    await this.buscarConversaDoUsuario(conversationId, usuario);
    const pag = normalizarPaginacao(pagina, porPagina);
    const [mensagens, total] = await this.messagesRepository.findAndCount({
      where: { conversation_id: conversationId },
      // id como desempate: mensagens no mesmo instante (criado_em igual)
      // precisam de ordem estável entre páginas, senão uma pode repetir
      // ou sumir na virada de página.
      order: { criado_em: "DESC", id: "DESC" },
      relations: ["atendente", "atendente.departamento"],
      skip: pag.skip,
      take: pag.take,
    });
    const dados = mensagens
      .reverse()
      .map((mensagem) => ({
        ...mensagem,
        atendente: semSenha(mensagem.atendente),
      }));
    return montarPaginado(dados, total, pag.pagina, pag.por_pagina);
  }

  async getMedia(
    conversationId: string,
    id: string,
    usuario: UsuarioAutenticado,
  ): Promise<{ buffer: Buffer; mimetype: string }> {
    await this.buscarConversaDoUsuario(conversationId, usuario);
    const mensagem = await this.messagesRepository.findOne({
      where: { id, conversation_id: conversationId },
    });

    if (!mensagem || mensagem.tipo === MessageTipo.TEXTO || !mensagem.midia_path) {
      throw new NotFoundException("Mídia não encontrada.");
    }

    const buffer = await this.mediaStorage.ler(mensagem.midia_path);
    return {
      buffer,
      mimetype: mensagem.midia_mimetype ?? "application/octet-stream",
    };
  }

  // `usuario` só vem quando a chamada foi autenticada com JWT do painel;
  // o n8n (x-n8n-api-key, sem usuário) chama sem ele — mensagem de cliente
  // continua entrando pra qualquer conversa, como sempre. Com JWT, vale o
  // isolamento por departamento.
  async create(
    conversationId: string,
    dto: CreateMessageDto,
    usuario?: UsuarioAutenticado,
  ): Promise<MessageSemSenha> {
    // Dedup: o n8n manda evolution_message_id quando registra uma mensagem
    // "fromMe" vinda do webhook — se já existe uma mensagem com esse mesmo
    // id (eco de uma mensagem que o próprio painel acabou de enviar, ver
    // bloco de envio mais abaixo), devolve ela sem criar duplicata nem
    // reemitir o evento de socket.
    if (dto.evolution_message_id) {
      const existente = await this.messagesRepository.findOne({
        where: { evolution_message_id: dto.evolution_message_id },
        relations: ["atendente", "atendente.departamento"],
      });
      if (existente) {
        return { ...existente, atendente: semSenha(existente.atendente) };
      }
    }

    const conversa = await this.conversationsRepository.findOne({
      where: { id: conversationId },
      relations: ["atendente", "atendente.departamento"],
    });

    if (!conversa) {
      throw new NotFoundException("Conversa não encontrada.");
    }
    if (usuario) {
      garantirAcessoConversa(usuario, conversa);
      // Posse: atendente não responde em conversa assumida por colega
      // (admin/supervisor podem, pra cobrir ausência). Conversa ainda
      // aguardando (sem atendente) segue o comportamento atual.
      if (
        dto.origem === MessageOrigin.ATENDENTE &&
        !dto.origem_externa &&
        conversa.tipo !== ConversationTipo.GRUPO &&
        conversa.atendente_id &&
        conversa.atendente_id !== usuario.id &&
        usuario.role === UserRole.ATENDENTE
      ) {
        throw new ForbiddenException(
          "Essa conversa está assumida por outro atendente.",
        );
      }
    }

    // Antes de gravar: sem instance não há envio possível.
    const instance = dto.instance;
    const enviarAoWhatsapp =
      dto.origem === MessageOrigin.ATENDENTE && !dto.origem_externa;
    if (enviarAoWhatsapp && !instance) {
      throw new BadRequestException(
        'Campo "instance" é obrigatório para mensagens do atendente.',
      );
    }

    const tipo = dto.tipo ?? MessageTipo.TEXTO;

    // Quem está "respondendo agora": pra conversa de cliente é sempre quem
    // está com ela assumida (não existe seleção de atendente no payload —
    // rota também é chamada pelo n8n, sem noção de usuário logado). Grupo
    // não tem "assumir", então não tem um atendente_id na conversa — quem
    // está respondendo precisa vir explícito no payload (o painel manda o
    // id do usuário logado, ver conversas/[id]/page.tsx). Mensagem
    // origem_externa (enviada direto do celular, fora do painel) não tem
    // remetente conhecido de propósito — ver CreateMessageDto.
    let remetente: User | null = null;
    if (dto.origem === MessageOrigin.ATENDENTE && !dto.origem_externa) {
      if (conversa.tipo === ConversationTipo.GRUPO) {
        // Painel autenticado: quem responde é quem está logado, não o
        // atendente_id que vier no payload (não dá pra assinar como
        // colega). Sem usuário (n8n) mantém o campo do DTO.
        if (usuario) {
          dto = { ...dto, atendente_id: usuario.id };
        }
        if (!dto.atendente_id) {
          throw new BadRequestException(
            'Campo "atendente_id" é obrigatório para responder um grupo.',
          );
        }
        remetente = await this.usersRepository.findOne({
          where: { id: dto.atendente_id },
          relations: ["departamento"],
        });
        if (!remetente) {
          throw new NotFoundException("Atendente informado não encontrado.");
        }
      } else {
        remetente = conversa.atendente ?? null;
      }
    }

    // Gerado por nós (em vez de deixar o Postgres gerar) porque o nome do
    // arquivo em disco precisa bater com o id da própria mensagem — ver
    // MediaStorageService.
    const id = randomUUID();

    // Áudio que o atendente manda pro cliente precisa chegar em ogg/opus —
    // é o único formato que o WhatsApp reproduz como nota de voz (ver
    // MediaStorageService.normalizarAudioParaWhatsapp). Só se aplica a esse
    // caso: mensagem de cliente já veio pronta do WhatsApp via n8n, e
    // origem_externa não passa por aqui (mandada fora do painel, só
    // registrada). Roda antes de salvar em disco pra já guardar a versão
    // convertida (é ela que o painel vai reproduzir depois).
    let midiaBase64 = dto.midia_base64;
    let midiaMimetype = dto.midia_mimetype;
    let midiaNomeArquivo = dto.midia_nome_arquivo;
    if (
      tipo === MessageTipo.AUDIO &&
      dto.origem === MessageOrigin.ATENDENTE &&
      !dto.origem_externa &&
      midiaBase64 &&
      midiaMimetype
    ) {
      const convertido = await this.mediaStorage.normalizarAudioParaWhatsapp(
        midiaBase64,
        midiaMimetype,
      );
      midiaBase64 = convertido.base64;
      midiaMimetype = convertido.mimetype;
      midiaNomeArquivo = trocarExtensaoParaOgg(dto.midia_nome_arquivo);
    }

    let midiaPath: string | null = null;
    if (tipo !== MessageTipo.TEXTO && midiaBase64 && midiaMimetype) {
      const salvo = await this.mediaStorage.salvar(id, tipo, midiaBase64, midiaMimetype);
      midiaPath = salvo.path;
    }

    // Pra texto puro o comportamento é idêntico a antes (sem trim/fallback);
    // só mensagens de mídia sem legenda ganham um texto de exibição padrão.
    const textoExibicao =
      tipo === MessageTipo.TEXTO
        ? dto.mensagem
        : dto.mensagem.trim() || LEGENDA_PADRAO_POR_TIPO[tipo];

    const mensagem = await this.messagesRepository.save(
      this.messagesRepository.create({
        id,
        conversation_id: conversationId,
        origem: dto.origem,
        mensagem: textoExibicao,
        tipo,
        midia_path: midiaPath,
        midia_mimetype: midiaPath ? midiaMimetype ?? null : null,
        midia_nome_arquivo: midiaPath ? midiaNomeArquivo ?? null : null,
        atendente_id: remetente ? remetente.id : null,
        // origem_externa e cliente já vêm com o id da mensagem no WhatsApp
        // (o n8n tira do próprio webhook, ver "Preparar Mensagem do
        // Cliente"/"Montar Mensagem de Mídia") — precisa ficar salvo pra
        // editarPorEvolutionId/apagarPorEvolutionId conseguirem casar um
        // evento de edição/apagamento do cliente com essa mensagem depois.
        // Mensagem enviada pelo painel só ganha o dela depois, a partir do
        // retorno da Evolution API (ver bloco abaixo) — dto.evolution_message_id
        // vem undefined nesse caso.
        evolution_message_id: dto.evolution_message_id ?? null,
        remetente_nome: dto.remetente_nome ?? null,
        remetente_telefone: dto.remetente_telefone ?? null,
      }),
    );

    // save() não retorna a relação carregada — anexa em memória pra ir
    // completa no evento de socket e na resposta HTTP.
    if (remetente) {
      mensagem.atendente = remetente;
    }

    // Só dispara envio real ao WhatsApp quando é o atendente respondendo
    // pelo painel de verdade. Mensagens de origem "cliente" já chegaram
    // pelo WhatsApp (via n8n) — reenviá-las de volta seria um eco.
    // Mensagem origem_externa já foi entregue fora do sistema (mandada
    // direto do celular conectado) — só registra no histórico, não envia.
    if (enviarAoWhatsapp && instance) {
      // Assinatura "Nome - SETOR" só no texto enviado ao WhatsApp — o
      // registro em banco (dto.mensagem) fica limpo, já que o frontend
      // mostra o atendente separadamente via mensagem.atendente.
      const assinatura = montarAssinatura(remetente);

      const textoWhatsapp = assinatura
        ? `${assinatura}\n\n${textoExibicao}`
        : textoExibicao;

      let enviada: Awaited<ReturnType<EvolutionService["enviarMensagem"]>> | undefined;
      try {
        // Nota de voz não aceita legenda no protocolo do WhatsApp (o app
        // nativo nem mostra essa opção) — se o atendente digitou algo de
        // verdade (não é só o placeholder "[áudio]"), manda como mensagem de
        // texto separada, em vez de simplesmente descartar o que foi digitado.
        if (tipo === MessageTipo.AUDIO && dto.mensagem.trim()) {
          await this.evolutionService.enviarMensagem(
            instance,
            conversa.telefone,
            textoWhatsapp,
          );
        }

        enviada =
          tipo === MessageTipo.AUDIO && midiaBase64
            ? await this.evolutionService.enviarAudioVoz(
                instance,
                conversa.telefone,
                midiaBase64,
              )
            : tipo !== MessageTipo.TEXTO && midiaBase64 && midiaMimetype
              ? await this.evolutionService.enviarMidia(
                  instance,
                  conversa.telefone,
                  {
                    mediatype: MEDIATYPE_EVOLUTION_POR_TIPO[tipo] ?? "document",
                    mimetype: midiaMimetype,
                    caption: textoWhatsapp,
                    fileName: midiaNomeArquivo,
                    mediaBase64: midiaBase64,
                  },
                )
              : await this.evolutionService.enviarMensagem(
                  instance,
                  conversa.telefone,
                  textoWhatsapp,
                );
      } catch (erro) {
        // Não relança aqui: o painel ainda precisa receber a mensagem já
        // marcada (evento abaixo) antes do erro.
        this.logger.error(`Falha ao enviar a mensagem ${id} ao WhatsApp: ${erro}`);
        mensagem.envio_falhou = true;
        await this.messagesRepository.update(id, { envio_falhou: true });
      }

      // Guarda o id que a Evolution API devolveu pra essa mensagem — é o
      // que permite reconhecer o eco dela (webhook "fromMe") mais tarde e
      // não duplicar no histórico (ver dedup no início deste método).
      if (enviada?.id) {
        mensagem.evolution_message_id = enviada.id;
        await this.messagesRepository.update(mensagem.id, {
          evolution_message_id: enviada.id,
        });
      }
    }

    // cliente_nome/conversa_atendente_id só existem no payload do socket (não
    // persistidos em Message) — dão pro frontend montar a notificação
    // ("Nova mensagem de Fulano") e decidir de quem é a conversa sem precisar
    // buscar isso separadamente. midia_path/evolution_message_id ficam de
    // fora — são implementação interna (storage e dedup, respectivamente),
    // sem uso nenhum no frontend.
    const {
      midia_path: _midiaPath,
      evolution_message_id: _evolutionMessageId,
      atendente,
      ...mensagemSemPath
    } = mensagem;
    const atendenteSemSenha = semSenha(atendente);
    this.eventsGateway.emitNovaMensagem({
      ...mensagemSemPath,
      atendente: atendenteSemSenha,
      cliente_nome: conversa.cliente_nome,
      conversa_atendente_id: conversa.atendente_id,
      // Status/tipo/setor da conversa — só no payload do socket (mesmo
      // espírito de cliente_nome/conversa_atendente_id acima), pra
      // NotificationsProvider decidir se notifica sem precisar buscar a
      // conversa de novo: mensagem em conversa "aguardando" só interessa
      // pra quem vê aquele setor na fila; "grupo" interessa a todo mundo.
      conversa_status: conversa.status,
      conversa_tipo: conversa.tipo,
      conversa_departamento_id: conversa.departamento_id,
    });
    if (mensagem.envio_falhou) {
      throw new BadRequestException(
        "A mensagem não foi enviada ao WhatsApp. Verifique a conexão e tente de novo.",
      );
    }
    return { ...mensagem, atendente: atendenteSemSenha };
  }

  // Busca a mensagem e garante as regras comuns a editar()/apagar(): só
  // mensagem de origem = atendente, e só o próprio atendente que mandou
  // (não vale editar/apagar mensagem de colega, nem mensagem de cliente ou
  // do sistema/bot). "acao" é só pra mensagem de erro específica.
  private async buscarMensagemPropria(
    conversationId: string,
    messageId: string,
    atendenteId: string,
    acao: "editar" | "apagar",
  ): Promise<Message> {
    const mensagem = await this.messagesRepository.findOne({
      where: { id: messageId, conversation_id: conversationId },
      relations: ["atendente", "atendente.departamento"],
    });
    if (!mensagem) {
      throw new NotFoundException("Mensagem não encontrada.");
    }
    if (mensagem.origem !== MessageOrigin.ATENDENTE) {
      throw new ForbiddenException(
        "Só é possível editar/apagar mensagens enviadas pelo atendente.",
      );
    }
    if (mensagem.atendente_id !== atendenteId) {
      throw new ForbiddenException(
        `Só é possível ${acao} mensagens enviadas por você.`,
      );
    }
    if (mensagem.apagado_em) {
      throw new BadRequestException("Mensagem já apagada.");
    }
    if (!mensagem.evolution_message_id) {
      // Mensagem antiga (anterior ao dedup por evolution_message_id) ou
      // caso raro em que o envio original não devolveu id — sem ele não dá
      // pra identificar a mensagem pra Evolution API editar/apagar no
      // WhatsApp de verdade.
      throw new BadRequestException(
        "Essa mensagem não pode ser editada/apagada no WhatsApp (sem identificador do WhatsApp).",
      );
    }
    return mensagem;
  }

  // Corrige erro de digitação: edita o texto tanto no WhatsApp do cliente
  // (Evolution API) quanto no histórico salvo. Só mensagem de texto — a
  // Evolution API/WhatsApp não editam legenda de mídia.
  async editar(
    conversationId: string,
    messageId: string,
    usuario: UsuarioAutenticado,
    novoTexto: string,
    instance: string,
  ): Promise<MessageSemSenha> {
    const mensagem = await this.buscarMensagemPropria(
      conversationId,
      messageId,
      usuario.id,
      "editar",
    );
    if (mensagem.tipo !== MessageTipo.TEXTO) {
      throw new BadRequestException(
        "Só é possível editar mensagens de texto.",
      );
    }
    if (Date.now() - mensagem.criado_em.getTime() > JANELA_EDICAO_MS) {
      throw new BadRequestException(
        "Essa mensagem foi enviada há mais de 15 minutos — o WhatsApp não permite mais editá-la.",
      );
    }

    const conversa = await this.buscarConversaDoUsuario(
      conversationId,
      usuario,
    );

    const assinatura = montarAssinatura(mensagem.atendente ?? null);
    const textoWhatsapp = assinatura ? `${assinatura}\n\n${novoTexto}` : novoTexto;

    try {
      await this.evolutionService.editarMensagem(
        instance,
        conversa.telefone,
        construirRemoteJid(conversa),
        mensagem.evolution_message_id as string,
        textoWhatsapp,
      );
    } catch {
      // Checagem de 15 minutos acima cobre o caso normal — isso aqui é
      // fallback pra qualquer outro motivo do WhatsApp recusar (ex: relógio
      // do servidor levemente adiantado em relação ao do WhatsApp, mudança
      // de regra). Sem isso o erro subiria como 500 genérico pro frontend.
      throw new BadRequestException(
        "O WhatsApp recusou a edição dessa mensagem. Pode ser que o prazo de 15 minutos já tenha passado.",
      );
    }

    mensagem.mensagem = novoTexto;
    mensagem.editado_em = new Date();
    await this.messagesRepository.update(mensagem.id, {
      mensagem: novoTexto,
      editado_em: mensagem.editado_em,
    });

    const atendenteSemSenha = semSenha(mensagem.atendente ?? null);
    this.eventsGateway.emitMensagemEditada({
      id: mensagem.id,
      conversation_id: conversationId,
      mensagem: novoTexto,
      editado_em: mensagem.editado_em,
      // Roteamento do socket por room (ver EventsGateway) — o frontend
      // ignora campos extras.
      conversa_departamento_id: conversa.departamento_id,
      conversa_atendente_id: conversa.atendente_id,
      conversa_tipo: conversa.tipo,
    });
    return { ...mensagem, atendente: atendenteSemSenha };
  }

  // Corrige erro de envio: apaga a mensagem "para todos" no WhatsApp do
  // cliente (Evolution API) e marca como apagada no histórico. Mantém o
  // texto original em banco (auditoria interna) — quem esconde o conteúdo
  // na tela é o frontend, a partir de apagado_em preenchido.
  async apagar(
    conversationId: string,
    messageId: string,
    usuario: UsuarioAutenticado,
    instance: string,
  ): Promise<MessageSemSenha> {
    const mensagem = await this.buscarMensagemPropria(
      conversationId,
      messageId,
      usuario.id,
      "apagar",
    );
    if (Date.now() - mensagem.criado_em.getTime() > JANELA_APAGAR_MS) {
      throw new BadRequestException(
        `Essa mensagem foi enviada há mais de ${HORAS_LIMITE_APAGAR} horas — o WhatsApp não permite mais apagá-la para todos.`,
      );
    }

    const conversa = await this.buscarConversaDoUsuario(
      conversationId,
      usuario,
    );

    try {
      await this.evolutionService.apagarMensagemParaTodos(
        instance,
        construirRemoteJid(conversa),
        mensagem.evolution_message_id as string,
      );
    } catch {
      // Checagem de 60 horas acima cobre o caso normal — fallback pra
      // qualquer outro motivo do WhatsApp recusar (ver mesmo comentário em
      // editar()).
      throw new BadRequestException(
        `O WhatsApp recusou apagar essa mensagem. Pode ser que o prazo de ${HORAS_LIMITE_APAGAR} horas já tenha passado.`,
      );
    }

    mensagem.apagado_em = new Date();
    await this.messagesRepository.update(mensagem.id, {
      apagado_em: mensagem.apagado_em,
    });

    const atendenteSemSenha = semSenha(mensagem.atendente ?? null);
    this.eventsGateway.emitMensagemApagada({
      id: mensagem.id,
      conversation_id: conversationId,
      apagado_em: mensagem.apagado_em,
      conversa_departamento_id: conversa.departamento_id,
      conversa_atendente_id: conversa.atendente_id,
      conversa_tipo: conversa.tipo,
    });
    return { ...mensagem, atendente: atendenteSemSenha };
  }

  // Espelha no histórico uma edição/apagamento que já aconteceu de verdade
  // no WhatsApp por fora do painel — o cliente editando/apagando a própria
  // mensagem (ou o atendente fazendo isso direto do celular, sem passar
  // pelo painel). Chamado pelo n8n a partir dos eventos "messages.edited"/
  // "messages.delete" do webhook da Evolution API (ver
  // fluxo-completo-com-backend.json). Ao contrário de editar()/apagar(),
  // nunca chama a Evolution API de volta (a ação já é fato consumado) e
  // não tem noção de "dono" — casa só por evolution_message_id, porque o
  // n8n não tem conversationId/atendenteId nesse ponto do fluxo. Público
  // (sem guard), mesmo padrão das outras rotas que o n8n chama.
  //
  // novoTexto ausente = o n8n sabe QUAL mensagem foi editada (chat @lid,
  // via secretEncryptedMessage) mas não o texto novo — nesse caso só
  // acrescenta NOTA_EDICAO_CONTEUDO_DESCONHECIDO ao texto original em vez
  // de substituir (nunca joga fora conteúdo real por um texto que a gente
  // não sabe se é verdade). Idempotente nesse ramo (reentrega do mesmo
  // evento pelo webhook não duplica a nota).
  // `usuario` só vem se chamarem com JWT do painel em vez da chave do n8n
  // (a rota é do n8n) — nesse caso vale o isolamento por departamento.
  async editarPorEvolutionId(
    evolutionMessageId: string,
    novoTexto?: string,
    usuario?: UsuarioAutenticado,
  ): Promise<MessageSemSenha> {
    const mensagem = await this.messagesRepository.findOne({
      where: { evolution_message_id: evolutionMessageId },
      relations: ["atendente", "atendente.departamento"],
    });
    if (!mensagem) {
      throw new NotFoundException(
        "Nenhuma mensagem encontrada para esse evolution_message_id.",
      );
    }
    const conversa = await this.conversationsRepository.findOne({
      where: { id: mensagem.conversation_id },
    });
    if (usuario && conversa) {
      garantirAcessoConversa(usuario, conversa);
    }

    let textoFinal = novoTexto;
    if (textoFinal === undefined) {
      const atendenteSemSenha = semSenha(mensagem.atendente ?? null);
      if (mensagem.editado_em) {
        return { ...mensagem, atendente: atendenteSemSenha };
      }
      textoFinal = `${mensagem.mensagem}`;
    }

    mensagem.mensagem = textoFinal;
    mensagem.editado_em = new Date();
    await this.messagesRepository.update(mensagem.id, {
      mensagem: textoFinal,
      editado_em: mensagem.editado_em,
    });

    const atendenteSemSenha = semSenha(mensagem.atendente ?? null);
    this.eventsGateway.emitMensagemEditada({
      id: mensagem.id,
      conversation_id: mensagem.conversation_id,
      mensagem: textoFinal,
      editado_em: mensagem.editado_em,
      conversa_departamento_id: conversa?.departamento_id ?? null,
      conversa_atendente_id: conversa?.atendente_id ?? null,
      conversa_tipo: conversa?.tipo,
    });
    return { ...mensagem, atendente: atendenteSemSenha };
  }

  async apagarPorEvolutionId(
    evolutionMessageId: string,
    usuario?: UsuarioAutenticado,
  ): Promise<MessageSemSenha | { apagada_no_bot: true }> {
    const mensagem = await this.messagesRepository.findOne({
      where: { evolution_message_id: evolutionMessageId },
      relations: ["atendente", "atendente.departamento"],
    });
    if (!mensagem) {
      // Ainda sem conversa: a mensagem está na sessão do bot. Só pelo n8n
      // (sem usuario) — quem apaga ali é o cliente, não a equipe.
      if (
        !usuario &&
        (await this.botSessionsService.marcarApagada(evolutionMessageId))
      ) {
        return { apagada_no_bot: true };
      }
      throw new NotFoundException(
        "Nenhuma mensagem encontrada para esse evolution_message_id.",
      );
    }
    const conversa = await this.conversationsRepository.findOne({
      where: { id: mensagem.conversation_id },
    });
    if (usuario && conversa) {
      garantirAcessoConversa(usuario, conversa);
    }
    const atendenteSemSenha = semSenha(mensagem.atendente ?? null);
    if (mensagem.apagado_em) {
      // Já apagada — reentrega do mesmo evento pelo n8n (webhook não tem
      // garantia de entrega única). Idempotente, não reemite o evento.
      return { ...mensagem, atendente: atendenteSemSenha };
    }

    mensagem.apagado_em = new Date();
    await this.messagesRepository.update(mensagem.id, {
      apagado_em: mensagem.apagado_em,
    });

    this.eventsGateway.emitMensagemApagada({
      id: mensagem.id,
      conversation_id: mensagem.conversation_id,
      apagado_em: mensagem.apagado_em,
      conversa_departamento_id: conversa?.departamento_id ?? null,
      conversa_atendente_id: conversa?.atendente_id ?? null,
      conversa_tipo: conversa?.tipo,
    });
    return { ...mensagem, atendente: atendenteSemSenha };
  }
}
