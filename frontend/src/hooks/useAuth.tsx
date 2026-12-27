"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  atividadeStorage,
  getMeuPerfil,
  login as loginRequest,
  registrarAoSessaoExpirar,
  tokenStorage,
  userStorage,
} from "@/lib/api";
import { disconnectSocket, getSocket } from "@/lib/socket";
import type { LoginPayload, User } from "@/types";

/** Sem interação por esse tempo, o painel desloga sozinho. */
const LIMITE_INATIVIDADE_MS = 30 * 60 * 1000;
/** Conferência da sessão depois que o servidor derruba o socket. */
const ESPERA_INICIAL_MS = 1000;
const ESPERA_MAXIMA_MS = 30_000;
const EVENTOS_ATIVIDADE = ["mousedown", "keydown", "scroll", "touchstart", "wheel"] as const;

/** Vai na URL do /login (?motivo=) pra tela explicar por que deslogou. */
export type MotivoSaida = "inatividade" | "expirou";

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  signIn: (payload: LoginPayload) => Promise<User>;
  signOut: (motivo?: MotivoSaida) => void;
  /** Junta campos no usuário logado (ex.: foto nova) sem recarregar a página. */
  atualizarUsuario: (campos: Partial<User>) => void;
}

/** Sessão salva que não serve mais: token vencido, ou parada há mais de 30 min. */
function sessaoSalvaInvalida(token: string): MotivoSaida | null {
  if (tokenStorage.expirado(token)) return "expirou";
  const ultima = atividadeStorage.get();
  if (!ultima || Date.now() - ultima > LIMITE_INATIVIDADE_MS) return "inatividade";
  return null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  // Antes daqui o painel confiava em qualquer token salvo: no dia seguinte
  // abria "logado" com o token vencido, e toda chamada voltava 401.
  useEffect(() => {
    const stored = userStorage.get();
    const token = tokenStorage.get();
    if (stored && token && !sessaoSalvaInvalida(token)) {
      setUser(stored);
    } else if (token) {
      tokenStorage.clear();
      disconnectSocket();
    }
    setIsLoading(false);
  }, []);

  const signIn = useCallback(async (payload: LoginPayload) => {
    const data = await loginRequest(payload);
    tokenStorage.set(data.access_token);
    userStorage.set(data.user);
    atividadeStorage.marcar();
    setUser(data.user);
    return data.user;
  }, []);

  const atualizarUsuario = useCallback((campos: Partial<User>) => {
    setUser((atual) => {
      if (!atual) return atual;
      const novo = { ...atual, ...campos };
      userStorage.set(novo);
      return novo;
    });
  }, []);

  // Evita redirecionar várias vezes quando vários requests voltam 401 juntos.
  const saindo = useRef(false);

  const signOut = useCallback(
    (motivo?: MotivoSaida) => {
      if (saindo.current) return;
      saindo.current = true;
      tokenStorage.clear();
      // O socket é singleton e sobreviveria à troca de rota: sem derrubar,
      // ele seguiria autenticado como este usuário (recebendo os eventos
      // do setor) na tela de login e na sessão de quem logar depois.
      disconnectSocket();
      setUser(null);
      router.push(motivo ? `/login?motivo=${motivo}` : "/login");
    },
    [router],
  );

  useEffect(() => {
    if (user) saindo.current = false;
  }, [user]);

  // Qualquer 401 fora do login (token vencido no meio do uso) desloga.
  useEffect(() => {
    registrarAoSessaoExpirar(() => signOut("expirou"));
    return () => registrarAoSessaoExpirar(null);
  }, [signOut]);

  // "io server disconnect" = o servidor derrubou a conexão de propósito: a
  // conta foi inativada/excluída, ou mudou papel, setor ou senha. O
  // socket.io não reconecta sozinho nesse caso. Confere a sessão: 401 cai no
  // interceptor e desloga; valendo, atualiza os dados e reconecta.
  const usuarioId = user?.id;
  useEffect(() => {
    if (!usuarioId) return;
    const socket = getSocket();
    let timer: number | undefined;
    let espera = ESPERA_INICIAL_MS;
    let conectadoEm = 0;

    async function conferirSessao() {
      try {
        const p = await getMeuPerfil();
        if (!tokenStorage.get()) return;
        atualizarUsuario({
          nome: p.nome,
          email: p.email,
          role: p.role,
          departamento_id: p.departamento_id,
          departamento: p.departamento,
        });
        // getSocket troca a conexão se o token mudou; connect() cobre o
        // caso do mesmo token (e não faz nada se já estiver conectando).
        getSocket().connect();
      } catch {
        // 401 já deslogou; servidor fora do ar: tenta de novo mais tarde.
        if (tokenStorage.get()) agendar();
      }
    }

    // Espera curta antes de conferir: na troca da própria senha, o token novo
    // chega junto com a queda do socket. Quedas seguidas dobram a espera.
    function agendar() {
      window.clearTimeout(timer);
      timer = window.setTimeout(conferirSessao, espera);
      espera = Math.min(espera * 2, ESPERA_MAXIMA_MS);
    }
    function aoConectar() {
      conectadoEm = Date.now();
    }
    function aoDesconectar(motivo: string) {
      if (motivo !== "io server disconnect") return;
      if (conectadoEm && Date.now() - conectadoEm > ESPERA_MAXIMA_MS) espera = ESPERA_INICIAL_MS;
      agendar();
    }

    socket.on("connect", aoConectar);
    socket.on("disconnect", aoDesconectar);
    return () => {
      window.clearTimeout(timer);
      socket.off("connect", aoConectar);
      socket.off("disconnect", aoDesconectar);
    };
  }, [usuarioId, atualizarUsuario]);

  // Inatividade: marca a última interação (no máximo a cada 15s, pra não
  // escrever no localStorage a cada movimento de rolagem) e confere a cada
  // 30s. Mensagem chegando pelo socket não conta — só ação do atendente.
  useEffect(() => {
    if (!user) return;

    let ultimaMarcacao = 0;
    function marcar() {
      const agora = Date.now();
      if (agora - ultimaMarcacao < 15_000) return;
      ultimaMarcacao = agora;
      atividadeStorage.marcar();
    }

    function conferir() {
      const token = tokenStorage.get();
      // Outra aba deslogou (token some do localStorage compartilhado).
      if (!token) return signOut();
      const motivo = sessaoSalvaInvalida(token);
      if (motivo) signOut(motivo);
    }

    marcar();
    EVENTOS_ATIVIDADE.forEach((e) => window.addEventListener(e, marcar, { passive: true }));
    // Depois de suspender o notebook o intervalo pode atrasar — confere
    // também quando a aba volta a ficar visível.
    document.addEventListener("visibilitychange", conferir);
    const intervalo = window.setInterval(conferir, 30_000);

    return () => {
      EVENTOS_ATIVIDADE.forEach((e) => window.removeEventListener(e, marcar));
      document.removeEventListener("visibilitychange", conferir);
      window.clearInterval(intervalo);
    };
  }, [user, signOut]);

  const value = useMemo(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user),
      signIn,
      signOut,
      atualizarUsuario,
    }),
    [user, isLoading, signIn, signOut, atualizarUsuario],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth precisa estar dentro de um AuthProvider");
  }
  return context;
}
