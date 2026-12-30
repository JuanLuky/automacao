export type ConversationStatus =
  | "aguardando"
  | "em_atendimento"
  | "transferido"
  | "finalizado";

export type ConversationTipo = "cliente" | "grupo";

export type MessageOrigin = "cliente" | "atendente" | "sistema";

export type MessageTipo = "texto" | "imagem" | "audio" | "documento" | "video";

// supervisor: como atendente por padrão (só o próprio setor), mas pode
// alternar pra ver todos os setores via um toggle no painel — ver
// useVerTodosSetores.
export type UserRole = "admin" | "atendente" | "supervisor";

export interface Department {
  id: string;
  nome: string;
  codigo: string;
  ativo: boolean;
}

export interface User {
  id: string;
  nome: string;
  email: string;
  role: UserRole;
  ativo: boolean;
  departamento?: Department;
  departamento_id?: string;
  // Versão da foto de perfil (só interna, ver FotoUsuario); null = sem foto.
  foto_atualizada_em?: string | null;
}

export interface Message {
  id: string;
  origem: MessageOrigin;
  mensagem: string;
  criado_em: string;
  conversation_id: string;
  atendente?: User | null;
  // Ausente/'texto' = mensagem de texto comum. Nos outros tipos, buscar o
  // arquivo via getMediaUrl(conversationId, messageId) — ver lib/api.ts.
  tipo?: MessageTipo;
  midia_mimetype?: string | null;
  midia_nome_arquivo?: string | null;
  // Só vêm preenchidos no payload do evento "nova_mensagem" via socket
  // (ver MessagesService.create no backend) — não fazem parte do histórico
  // retornado por GET /conversations/:id/messages.
  cliente_nome?: string | null;
  conversa_atendente_id?: string | null;
  // Status/tipo/setor da conversa no momento do envio — junto com os dois
  // campos acima, só existem no payload do evento "nova_mensagem" (ver
  // MessagesService.create), usados pelo NotificationsProvider pra decidir
  // se a mensagem é relevante pro atendente logado sem buscar a conversa.
  conversa_status?: ConversationStatus;
  conversa_tipo?: ConversationTipo;
  conversa_departamento_id?: string | null;
  // Só preenchidos quando origem = cliente E a conversa é um grupo (várias
  // pessoas escrevem na mesma conversa) — quem realmente mandou essa
  // mensagem. Ver "Grupos do WhatsApp" no CLAUDE.md.
  remetente_nome?: string | null;
  remetente_telefone?: string | null;
  // Preenchidos quando o próprio atendente edita/apaga uma mensagem que ele
  // mandou (corrigir erro de digitação/envio) — ver MessagesService no
  // backend. apagado_em preenchido = conteúdo escondido na tela ("Mensagem
  // apagada"), mesmo o texto original ainda vindo no campo "mensagem".
  editado_em?: string | null;
  apagado_em?: string | null;
  // O WhatsApp não recebeu a mensagem do atendente.
  envio_falhou?: boolean;
}

export interface Conversation {
  id: string;
  telefone: string;
  cliente_nome: string | null;
  // "grupo" não tem fila/status/setor — ver "Grupos" no CLAUDE.md.
  tipo: ConversationTipo;
  status: ConversationStatus;
  departamento_id: string | null;
  departamento?: Department | null;
  atendente_id: string | null;
  atendente?: User;
  criado_em: string;
  finalizado_em: string | null;

  /**
   * Última mensagem trocada, para a prévia na lista da fila — montada na
   * leitura pelo backend (não existe no banco). null quando a conversa
   * ainda não tem mensagem nenhuma.
   */
  ultima_mensagem?: {
    texto: string;
    origem: MessageOrigin;
    criado_em: string;
  } | null;
}

export interface ConversationsPaginado {
  dados: Conversation[];
  total: number;
  pagina: number;
  por_pagina: number;
  total_paginas: number;
}

/** Envelope padrão das listagens paginadas da API. */
export interface Paginado<T> {
  dados: T[];
  total: number;
  pagina: number;
  por_pagina: number;
  total_paginas: number;
}

