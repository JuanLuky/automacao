// Som e notificação do navegador para mensagem nova (ver useNotifications).
// Preferências por navegador, não por usuário: o computador da recepção pode
// tocar e o celular da mesma pessoa não.

const KEY_SOM = "atendimento.avisoSom";
const KEY_NOTIFICACAO = "atendimento.avisoNotificacao";
const KEY_JA_AVISADOS = "atendimento.avisosDados";

const INTERVALO_SOM_MS = 2000;

export const avisosStorage = {
  som: (): boolean => window.localStorage.getItem(KEY_SOM) !== "0",
  setSom: (ligado: boolean) => window.localStorage.setItem(KEY_SOM, ligado ? "1" : "0"),
  notificacao: (): boolean => window.localStorage.getItem(KEY_NOTIFICACAO) === "1",
  setNotificacao: (ligado: boolean) =>
    window.localStorage.setItem(KEY_NOTIFICACAO, ligado ? "1" : "0"),
};

/** Notification só existe em HTTPS ou localhost, e não em todo navegador. */
export function notificacaoSuportada(): boolean {
  return typeof window !== "undefined" && "Notification" in window && window.isSecureContext;
}

/** Aba visível e com foco: o atendente está olhando para o painel. */
export function abaEmFoco(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

let contexto: AudioContext | null = null;
let ultimoSom = 0;

/** O navegador só libera áudio depois de um gesto; chamar em clique ou tecla. */
export function liberarSom(): void {
  try {
    contexto ??= new AudioContext();
    if (contexto.state === "suspended") void contexto.resume();
  } catch {
    // Navegador sem WebAudio: fica sem som.
  }
}

/** Dois toques curtos, no máximo um aviso sonoro a cada 2 segundos. */
export function tocarSom(): void {
  const agora = Date.now();
  if (!contexto || contexto.state !== "running" || agora - ultimoSom < INTERVALO_SOM_MS) return;
  ultimoSom = agora;
  for (const [atraso, frequencia] of [[0, 660], [0.14, 880]]) {
    const inicio = contexto.currentTime + atraso;
    const oscilador = contexto.createOscillator();
    const volume = contexto.createGain();
    oscilador.frequency.value = frequencia;
    // Sobe e desce em curva: ligar e desligar seco dá um estalo.
    volume.gain.setValueAtTime(0.0001, inicio);
    volume.gain.exponentialRampToValueAtTime(0.18, inicio + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.22);
    oscilador.connect(volume).connect(contexto.destination);
    oscilador.start(inicio);
    oscilador.stop(inicio + 0.24);
  }
}

interface DadosNotificacao {
  titulo: string;
  corpo: string;
  /** Mesma tag = a nova substitui a anterior, em vez de empilhar. */
  tag: string;
  aoClicar?: () => void;
}

export function mostrarNotificacao({ titulo, corpo, tag, aoClicar }: DadosNotificacao): boolean {
  if (!notificacaoSuportada() || Notification.permission !== "granted") return false;
  try {
    // silent: o som é o nosso, com liga/desliga próprio.
    const notificacao = new Notification(titulo, { body: corpo, tag, silent: true });
    notificacao.onclick = () => {
      window.focus();
      notificacao.close();
      aoClicar?.();
    };
    return true;
  } catch {
    // Chrome no Android só aceita notificação via service worker.
    return false;
  }
}

/**
 * Com o painel aberto em várias abas, só uma avisa: true para a primeira que
 * marcar o id. Quem chama dá vantagem à aba em foco (ver useNotifications).
 */
export function reivindicarAviso(id: string): boolean {
  let dados: string[] = [];
  try {
    const lidos: unknown = JSON.parse(window.localStorage.getItem(KEY_JA_AVISADOS) ?? "[]");
    if (Array.isArray(lidos)) dados = lidos;
  } catch {
    // Valor corrompido: recomeça.
  }
  if (dados.includes(id)) return false;
  window.localStorage.setItem(KEY_JA_AVISADOS, JSON.stringify([...dados, id].slice(-50)));
  return true;
}
