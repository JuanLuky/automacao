"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { MessageCircle, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useSocketEvent } from "@/hooks/useSocketEvent";
import { useVerTodosSetores } from "@/hooks/useVerTodosSetores";
import {
  abaEmFoco,
  avisosStorage,
  liberarSom,
  mostrarNotificacao,
  reivindicarAviso,
  tocarSom,
} from "@/lib/avisos";
import type { Conversation, Message } from "@/types";

interface Toast {
  id: string;
  conversationId: string;
  clienteNome: string;
  mensagem: string;
  /** Cliente que acabou de entrar na fila (não é mensagem em conversa existente). */
  novaConversa?: boolean;
}

interface NotificationsContextValue {
  unreadByConversation: Record<string, number>;
  clearUnread: (conversationId: string) => void;
  /**
   * O inbox (/atendimentos) chama isso sempre que a conversa selecionada
   * muda — permite suprimir toast/badge da conversa que já está visível
   * na tela, mesmo sem trocar de rota (a checagem antiga comparava
   * pathname com "/conversas/:id", que nunca bate dentro do inbox, já que
   * ele fica sempre em "/atendimentos"). `null` quando nenhuma conversa
   * está selecionada/a tela foi desmontada.
   */
  marcarConversaAberta: (conversationId: string | null) => void;
}

const NotificationsContext = createContext<NotificationsContextValue | undefined>(
  undefined,
);

