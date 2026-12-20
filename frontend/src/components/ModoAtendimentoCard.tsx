"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Info, ListOrdered, Loader2, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { getAtendimentoConfig, normalizeError, updateAtendimentoConfig } from "@/lib/api";
import type { AtendimentoConfig, Department, ModoAtendimento } from "@/types";

const TEXTAREA_CLASS =
  "w-full resize-none rounded-xl border border-app bg-sunken px-4 py-3.5 text-[0.9375rem] text-primary transition-all duration-200 placeholder:text-muted/60 hover:border-mist-500/60 focus:border-tide-500 focus:bg-raised focus:outline-none focus:ring-4 focus:ring-tide-500/12";

const OPCOES: { valor: ModoAtendimento; titulo: string; descricao: string; icone: typeof ListOrdered }[] = [
  {
    valor: "setores",
    titulo: "Menu de setores",
    descricao: "O cliente recebe a lista numerada de setores e escolhe para onde quer ir.",
    icone: ListOrdered,
  },
  {
    valor: "unico",
    titulo: "Atendimento único",
    descricao:
      "Sem menu. O cliente recebe só uma mensagem de boas-vindas e a conversa já cai na fila para alguém assumir.",
    icone: MessageCircle,
  },
];

interface Props {
  /** Setores ativos, em ordem alfabética (mesma ordem do menu no WhatsApp). */
  departamentosAtivos: Department[];
}

/**
 * Como o cliente é recebido no WhatsApp — lido pelo n8n via
 * POST /atendimento-config/avaliar-entrada (ver AtendimentoConfigService).
 */
