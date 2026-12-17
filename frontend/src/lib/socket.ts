import { io, type Socket } from "socket.io-client";
import { tokenStorage } from "./api";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "http://localhost:3000";

let socket: Socket | null = null;
// Token com que a conexão atual foi (ou será) aberta. Serve pra detectar
// troca de sessão sem reload da página (logout + login de outro atendente
// no mesmo navegador): a conexão antiga está autenticada — e nas rooms —
// do usuário anterior, então precisa cair e reconectar com o token novo.
let tokenDaConexao: string | null = null;

/** Conexão única compartilhada por toda a sessão do painel. */
export function getSocket(): Socket {
  const token = tokenStorage.get();

  if (!socket) {
    tokenDaConexao = token;
    socket = io(WS_URL, {
      // Sem token não há o que autenticar no gateway — não abre conexão
      // à toa (ex.: getSocket chamado fora do painel). Quando o login
      // acontecer, a troca de token abaixo conecta.
      autoConnect: Boolean(token),
      // O backend valida o JWT no handshake e entra nas rooms do
      // departamento/admin a partir dele. Em forma de função, o
      // socket.io-client chama isto a cada (re)conexão, então uma
      // reconexão automática já pega o token atual do localStorage —
      // não o que existia quando o socket foi criado.
      auth: (cb) => {
        const atual = tokenStorage.get();
        cb(atual ? { token: atual } : {});
      },
      // Mesmo motivo do header em lib/api.ts (aviso do ngrok grátis) — vale
      // pro transporte polling, que abre a conexão antes do upgrade pra WS.
      extraHeaders: { "ngrok-skip-browser-warning": "true" },
    });
    return socket;
  }

  if (token !== tokenDaConexao) {
    tokenDaConexao = token;
    // Derruba a sessão anterior e reconecta já com o token novo (o `auth`
    // acima lê do localStorage na hora). Os listeners registrados via
    // useSocketEvent ficam no mesmo objeto socket e sobrevivem ao
    // disconnect/connect — só se perde o que for emitido nesse intervalo.
    // Sem token (logout), fica desconectado.
    socket.disconnect();
    if (token) socket.connect();
  }

  return socket;
}

/**
 * Encerra a conexão em tempo real. Chamado no signOut (useAuth): sem isto
 * o singleton seguiria conectado — e recebendo eventos do setor — na tela
 * de login e na sessão do próximo atendente que logar sem recarregar.
 */
export function disconnectSocket(): void {
  tokenDaConexao = null;
  socket?.disconnect();
}
