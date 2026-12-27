import { Injectable, Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { ConversationTipo } from '../conversations/enums/conversation-tipo.enum';
import {
  UsuarioAutenticado,
  temVisaoTotal,
} from '../auth/usuario-autenticado';
import { SessaoService } from '../auth/sessao.service';

// Mesma allowlist do CORS HTTP (ver main.ts): CORS_ORIGIN aceita uma ou
// várias origens separadas por vírgula; sem a env, cai no dev local padrão
// em vez de abrir pra qualquer origem. Lida a cada handshake (não na
// definição da classe) porque o decorator roda antes do ConfigModule
// carregar o .env — em produção a env já vem do compose de qualquer forma.
function origemPermitida(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  const corsOrigin = process.env.CORS_ORIGIN;
  const permitidas = corsOrigin
    ? corsOrigin.split(',').map((o) => o.trim())
    : ['http://localhost:3001'];
  // Sem header Origin (cliente não-browser) não é decisão de CORS — quem
  // barra conexão sem credencial é a validação do JWT abaixo.
  callback(null, !origin || permitidas.includes(origin));
}

// Rooms:
// - `autenticados`: todo socket com JWT válido (eventos sem dado de
//   conversa, ex. bot_session_atualizada, e conversas de grupo, que não
//   pertencem a setor nenhum);
// - `visao-total`: admin/supervisor — recebem tudo;
// - `departamento:{id}`: atendentes daquele setor;
// - `usuario:{id}`: o próprio atendente (conversa atribuída a ele, mesmo
//   que o departamento da conversa seja outro).
const ROOM_AUTENTICADOS = 'autenticados';
const ROOM_VISAO_TOTAL = 'visao-total';
const roomDepartamento = (id: string) => `departamento:${id}`;
const roomUsuario = (id: string) => `usuario:${id}`;

// Observer: os services de domínio chamam esses métodos sem saber quem
// está ouvindo (painel web hoje, app mobile ou outro consumidor amanhã).
//
// Autenticação: o cliente precisa mandar o mesmo JWT do login no handshake,
// no formato padrão do socket.io-client:
//   io(url, { auth: { token: '<access_token>' } })
// (header `Authorization: Bearer <token>` também é aceito como fallback.)
// Sem token válido o socket é desconectado na hora — nenhum evento de
// conversa/mensagem sai pra conexão anônima.
@Injectable()
@WebSocketGateway({ cors: { origin: origemPermitida } })
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(EventsGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly sessaoService: SessaoService,
  ) {}

  async handleConnection(client: Socket) {
    const usuario = await this.autenticar(client);
    if (!usuario) {
      this.logger.warn(
        `Socket recusado (JWT ausente ou inválido): ${client.id}`,
      );
      client.disconnect(true);
      return;
    }

    client.data.usuario = usuario;
    await client.join(ROOM_AUTENTICADOS);
    await client.join(roomUsuario(usuario.id));
    if (temVisaoTotal(usuario)) {
      await client.join(ROOM_VISAO_TOTAL);
    } else if (usuario.departamento_id) {
      await client.join(roomDepartamento(usuario.departamento_id));
    }

    this.logger.log(
      `Cliente conectado ao socket: ${client.id} (usuário ${usuario.id}, role ${usuario.role})`,
    );
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Cliente desconectado do socket: ${client.id}`);
  }

  // Derruba todas as conexões abertas de um usuário: perdeu o acesso, ou
  // mudou de papel/setor/senha e precisa reconectar para entrar nas rooms
  // certas. O painel recebe "io server disconnect" e confere a sessão
  // (ver useAuth no frontend). Chamar sempre DEPOIS de gravar no banco.
  desconectarUsuario(usuarioId: string) {
    this.server?.in(roomUsuario(usuarioId)).disconnectSockets(true);
  }

  private async autenticar(
    client: Socket,
  ): Promise<UsuarioAutenticado | null> {
    const tokenAuth = client.handshake.auth?.token;
    const header = client.handshake.headers?.authorization;
    const token =
      typeof tokenAuth === 'string' && tokenAuth
        ? tokenAuth
        : typeof header === 'string' && header.startsWith('Bearer ')
          ? header.slice('Bearer '.length)
          : null;
    if (!token) return null;

    try {
      // Mesmo segredo/expiração do auth HTTP (JwtModule em
      // WebsocketModule, JWT_SECRET) — verifyAsync rejeita token expirado
      // ou com assinatura inválida.
      const payload = await this.jwtService.verifyAsync(token);
      return await this.sessaoService.validar(payload);
    } catch {
      return null;
    }
  }

  // Decide as rooms de um evento a partir do payload: conversa traz
  // departamento_id/atendente_id/tipo direto; mensagem traz os equivalentes
  // conversa_departamento_id/conversa_atendente_id/conversa_tipo (ver
  // MessagesService). `departamentoExtraId` cobre a transferência: o setor
  // de origem também precisa do evento pra tirar a conversa da fila dele,
  // mesmo o payload já apontando pro destino.
  private emitir(
    evento: string,
    payload: unknown,
    departamentoExtraId?: string | null,
  ) {
    if (!this.server) return;

    const dados = (payload ?? {}) as Record<string, unknown>;
    const departamentoId =
      (dados.departamento_id as string | null | undefined) ??
      (dados.conversa_departamento_id as string | null | undefined) ??
      null;
    const atendenteId =
      (dados.atendente_id as string | null | undefined) ??
      (dados.conversa_atendente_id as string | null | undefined) ??
      null;
    const tipo =
      (dados.tipo as string | undefined) ??
      (dados.conversa_tipo as string | undefined);

    const rooms = new Set<string>([ROOM_VISAO_TOTAL]);
    if (tipo === ConversationTipo.GRUPO) {
      // Grupo não tem setor: todo atendente autenticado acompanha (mesma
      // regra de acesso da aba Grupos).
      rooms.add(ROOM_AUTENTICADOS);
    } else {
      if (departamentoId) rooms.add(roomDepartamento(departamentoId));
      if (departamentoExtraId) {
        rooms.add(roomDepartamento(departamentoExtraId));
      }
      if (atendenteId) rooms.add(roomUsuario(atendenteId));
      // Conversa de cliente sem departamento e sem atendente: só
      // admin/supervisor (room visao-total, já incluída) recebem.
    }

    this.server.to([...rooms]).emit(evento, semSenhaHash(payload));
  }

  emitNovaConversa(conversa: unknown) {
    this.emitir('nova_conversa', conversa);
  }

  emitConversaAtualizada(
    conversa: unknown,
    departamentoOrigemId?: string | null,
  ) {
    this.emitir('conversa_atualizada', conversa, departamentoOrigemId);
  }

  emitNovaMensagem(mensagem: unknown) {
    this.emitir('nova_mensagem', mensagem);
  }

  emitMensagemEditada(mensagem: unknown) {
    this.emitir('mensagem_editada', mensagem);
  }

  emitMensagemApagada(mensagem: unknown) {
    this.emitir('mensagem_apagada', mensagem);
  }

  emitConversaFinalizada(conversa: unknown) {
    this.emitir('conversa_finalizada', conversa);
  }

  // Sem payload — a aba Bot só recarrega a lista (mesmo padrão dos outros
  // eventos aqui), disparado a cada tentativa nova/descartada/consumida.
  // Como não carrega dado nenhum, vai pra todo socket autenticado; quem
  // pode ver a lista em si é decisão do endpoint HTTP da aba Bot.
  emitBotSessionAtualizada() {
    if (!this.server) return;
    this.server.to(ROOM_AUTENTICADOS).emit('bot_session_atualizada');
  }
}

// Defesa em profundidade: senha_hash tem select:false na entidade User, mas
// se algum payload montar o atendente em memória com o hash (ex. objeto
// recém-salvo), ele não sai pelo socket de jeito nenhum.
function semSenhaHash(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object') return payload;
  const dados = payload as Record<string, unknown>;
  const atendente = dados.atendente as Record<string, unknown> | null;
  if (!atendente || !('senha_hash' in atendente)) return payload;
  const { senha_hash: _senha_hash, ...atendenteSemSenha } = atendente;
  return { ...dados, atendente: atendenteSemSenha };
}