export function ModoAtendimentoCard({ departamentosAtivos }: Props) {
  const [config, setConfig] = useState<AtendimentoConfig | null>(null);
  const [erroCarregar, setErroCarregar] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);

  useEffect(() => {
    getAtendimentoConfig()
      .then(setConfig)
      .catch((error) => setErroCarregar(normalizeError(error).message));
  }, []);

  function alterar<K extends keyof AtendimentoConfig>(campo: K, valor: AtendimentoConfig[K]) {
    setSucesso(false);
    setConfig((atual) => (atual ? { ...atual, [campo]: valor } : atual));
  }

  const setorUnico = useMemo(() => {
    if (!config) return undefined;
    return (
      departamentosAtivos.find((d) => d.id === config.departamento_unico_id) ??
      departamentosAtivos[0]
    );
  }, [config, departamentosAtivos]);

  // Prévia com os setores atuais, igual ao que o backend monta.
  const previa = useMemo(() => {
    if (!config) return "";
    if (config.modo === "unico") {
      return config.mensagem_boas_vindas
        .split(" {nome}").join("")
        .split("{nome}").join("")
        .split("{setor}").join(setorUnico?.nome ?? "");
    }
    const opcoes = departamentosAtivos.map((d, i) => `${i + 1} - ${d.nome}`).join("\n");
    const template = config.mensagem_menu.includes("{opcoes}")
      ? config.mensagem_menu
      : `${config.mensagem_menu.trimEnd()}\n\n{opcoes}`;
    return template.split("{opcoes}").join(opcoes).split(" {nome}").join("").split("{nome}").join("");
  }, [config, departamentosAtivos, setorUnico]);

  async function handleSalvar(event: FormEvent) {
    event.preventDefault();
    if (!config) return;
    setSalvando(true);
    setErro(null);
    setSucesso(false);
    try {
      const salvo = await updateAtendimentoConfig({
        modo: config.modo,
        departamento_unico_id: config.departamento_unico_id,
        mensagem_boas_vindas: config.mensagem_boas_vindas.trim(),
        mensagem_menu: config.mensagem_menu.trim(),
        mensagem_confirmacao_setor: config.mensagem_confirmacao_setor.trim(),
      });
      setConfig(salvo);
      setSucesso(true);
    } catch (error) {
      setErro(normalizeError(error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="mb-10">
      <h2 className="mb-1 font-display text-[1.0625rem] font-semibold text-primary">
        Como o cliente é recebido no WhatsApp
      </h2>
      <p className="mb-4 text-[0.875rem] text-secondary">
        Vale para quem escreve sem ter um atendimento aberto, dentro do horário de funcionamento.
      </p>

      {erroCarregar ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-alert/35 bg-alert/8 px-4 py-3">
          <AlertCircle size={17} className="mt-px shrink-0 text-alert" aria-hidden="true" />
          <p className="text-[0.875rem] leading-snug text-primary">{erroCarregar}</p>
        </div>
      ) : !config ? (
        <div className="flex justify-center rounded-xl border border-app bg-raised py-10">
          <Loader2 size={20} className="animate-spin text-tide-500" />
        </div>
      ) : (
        <form onSubmit={handleSalvar} className="rounded-xl border border-app bg-raised p-5">
          <div role="radiogroup" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {OPCOES.map(({ valor, titulo, descricao, icone: Icone }) => {
              const ativo = config.modo === valor;
              return (
                <button
                  key={valor}
                  type="button"
                  role="radio"
                  aria-checked={ativo}
                  onClick={() => alterar("modo", valor)}
                  className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors ${
                    ativo
                      ? "border-tide-500 bg-tide-500/10 ring-4 ring-tide-500/12"
                      : "border-app bg-sunken hover:border-mist-500/60"
                  }`}
                >
                  <Icone
                    size={18}
                    className={`mt-0.5 shrink-0 ${ativo ? "text-tide-500" : "text-muted"}`}
                    aria-hidden="true"
                  />
                  <span>
                    <span className="block text-[0.9375rem] font-medium text-primary">{titulo}</span>
                    <span className="mt-0.5 block text-[0.8125rem] leading-snug text-secondary">
                      {descricao}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {config.modo === "unico" ? (
            <div className="mt-5 grid grid-cols-1 gap-4">
              <Select
                label="Fila que recebe as conversas"
                id="departamento_unico"
                value={setorUnico?.id ?? ""}
                onChange={(e) => alterar("departamento_unico_id", e.target.value || null)}
                disabled={departamentosAtivos.length === 0}
              >
                {departamentosAtivos.length === 0 && <option value="">Nenhum setor ativo</option>}
                {departamentosAtivos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nome}
                  </option>
                ))}
              </Select>
              <p className="-mt-2 flex items-start gap-2 text-[0.8125rem] leading-snug text-secondary">
                <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                O cliente não vê esse nome. Os atendentes precisam estar nesse setor (em Usuários) para
                ver a fila; o admin vê tudo.
              </p>

              <div>
                <label
                  htmlFor="mensagem_boas_vindas"
                  className="mb-2 block text-eyebrow font-semibold uppercase text-muted"
                >
                  Mensagem de boas-vindas
                </label>
                <textarea
                  id="mensagem_boas_vindas"
                  rows={4}
                  value={config.mensagem_boas_vindas}
                  onChange={(e) => alterar("mensagem_boas_vindas", e.target.value)}
                  className={TEXTAREA_CLASS}
                  required
                />
                <p className="mt-1.5 text-[0.75rem] text-muted">
                  Pode usar {"{nome}"} para o nome do cliente no WhatsApp.
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-4">
              <div>
                <label
                  htmlFor="mensagem_menu"
                  className="mb-2 block text-eyebrow font-semibold uppercase text-muted"
                >
                  Mensagem do menu
                </label>
                <textarea
                  id="mensagem_menu"
                  rows={6}
                  value={config.mensagem_menu}
                  onChange={(e) => alterar("mensagem_menu", e.target.value)}
                  className={TEXTAREA_CLASS}
                  required
                />
                <p className="mt-1.5 text-[0.75rem] text-muted">
                  {"{opcoes}"} vira a lista numerada dos setores ativos. Também aceita {"{nome}"}.
                </p>
              </div>
              <div>
                <label
                  htmlFor="mensagem_confirmacao_setor"
                  className="mb-2 block text-eyebrow font-semibold uppercase text-muted"
                >
                  Confirmação após escolher o setor
                </label>
                <textarea
                  id="mensagem_confirmacao_setor"
                  rows={3}
                  value={config.mensagem_confirmacao_setor}
                  onChange={(e) => alterar("mensagem_confirmacao_setor", e.target.value)}
                  className={TEXTAREA_CLASS}
                  required
                />
                <p className="mt-1.5 text-[0.75rem] text-muted">
                  {"{setor}"} vira o nome do setor escolhido.
                </p>
              </div>
            </div>
          )}

          <div className="mt-5">
            <p className="mb-2 text-eyebrow font-semibold uppercase text-muted">
              Prévia do que o cliente recebe
            </p>
            <div className="max-w-md whitespace-pre-wrap rounded-xl rounded-tl-sm bg-sunken px-4 py-3 text-[0.875rem] leading-relaxed text-primary">
              {previa}
            </div>
          </div>

          {erro && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-alert/35 bg-alert/8 px-4 py-3">
              <AlertCircle size={17} className="mt-px shrink-0 text-alert" aria-hidden="true" />
              <p className="text-[0.875rem] leading-snug text-primary">{erro}</p>
            </div>
          )}

          <div className="mt-5 flex items-center justify-end gap-3">
            {sucesso && (
              <span className="flex items-center gap-1.5 text-[0.8125rem] text-tide-500">
                <CheckCircle2 size={15} />
                Salvo
              </span>
            )}
            <Button type="submit" loading={salvando} className="!px-5 !py-3">
              Salvar
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
