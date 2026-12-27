"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import {
  avisosStorage,
  liberarSom,
  mostrarNotificacao,
  notificacaoSuportada,
  tocarSom,
} from "@/lib/avisos";

const BLOQUEADA =
  "O navegador está bloqueando as notificações. Clique no cadeado ao lado do endereço, permita as notificações e tente de novo.";

/** Preferências de aviso deste navegador (ver lib/avisos). */
export function AvisosCard() {
  const [som, setSom] = useState(true);
  const [notificacao, setNotificacao] = useState(false);
  const [suportada, setSuportada] = useState(true);
  const [recado, setRecado] = useState<string | null>(null);

  useEffect(() => {
    const temSuporte = notificacaoSuportada();
    setSuportada(temSuporte);
    setSom(avisosStorage.som());
    // Permissão retirada depois nas configurações do navegador: mostra desligado.
    setNotificacao(
      temSuporte && avisosStorage.notificacao() && Notification.permission === "granted",
    );
  }, []);

  function alternarSom(ligado: boolean) {
    avisosStorage.setSom(ligado);
    setSom(ligado);
  }

  async function alternarNotificacao(ligado: boolean) {
    setRecado(null);
    if (ligado) {
      const permissao = await Notification.requestPermission();
      if (permissao !== "granted") {
        setRecado(BLOQUEADA);
        return;
      }
    }
    avisosStorage.setNotificacao(ligado);
    setNotificacao(ligado);
  }

  function testar() {
    setRecado(null);
    if (som) {
      liberarSom();
      // No primeiro clique o áudio ainda está sendo liberado.
      window.setTimeout(tocarSom, 100);
    }
    if (notificacao) {
      const mostrou = mostrarNotificacao({
        titulo: "Maré",
        corpo: "É assim que o aviso vai aparecer.",
        tag: "teste",
      });
      if (!mostrou) setRecado("Este navegador não conseguiu mostrar a notificação.");
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-app bg-raised p-5">
      <h2 className="font-display text-[1.0625rem] font-semibold text-primary">Avisos</h2>
      <p className="mt-1 text-[0.875rem] text-secondary">
        Para mensagem nova e cliente novo na fila. Vale só para este navegador.
      </p>

      <div className="mt-5 flex items-center justify-between gap-4">
        <p className="text-[0.9375rem] text-primary">Som</p>
        <Switch checked={som} onChange={alternarSom} label="Som" />
      </div>
      <div className="mt-4 flex items-center justify-between gap-4">
        <div>
          <p className="text-[0.9375rem] text-primary">Notificação do navegador</p>
          <p className="mt-0.5 text-[0.8125rem] text-secondary">
            {suportada
              ? "Aparece quando você está em outra aba ou programa. Mostra só o nome do cliente."
              : "Este navegador não oferece notificações neste endereço."}
          </p>
        </div>
        <Switch
          checked={notificacao}
          onChange={alternarNotificacao}
          label="Notificação do navegador"
          disabled={!suportada}
        />
      </div>

      {recado && (
        <p role="alert" className="mt-4 text-[0.875rem] leading-snug text-alert">
          {recado}
        </p>
      )}

      <Button
        type="button"
        variant="ghost"
        className="mt-5"
        disabled={!som && !notificacao}
        onClick={testar}
      >
        <BellRing size={16} aria-hidden="true" />
        Testar aviso
      </Button>
    </section>
  );
}