/** Retorno de GET /conversations/metrics — ver ConversationsService.metricas. */
export interface ConversationMetrics {
  total_finalizados: number;
  por_departamento: { departamento_id: string; departamento_nome: string; finalizados: number }[];
  /** Já vem ordenado desc por finalizados — é o ranking. */
  por_atendente: { atendente_id: string; atendente_nome: string; finalizados: number }[];
  /** Um item por dia do período, zero-preenchido. */
  por_dia: { data: string; finalizados: number }[];
}

export interface CreateDepartmentPayload {
  nome: string;
  codigo: string;
}

export interface UpdateDepartmentPayload {
  nome?: string;
  codigo?: string;
}

export interface CreateUserPayload {
  nome: string;
  email: string;
  senha: string;
  departamento_id?: string;
  role?: UserRole;
}

export interface UpdateUserPayload {
  nome?: string;
  email?: string;
  senha?: string;
  departamento_id?: string | null;
  role?: UserRole;
}

export interface LoginPayload {
  email: string;
  senha: string;
}

export interface LoginResponse {
  access_token: string;
  user: User;
}

export interface TransferPayload {
  departamento_destino_id: string;
  motivo?: string;
}

export interface SendMessagePayload {
  origem: MessageOrigin;
  mensagem: string;
  instance?: string;
  // Presentes só ao anexar um arquivo (ver Anexo em conversas/[id]/page.tsx).
  tipo?: MessageTipo;
  midia_base64?: string;
  midia_mimetype?: string;
  midia_nome_arquivo?: string;
  // Obrigatório só ao responder um grupo (tipo = grupo não tem "assumir",
  // então o backend não sabe quem está respondendo sem isso) — ver
  // conversas/[id]/page.tsx.
  atendente_id?: string;
}

/** Erro normalizado para exibição na interface. */
export interface ApiError {
  message: string;
  statusCode?: number;
}

/**
 * Passthrough do payload cru da Evolution API (GET /instance/connectionState)
 * — o formato varia entre versões, por isso os campos são todos opcionais.
 */
export interface WhatsappStatus {
  state?: string;
  instance?: { instanceName?: string; state?: string };
}

/** Passthrough do payload cru da Evolution API (GET /instance/connect). */
export interface WhatsappQrCode {
  base64?: string;
  pairingCode?: string;
  code?: string;
  state?: string;
  instance?: { instanceName?: string; state?: string };
}

export type StatusEstado = "operacional" | "instabilidade" | "indisponivel";

export interface StatusUpdate {
  id: string;
  estado: StatusEstado;
  mensagem: string;
  criado_em: string;
}

/** GET /status/atual pode devolver isso sem nenhum post ainda existir (criado_em null). */
export interface StatusAtual {
  id?: string;
  estado: StatusEstado;
  mensagem: string;
  criado_em: string | null;
}

export interface CreateStatusUpdatePayload {
  estado: StatusEstado;
  mensagem: string;
}

export interface BusinessHours {
  id: string;
  dias_funcionamento: number[];
  hora_inicio: string;
  hora_fim: string;
  mensagem_fora_horario: string;
  atualizado_em: string;
  aberto: boolean;
}

export interface UpdateBusinessHoursPayload {
  dias_funcionamento?: number[];
  hora_inicio?: string;
  hora_fim?: string;
  mensagem_fora_horario?: string;
}

/**
 * Rótulos de exibição dos três papéis (UserRole é fixo no código — isso é
 * só o texto mostrado, ver /perfis no painel).
 */
export interface RoleLabels {
  atendente: string;
  supervisor: string;
  admin: string;
}

export interface UpdateRoleLabelsPayload {
  atendente?: string;
  supervisor?: string;
  admin?: string;
}

/** Contato gerenciado pelo Maré (adicionar/editar/excluir/importar) — ver aba /contatos. */
export interface Contact {
  id: string;
  nome: string;
  telefone: string;
  criado_em: string;
}

export interface CreateContactPayload {
  nome: string;
  telefone: string;
}

export interface UpdateContactPayload {
  nome?: string;
  telefone?: string;
}

export interface ImportContactsResult {
  criados: number;
  ignorados: number;
}

/**
 * Mensagens automáticas disparadas ao Assumir/Finalizar uma conversa —
 * editáveis em /mensagens (só admin). "[nome do atendente]" em
 * mensagem_iniciar é resolvido no frontend (ver resolverTemplate).
 */
export interface AutoMessages {
  mensagem_iniciar: string;
  mensagem_finalizar: string;
}

