"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useAuth } from "@/hooks/useAuth";
import { normalizeError, tokenStorage, trocarMinhaSenha } from "@/lib/api";
import { getSocket } from "@/lib/socket";

const MINIMO = 8;

export function TrocarSenhaCard() {
  const { user } = useAuth();
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState(false);
  const [salvando, setSalvando] = useState(false);

  async function salvar(event: FormEvent) {
    event.preventDefault();
    setErro(null);
    setSucesso(false);
    if (nova.length < MINIMO) {
      setErro(`A nova senha precisa ter pelo menos ${MINIMO} caracteres.`);
      return;
    }
    if (nova !== confirmacao) {
      setErro("A confirmação está diferente da nova senha.");
      return;
    }
    setSalvando(true);
    try {
      const { access_token } = await trocarMinhaSenha(atual, nova);
      tokenStorage.set(access_token);
      getSocket(); // reabre o tempo real com o token novo
      setAtual("");
      setNova("");
      setConfirmacao("");
      setSucesso(true);
    } catch (e) {
      setErro(normalizeError(e).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-app bg-raised p-5">
      <h2 className="font-display text-[1.0625rem] font-semibold text-primary">Trocar senha</h2>
      <p className="mt-1 text-[0.875rem] text-secondary">
        Os outros aparelhos conectados vão sair da conta.
      </p>

      <form onSubmit={salvar} className="mt-5 grid max-w-md gap-4">
        {/* Diz ao gerenciador de senhas de qual conta é a senha nova. */}
        <input type="text" name="username" autoComplete="username" value={user?.email ?? ""} readOnly hidden />
        <Field
          id="senha-atual"
          label="Senha atual"
          revealable
          required
          autoComplete="current-password"
          value={atual}
          onChange={(e) => setAtual(e.target.value)}
        />
        <Field
          id="nova-senha"
          label="Nova senha"
          placeholder={`Pelo menos ${MINIMO} caracteres`}
          revealable
          required
          autoComplete="new-password"
          value={nova}
          onChange={(e) => setNova(e.target.value)}
        />
        <Field
          id="confirmar-senha"
          label="Repita a nova senha"
          revealable
          required
          autoComplete="new-password"
          value={confirmacao}
          onChange={(e) => setConfirmacao(e.target.value)}
        />

        {erro && (
          <p role="alert" className="text-[0.875rem] leading-snug text-alert">
            {erro}
          </p>
        )}
        {sucesso && (
          <p role="status" className="text-[0.875rem] leading-snug text-tide-500">
            Senha trocada.
          </p>
        )}

        <Button type="submit" loading={salvando} className="justify-self-start">
          Trocar senha
        </Button>
      </form>
    </section>
  );
}
