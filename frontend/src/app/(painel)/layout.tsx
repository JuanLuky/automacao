"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  BookUser,
  Building2,
  ChevronDown,
  Clock,
  LayoutDashboard,
  MessagesSquare,
  ListChecks,
  Loader2,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  QrCode,
  ShieldCheck,
  Sun,
  Tag,
  Tags,
  Users,
  UserPlus,
  Waves,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { AutoMessagesProvider } from "@/hooks/useAutoMessages";
import { DepartmentsProvider } from "@/hooks/useDepartments";
import { NotificationsProvider } from "@/hooks/useNotifications";
import { QuickRepliesProvider } from "@/hooks/useQuickReplies";
import { RoleLabelsProvider, useRoleLabels } from "@/hooks/useRoleLabels";
import { TagsProvider } from "@/hooks/useTags";
import { FotoUsuario } from "@/components/ui/FotoUsuario";

// "Fila" e "Grupos" saíram daqui: viraram abas dentro de /atendimentos, e
// ficar nos dois lugares confundia (mesma lista, dois caminhos). As rotas
// /fila e /grupos continuam existindo — são alvo de link salvo e do
// "voltar" da tela de conversa.
const NAV = [
  { href: "/atendimentos", label: "Atendimentos", icon: MessagesSquare },
  { href: "/contatos", label: "Contatos", icon: BookUser },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
];

// Agrupados num dropdown único ("Administração") em vez de itens soltos na
// nav principal — com os 4 itens de NAV mais esses 5, a barra ficava
// apertada (e o item "Status" quase colado no botão de tema). Ver
// AdminNavMenu abaixo.
const NAV_ADMIN = [
  { href: "/usuarios", label: "Usuários", icon: UserPlus },
  { href: "/departamentos", label: "Setores", icon: Building2 },
  { href: "/whatsapp", label: "WhatsApp", icon: QrCode },
  { href: "/horario-funcionamento", label: "Horário", icon: Clock },
  { href: "/status/publicar", label: "Status", icon: Activity },
  { href: "/perfis", label: "Perfis", icon: Tag },
  { href: "/mensagens", label: "Mensagens", icon: MessageSquareText },
  { href: "/etiquetas", label: "Etiquetas", icon: Tags },
];

