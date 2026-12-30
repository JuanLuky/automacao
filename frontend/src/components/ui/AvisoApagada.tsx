import { Trash2 } from "lucide-react";

/** Balão de mensagem que o cliente apagou no WhatsApp — o conteúdo continua
 * visível pra equipe, com este aviso em cima. */
export const ESTILO_APAGADA = "border border-alert bg-alert/25 text-primary";

export function AvisoApagada() {
  return (
    <p className="mb-1 flex items-center gap-1.5 text-[0.75rem] font-semibold text-red-700 dark:text-red-300">
      <Trash2 size={12} aria-hidden />
      Apagada pelo cliente
    </p>
  );
}
