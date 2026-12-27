"use client";

import { useEffect, useState } from "react";
import { getFotoUsuarioObjectUrl } from "@/lib/api";

// Uma busca por usuário + versão da foto, compartilhada por toda a tela
// (a conversa tem várias mensagens do mesmo atendente).
// shortcut: as object URLs nunca são revogadas; são poucas e pequenas (256px), revisar se a equipe passar de centenas.
const cache = new Map<string, Promise<string | null>>();

function buscarFoto(id: string, versao: string): Promise<string | null> {
  const chave = `${id}:${versao}`;
  let promessa = cache.get(chave);
  if (!promessa) {
    promessa = getFotoUsuarioObjectUrl(id, versao).catch(() => {
      cache.delete(chave); // falha de rede não pode esconder a foto até recarregar
      return null;
    });
    cache.set(chave, promessa);
  }
  return promessa;
}

function iniciais(nome: string) {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  const letras = partes.length > 1 ? partes[0][0] + partes[partes.length - 1][0] : (partes[0] ?? "?").slice(0, 2);
  return letras.toUpperCase();
}

interface FotoUsuarioProps {
  id: string;
  nome: string;
  foto_atualizada_em?: string | null;
  size?: number;
  className?: string;
}

// Foto de perfil de alguém da equipe (só no painel; nunca vai pro WhatsApp).
// Sem foto, mostra as iniciais do nome.
export function FotoUsuario({ id, nome, foto_atualizada_em, size = 32, className = "" }: FotoUsuarioProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!foto_atualizada_em) return;
    let ativo = true;
    buscarFoto(id, foto_atualizada_em).then((u) => {
      if (ativo) setUrl(u);
    });
    return () => {
      ativo = false;
    };
  }, [id, foto_atualizada_em]);

  const estilo = { width: size, height: size };

  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={nome} style={estilo} className={`shrink-0 rounded-full object-cover ${className}`} />;
  }

  return (
    <div
      style={{ ...estilo, fontSize: Math.max(9, size * 0.38) }}
      role="img"
      aria-label={nome}
      className={`flex shrink-0 items-center justify-center rounded-full bg-tide-500/15 font-semibold text-tide-500 ${className}`}
    >
      {iniciais(nome)}
    </div>
  );
}