function AdminNavMenu({ pathname }: { pathname: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = NAV_ADMIN.some((item) => pathname?.startsWith(item.href));

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[0.875rem] font-medium transition-colors ${
          active || open
            ? "bg-tide-500/12 text-tide-500"
            : "text-secondary hover:bg-sunken hover:text-primary"
        }`}
      >
        <ShieldCheck size={15} />
        Administração
        <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-20 mt-2 w-56 rounded-xl border border-app bg-raised p-1.5 shadow-panel"
        >
          {NAV_ADMIN.map(({ href, label, icon: Icon }) => {
            const itemActive = pathname?.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                role="menuitem"
                onClick={() => setOpen(false)}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[0.875rem] font-medium transition-colors ${
                  itemActive
                    ? "bg-tide-500/12 text-tide-500"
                    : "text-secondary hover:bg-sunken hover:text-primary"
                }`}
              >
                <Icon size={15} />
                {label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Precisa ser um componente à parte (em vez de ler useRoleLabels direto em
// PainelLayout) porque o hook só funciona dentro do RoleLabelsProvider —
// e o provider é montado pelo próprio PainelLayout, envolvendo esse JSX.
function UserRoleLabel({ role }: { role: string | undefined }) {
  const { roleLabels } = useRoleLabels();
  const label =
    role === "admin"
      ? roleLabels.admin
      : role === "supervisor"
        ? roleLabels.supervisor
        : roleLabels.atendente;

  return (
    <p className="text-[0.6875rem] uppercase tracking-wide text-muted">{label}</p>
  );
}

export default function PainelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  // O inbox é a única tela de altura fixa (lista + conversa lado a lado);
  // o resto do painel é página normal, centralizada e rolável.
  const inbox = pathname?.startsWith("/atendimentos") ?? false;
  const { user, isAuthenticated, isLoading, signOut } = useAuth();
  const { theme, toggle, mounted } = useTheme();

  // Abaixo de "lg" a nav não cabe ao lado da logo + tema + usuário + sair —
  // vira um painel sanfona (grid-template-rows 0fr→1fr, sem medir altura em
  // JS) que abre embaixo do header, empurrando o conteúdo em vez de
  // sobrepor (mais simples que um drawer com backdrop/z-index).
  const [menuAberto, setMenuAberto] = useState(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) router.replace("/login");
  }, [isLoading, isAuthenticated, router]);

  // Trocar de rota (clique num link do próprio menu) fecha o painel.
  useEffect(() => {
    setMenuAberto(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuAberto) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuAberto(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [menuAberto]);

  if (isLoading || !isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface">
        <Loader2 size={22} className="animate-spin text-tide-500" />
        <span className="sr-only">Carregando</span>
      </div>
    );
  }

  return (
    <DepartmentsProvider>
      <RoleLabelsProvider>
      <AutoMessagesProvider>
      <QuickRepliesProvider>
      <TagsProvider>
      <NotificationsProvider>
        {/* No inbox a página não rola: é uma coluna flex de altura fixa
            (h-screen) com o <main> comendo o resto — assim a rolagem
            acontece só dentro da lista e do histórico. Calcular
            "100vh menos o header" na mão errava por 1px (a borda do
            header), e a página ganhava um scroll fantasma. */}
        <div
          className={
            inbox
              ? "flex h-screen flex-col overflow-hidden bg-surface"
              : "min-h-screen bg-surface"
          }
        >
          <header className="sticky top-0 z-10 border-b border-app bg-raised/80 backdrop-blur">
            <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
              <div className="flex items-center gap-8">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-tide-500/15 ring-1 ring-tide-500/30">
                    <Waves size={16} className="text-tide-500" />
                  </div>
                  <span className="font-display text-base font-semibold tracking-tight text-primary">
                    Maré
                  </span>
                </div>

                <nav className="hidden items-center gap-1 lg:flex">
                  {NAV.map(({ href, label, icon: Icon }) => {
                    const active = pathname?.startsWith(href);
                    return (
                      <Link
                        key={href}
                        href={href}
                        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[0.875rem] font-medium transition-colors ${
                          active
                            ? "bg-tide-500/12 text-tide-500"
                            : "text-secondary hover:bg-sunken hover:text-primary"
                        }`}
                      >
                        <Icon size={15} />
                        {label}
                      </Link>
                    );
                  })}
                  {user?.role === "admin" && <AdminNavMenu pathname={pathname} />}
                </nav>
              </div>

              <div className="flex items-center gap-3">
                {/* Hamburguer só some em telas grandes — abaixo de "lg" ele
                    substitui a <nav> acima, que fica hidden. Dois ícones
                    empilhados (Menu/X) com rotate+fade cruzados fazem o
                    morph suave em vez de trocar o ícone seco. */}
                <button
                  type="button"
                  onClick={() => setMenuAberto((v) => !v)}
                  aria-label={menuAberto ? "Fechar menu" : "Abrir menu"}
                  aria-expanded={menuAberto}
                  aria-controls="menu-mobile"
                  className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-app text-secondary transition-colors hover:border-mist-500 hover:text-primary lg:hidden"
                >
                  <Menu
                    size={17}
                    className={`absolute transition-all duration-300 ease-in-out ${
                      menuAberto ? "rotate-90 opacity-0" : "rotate-0 opacity-100"
                    }`}
                  />
                  <X
                    size={17}
                    className={`absolute transition-all duration-300 ease-in-out ${
                      menuAberto ? "rotate-0 opacity-100" : "-rotate-90 opacity-0"
                    }`}
                  />
                </button>

                <div className="flex items-center gap-4 border-l border-app pl-4">
                  <button
                    type="button"
                    onClick={toggle}
                    aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema escuro"}
                    className="rounded-lg border border-app p-2 text-secondary transition-colors hover:border-mist-500 hover:text-primary"
                  >
                    {mounted && theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
                  </button>

                  {/* Foto + nome levam ao perfil; no celular o nome some e a foto fica. */}
                  {user && (
                    <Link
                      href="/meu-perfil"
                      aria-label="Meu perfil"
                      className="flex items-center gap-2.5 rounded-lg transition-opacity hover:opacity-80"
                    >
                      <div className="hidden text-right sm:block">
                        <p className="text-[0.8125rem] font-medium text-primary">
                          {user.nome}
                        </p>
                        <UserRoleLabel role={user.role} />
                      </div>
                      <FotoUsuario
                        id={user.id}
                        nome={user.nome}
                        foto_atualizada_em={user.foto_atualizada_em}
                        size={34}
                      />
                    </Link>
                  )}

                  <button
                    type="button"
                    onClick={() => signOut()}
                    aria-label="Sair"
                    className="rounded-lg border border-app p-2 text-secondary transition-colors hover:border-alert/50 hover:text-alert"
                  >
                    <LogOut size={16} />
                  </button>
                </div>
              </div>
            </div>

            {/* Painel sanfona: grid-template-rows 0fr→1fr anima a altura real
                do conteúdo sem medir nada em JS (max-height fixo erraria pra
                mais ou pra menos dependendo de admin ter 8 itens a mais). */}
            <div
              id="menu-mobile"
              className={`grid transition-[grid-template-rows] duration-300 ease-in-out lg:hidden ${
                menuAberto ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
              }`}
            >
              <div className="overflow-hidden">
                <nav className="flex flex-col gap-1 border-t border-app px-4 py-3">
                  {NAV.map(({ href, label, icon: Icon }) => {
                    const active = pathname?.startsWith(href);
                    return (
                      <Link
                        key={href}
                        href={href}
                        className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[0.875rem] font-medium transition-colors ${
                          active
                            ? "bg-tide-500/12 text-tide-500"
                            : "text-secondary hover:bg-sunken hover:text-primary"
                        }`}
                      >
                        <Icon size={16} />
                        {label}
                      </Link>
                    );
                  })}

                  {user?.role === "admin" && (
                    <>
                      <p className="mb-1 mt-3 px-3 text-[0.6875rem] font-semibold uppercase tracking-wide text-muted">
                        Administração
                      </p>
                      {NAV_ADMIN.map(({ href, label, icon: Icon }) => {
                        const active = pathname?.startsWith(href);
                        return (
                          <Link
                            key={href}
                            href={href}
                            className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[0.875rem] font-medium transition-colors ${
                              active
                                ? "bg-tide-500/12 text-tide-500"
                                : "text-secondary hover:bg-sunken hover:text-primary"
                            }`}
                          >
                            <Icon size={16} />
                            {label}
                          </Link>
                        );
                      })}
                    </>
                  )}
                </nav>
              </div>
            </div>
          </header>

          {inbox ? (
            <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
          ) : (
            <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
          )}
        </div>
      </NotificationsProvider>
      </TagsProvider>
      </QuickRepliesProvider>
      </AutoMessagesProvider>
      </RoleLabelsProvider>
    </DepartmentsProvider>
  );
}
