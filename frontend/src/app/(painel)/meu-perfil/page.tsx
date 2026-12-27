"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { AlertCircle, Camera, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import { AvisosCard } from "@/components/perfil/AvisosCard";
import { TrocarSenhaCard } from "@/components/perfil/TrocarSenhaCard";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { FotoUsuario } from "@/components/ui/FotoUsuario";
import { useAuth } from "@/hooks/useAuth";
import { useRoleLabels } from "@/hooks/useRoleLabels";
import { getMeuPerfil, normalizeError, removerMinhaFoto, salvarMinhaFoto } from "@/lib/api";
import type { User } from "@/types";

const LADO = 256;

// Recorte quadrado central + 256x256 JPEG. createImageBitmap aplica a
// orientação EXIF (foto de celular deitada), então o canvas sai em pé.
async function prepararFoto(arquivo: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Esse arquivo não é uma imagem que o navegador consiga abrir. Use JPG, PNG ou WebP.");
  }
  const lado = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = LADO;
  canvas.height = LADO;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Não foi possível preparar a foto neste navegador.");
  // JPEG não tem transparência: sem isto, PNG recortado ficaria com fundo preto.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, LADO, LADO);
  ctx.drawImage(bitmap, (bitmap.width - lado) / 2, (bitmap.height - lado) / 2, lado, lado, 0, 0, LADO, LADO);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export default function MeuPerfilPage() {
  const { user, atualizarUsuario } = useAuth();
  const { roleLabels } = useRoleLabels();
  const inputRef = useRef<HTMLInputElement>(null);

  const [perfil, setPerfil] = useState<User | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState(false);
  const [removendo, setRemovendo] = useState(false);

  useEffect(() => {
    getMeuPerfil()
      .then((p) => {
        setPerfil(p);
        atualizarUsuario({ foto_atualizada_em: p.foto_atualizada_em ?? null });
      })
      .catch((e) => setErro(normalizeError(e).message));
  }, [atualizarUsuario]);

  async function trocarFoto(event: ChangeEvent<HTMLInputElement>) {
    const arquivo = event.target.files?.[0];
    event.target.value = ""; // permite escolher o mesmo arquivo de novo
    if (!arquivo) return;
    setErro(null);
    setSucesso(null);
    if (!arquivo.type.startsWith("image/")) {
      setErro("Escolha um arquivo de imagem (JPG, PNG ou WebP).");
      return;
    }
    setEnviando(true);
    try {
      const imagem = await prepararFoto(arquivo);
      const { foto_atualizada_em } = await salvarMinhaFoto(imagem);
      setPerfil((p) => (p ? { ...p, foto_atualizada_em } : p));
      atualizarUsuario({ foto_atualizada_em });
      setSucesso("Foto atualizada.");
    } catch (e) {
      setErro(e instanceof Error && !("isAxiosError" in e) ? e.message : normalizeError(e).message);
    } finally {
      setEnviando(false);
    }
  }

  async function removerFoto() {
    setRemovendo(true);
    setErro(null);
    setSucesso(null);
    try {
      await removerMinhaFoto();
      setPerfil((p) => (p ? { ...p, foto_atualizada_em: null } : p));
      atualizarUsuario({ foto_atualizada_em: null });
      setSucesso("Foto removida.");
    } catch (e) {
      setErro(normalizeError(e).message);
    } finally {
      setRemovendo(false);
      setConfirmandoRemocao(false);
    }
  }

  const dados = perfil ?? user;
  const papel =
    dados?.role === "admin"
      ? roleLabels.admin
      : dados?.role === "supervisor"
        ? roleLabels.supervisor
        : roleLabels.atendente;

  return (
    <div>
      <header className="mb-8">
        <p className="text-eyebrow font-semibold uppercase text-tide-500">Conta</p>
        <h1 className="mt-2 font-display text-display-md font-semibold text-primary">Meu perfil</h1>
        <p className="mt-2 text-[0.9375rem] text-secondary">
          Sua foto aparece só no painel. No WhatsApp, o cliente continua vendo a foto da empresa.
        </p>
      </header>

      {erro && (
        <div role="alert" className="mb-4 flex items-start gap-2.5 rounded-xl border border-alert/35 bg-alert/8 px-4 py-3">
          <AlertCircle size={17} className="mt-px shrink-0 text-alert" aria-hidden="true" />
          <p className="text-[0.875rem] leading-snug text-primary">{erro}</p>
        </div>
      )}
      {sucesso && (
        <div role="status" className="mb-4 flex items-start gap-2.5 rounded-xl border border-tide-500/35 bg-tide-500/8 px-4 py-3">
          <CheckCircle2 size={17} className="mt-px shrink-0 text-tide-500" aria-hidden="true" />
          <p className="text-[0.875rem] leading-snug text-primary">{sucesso}</p>
        </div>
      )}

      {!dados ? (
        <div className="flex justify-center py-16">
          <Loader2 size={22} className="animate-spin text-tide-500" />
        </div>
      ) : (
        <div className="rounded-xl border border-app bg-raised p-5">
          <div className="flex flex-wrap items-center gap-5">
            <FotoUsuario id={dados.id} nome={dados.nome} foto_atualizada_em={dados.foto_atualizada_em} size={96} />
            <div className="flex flex-wrap gap-2">
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={trocarFoto}
              />
              <Button type="button" loading={enviando} onClick={() => inputRef.current?.click()}>
                {!enviando && <Camera size={16} aria-hidden="true" />}
                Trocar foto
              </Button>
              {dados.foto_atualizada_em && (
                <Button type="button" variant="ghost" onClick={() => setConfirmandoRemocao(true)}>
                  <Trash2 size={16} aria-hidden="true" />
                  Remover foto
                </Button>
              )}
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {[
              ["Nome", dados.nome],
              ["E-mail", dados.email],
              ["Papel", papel],
              ["Setor", dados.departamento?.nome ?? "—"],
            ].map(([rotulo, valor]) => (
              <div key={rotulo}>
                <dt className="text-[0.75rem] font-medium uppercase tracking-wide text-muted">{rotulo}</dt>
                <dd className="mt-1 text-[0.9375rem] text-primary">{valor}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-[0.8125rem] text-secondary">
            Para corrigir seus dados, fale com o administrador.
          </p>
        </div>
      )}

      <AvisosCard />
      <TrocarSenhaCard />

      <ConfirmModal
        open={confirmandoRemocao}
        title="Remover sua foto?"
        description="No lugar dela vão aparecer as iniciais do seu nome."
        confirmLabel="Remover"
        variant="danger"
        loading={removendo}
        onConfirm={removerFoto}
        onCancel={() => setConfirmandoRemocao(false)}
      />
    </div>
  );
}