const TOAST_DURATION_MS = 6000;
const ESPERA_ABA_SEM_FOCO_MS = 200;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const { verTodos } = useVerTodosSetores();
  const isAdmin = user?.role === "admin";
  const isSupervisor = user?.role === "supervisor";
  const podeVerTodos = isAdmin || (isSupervisor && verTodos);

  const [unreadByConversation, setUnreadByConversation] = useState<
    Record<string, number>
  >({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [conversaAbertaId, setConversaAbertaId] = useState<string | null>(null);

  const marcarConversaAberta = useCallback((conversationId: string | null) => {
    setConversaAbertaId(conversationId);
  }, []);

  // Abrir a conversa (pelo badge, pelo toast ou pela fila) limpa as duas coisas —
  // não faz sentido o toast continuar empilhado se o atendente já viu a mensagem.
  const clearUnread = useCallback((conversationId: string) => {
    setUnreadByConversation((atual) => {
      if (!atual[conversationId]) return atual;
      const { [conversationId]: _removido, ...resto } = atual;
      return resto;
    });
    setToasts((atual) => atual.filter((t) => t.conversationId !== conversationId));
  }, []);

  const dismissToast = useCallback((toastId: string) => {
    setToasts((atual) => atual.filter((t) => t.id !== toastId));
  }, []);

  // Decide se a conversa interessa ao atendente logado, por status/tipo:
  // - grupo: interessa a todos (aba Grupos é aberta a todo mundo).
  // - em_atendimento: só quem tem a conversa assumida (senão notificaria
  //   sobre atendimento de outra pessoa).
  // - aguardando: só quem vê aquele setor na fila (admin/supervisor com
  //   "ver todos" liberado, ou atendente do próprio setor).
  // - qualquer outro status (finalizado, transferido): não notifica.
  function ehRelevante(
    conversa: Partial<Pick<Conversation, "tipo" | "status" | "atendente_id" | "departamento_id">>,
  ): boolean {
    if (!user) return false;
    if (conversa.tipo === "grupo") return true;
    if (conversa.status === "em_atendimento") {
      return conversa.atendente_id === user.id;
    }
    if (conversa.status === "aguardando") {
      if (podeVerTodos) return true;
      return !!user.departamento_id && conversa.departamento_id === user.departamento_id;
    }
    return false;
  }

  // Conversa que está na tela agora: a rota autônoma /conversas/:id ou a
  // selecionada dentro do inbox /atendimentos (ver marcarConversaAberta).
  const conversaNaTelaId =
    conversaAbertaId ?? pathname.match(/^\/conversas\/([^/]+)$/)?.[1] ?? null;

  // Badge + toast + som/notificação. Com a conversa na tela e a aba em foco,
  // nada: o chat já mostra ao vivo. Na tela mas sem foco (outra janela por
  // cima), avisa sem toast, e o contador zera quando a pessoa volta.
  function avisar(aviso: Toast) {
    const naTela = aviso.conversationId === conversaNaTelaId;
    const emFoco = abaEmFoco();
    if (naTela && emFoco) {
      reivindicarAviso(aviso.id); // as outras abas também não precisam avisar
      return;
    }

    setUnreadByConversation((atual) => ({
      ...atual,
      [aviso.conversationId]: (atual[aviso.conversationId] ?? 0) + 1,
    }));

    if (!naTela) {
      setToasts((atual) => [...atual, aviso]);
      setTimeout(() => dismissToast(aviso.id), TOAST_DURATION_MS);
    }

    // Só uma aba toca e notifica. A que está em foco decide na hora; as
    // outras esperam um pouco, para ela ter a preferência.
    setTimeout(
      () => {
        if (!reivindicarAviso(aviso.id)) return;
        if (avisosStorage.som()) tocarSom();
        if (!emFoco && avisosStorage.notificacao()) {
          // Sem o texto da mensagem: a notificação aparece até com a tela
          // bloqueada, e a conversa é do cliente.
          mostrarNotificacao({
            titulo: aviso.clienteNome,
            corpo: aviso.novaConversa ? "Nova conversa na fila" : "Nova mensagem",
            tag: aviso.conversationId,
            aoClicar: () => router.push(`/conversas/${aviso.conversationId}`),
          });
        }
      },
      emFoco ? 0 : ESPERA_ABA_SEM_FOCO_MS + Math.random() * ESPERA_ABA_SEM_FOCO_MS,
    );
  }

  useSocketEvent<Message>("nova_mensagem", (mensagem) => {
    if (mensagem.origem !== "cliente") return;
    if (
      !ehRelevante({
        tipo: mensagem.conversa_tipo,
        status: mensagem.conversa_status,
        atendente_id: mensagem.conversa_atendente_id,
        departamento_id: mensagem.conversa_departamento_id,
      })
    ) {
      return;
    }

    avisar({
      id: mensagem.id,
      conversationId: mensagem.conversation_id,
      // Em grupo, "cliente_nome" normalmente vem vazio (nome do grupo não é
      // buscado na criação, ver CLAUDE.md) — prefere mostrar quem escreveu
      // dentro do grupo (remetente_nome/telefone) a um genérico "Cliente".
      clienteNome:
        mensagem.cliente_nome ||
        mensagem.remetente_nome ||
        mensagem.remetente_telefone ||
        "Cliente",
      mensagem: mensagem.mensagem,
    });
  });

  // Cliente que acabou de entrar na fila. A primeira mensagem dele é gravada
  // junto com a conversa, sem "nova_mensagem", então não avisa em dobro.
  // Grupo fica de fora: nele a "nova_mensagem" vem logo em seguida.
  useSocketEvent<Conversation>("nova_conversa", (conversa) => {
    if (conversa.tipo === "grupo" || conversa.status !== "aguardando") return;
    if (!ehRelevante(conversa)) return;
    avisar({
      id: conversa.id,
      conversationId: conversa.id,
      clienteNome: conversa.cliente_nome || conversa.telefone,
      mensagem: "Está aguardando atendimento.",
      novaConversa: true,
    });
  });

  // Outra pessoa assumiu, transferiu ou finalizou: o contador daqui não tem
  // mais o que mostrar (sem isto o "(3)" do título ficaria preso).
  function limparSeNaoInteressa(conversa: Conversation) {
    if (!ehRelevante(conversa)) clearUnread(conversa.id);
  }
  useSocketEvent<Conversation>("conversa_atualizada", limparSeNaoInteressa);
  useSocketEvent<Conversation>("conversa_finalizada", limparSeNaoInteressa);

  // Voltou para a aba com a conversa na tela: ela foi lida.
  useEffect(() => {
    if (!conversaNaTelaId) return;
    const id = conversaNaTelaId;
    const aoFocar = () => clearUnread(id);
    if (abaEmFoco()) aoFocar();
    window.addEventListener("focus", aoFocar);
    return () => window.removeEventListener("focus", aoFocar);
  }, [conversaNaTelaId, clearUnread]);

  // O navegador só deixa tocar som depois do primeiro clique ou tecla. Quem
  // acabou de entrar já clicou, na tela de login: libera direto.
  useEffect(() => {
    if (navigator.userActivation?.hasBeenActive) liberarSom();
    window.addEventListener("pointerdown", liberarSom);
    window.addEventListener("keydown", liberarSom);
    return () => {
      window.removeEventListener("pointerdown", liberarSom);
      window.removeEventListener("keydown", liberarSom);
    };
  }, []);

  // "(3) Maré" na aba. pathname nas dependências porque o Next repõe o
  // título original ao trocar de página.
  const totalNaoLidas = Object.values(unreadByConversation).reduce((a, b) => a + b, 0);
  useEffect(() => {
    if (totalNaoLidas === 0) return;
    const original = document.title;
    document.title = `(${totalNaoLidas}) Maré`;
    return () => {
      document.title = original;
    };
  }, [totalNaoLidas, pathname]);

  function handleToastClick(toast: Toast) {
    dismissToast(toast.id);
    router.push(`/conversas/${toast.conversationId}`);
  }

  return (
    <NotificationsContext.Provider
      value={{ unreadByConversation, clearUnread, marcarConversaAberta }}
    >
      {children}

      <div className="pointer-events-none fixed bottom-6 right-6 z-50 flex w-full max-w-sm flex-col gap-2.5">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="animate-queue-in pointer-events-auto flex items-start gap-3 rounded-xl border border-app bg-raised p-4 shadow-lg shadow-black/10"
          >
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tide-500/15 text-tide-500">
              <MessageCircle size={15} />
            </span>

            <button
              type="button"
              onClick={() => handleToastClick(toast)}
              className="min-w-0 flex-1 text-left"
            >
              <p className="text-[0.8125rem] font-semibold text-primary">
                {toast.clienteNome}{" "}
                {toast.novaConversa ? "entrou na fila" : "enviou uma nova mensagem"}
              </p>
              <p className="mt-0.5 truncate text-[0.8125rem] text-secondary">
                {toast.mensagem}
              </p>
            </button>

            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dispensar notificação"
              className="mt-0.5 shrink-0 rounded-lg p-1 text-muted transition-colors hover:bg-sunken hover:text-primary"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </NotificationsContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error("useNotifications precisa estar dentro de um NotificationsProvider");
  }
  return context;
}