export interface UpdateAutoMessagesPayload {
  mensagem_iniciar?: string;
  mensagem_finalizar?: string;
}

/**
 * Como o cliente é recebido no WhatsApp — editável em /departamentos (só
 * admin). "setores": menu numerado; "unico": uma mensagem de boas-vindas só,
 * sem menu, e a conversa entra direto na fila de departamento_unico_id.
 */
export type ModoAtendimento = "setores" | "unico";

export interface AtendimentoConfig {
  modo: ModoAtendimento;
  departamento_unico_id: string | null;
  mensagem_boas_vindas: string;
  mensagem_menu: string;
  mensagem_confirmacao_setor: string;
}

export type UpdateAtendimentoConfigPayload = Partial<AtendimentoConfig>;

/** Template de resposta rápida do chat — editável em /mensagens (só admin). */
export interface QuickReply {
  id: string;
  categoria: string;
  texto: string;
  ordem: number;
  criado_em: string;
}

export interface CreateQuickReplyPayload {
  categoria: string;
  texto: string;
  ordem?: number;
}

export interface UpdateQuickReplyPayload {
  categoria?: string;
  texto?: string;
  ordem?: number;
}

/**
 * Etiqueta do catálogo (ex: "Devedor", "Cliente Premium") — editável em
 * /etiquetas (só admin). "cor" é um hex (#rrggbb).
 */
export interface Tag {
  id: string;
  nome: string;
  cor: string;
  criado_em: string;
}

export interface CreateTagPayload {
  nome: string;
  cor: string;
}

export interface UpdateTagPayload {
  nome?: string;
  cor?: string;
}

/**
 * Etiqueta do catálogo somada a quantos clientes a têm hoje — é o que
 * GET /tags devolve (a contagem vem agregada no backend). Onde só
 * interessa nome/cor (pill, picker) o Tag puro continua servindo.
 */
export interface TagComUso extends Tag {
  total_clientes: number;
}

/**
 * "Chamar o cliente sem ele chamar" (POST /conversations/outbound). O
 * telefone vai cru — o backend normaliza e confere no WhatsApp antes de
 * abrir o atendimento.
 */
export interface StartConversationPayload {
  telefone: string;
  cliente_nome?: string;
  departamento_id: string;
  instance: string;
}

/**
 * ja_existia = true quando já havia atendimento em aberto pro número: nada
 * foi criado e "conversa" é a que já existia (possivelmente de outro setor
 * ou de outro atendente).
 */
export interface StartConversationResult {
  conversa: Conversation;
  ja_existia: boolean;
}

/**
 * Quem mandou mensagem, recebeu o menu de setores e ainda não escolheu
 * nenhum — a aba "Bot" do inbox. Some da lista assim que vira atendimento.
 */
export interface BotSession {
  id: string;
  telefone: string;
  /** pushName do WhatsApp — mesmo campo que vira Conversation.cliente_nome
   * quando a conversa nasce. Pode não ter vindo ainda (mensagem de mídia
   * na primeira tentativa, etc). */
  nome: string | null;
  /** Mensagens enviadas sem acertar um número de setor. */
  tentativas: number;
  /** O que a pessoa foi escrevendo enquanto presa no menu, em ordem —
   * intercalado com o menu (re)enviado pelo bot ("origem": "bot"). */
  mensagens: Array<{
    texto: string;
    criado_em: string;
    origem?: "cliente" | "bot";
    /** Cliente apagou no WhatsApp antes de escolher o setor. */
    apagado_em?: string;
  }>;
  criado_em: string;
  atualizado_em: string;
}

/** Mapa telefone -> etiquetas atribuídas a esse cliente (ver GET /client-tags). */
export type ClientTagsMap = Record<string, Tag[]>;

/**
 * Passthrough do payload cru da Evolution API (POST /chat/findContacts) —
 * formato varia entre versões, normalizado em contatos/page.tsx.
 */
export type WhatsappContactRaw = Record<string, unknown>;

/**
 * Nome (só grupo) + foto de perfil ao vivo do WhatsApp de uma conversa —
 * ver GET /conversations/:id/whatsapp-info. Nunca persistido; usado pelo
 * componente Avatar/useWhatsappAvatar.
 */
export interface WhatsappConversationInfo {
  nome: string | null;
  foto_url: string | null;
}
