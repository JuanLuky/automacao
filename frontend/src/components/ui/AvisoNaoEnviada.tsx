import { CircleAlert } from "lucide-react";

/** Balão do atendente que o WhatsApp não recebeu (Message.envio_falhou). */
export function AvisoNaoEnviada() {
  return (
    <p className="mt-1 flex items-center gap-1.5 rounded-md bg-red-700 px-2 py-0.5 text-[0.75rem] font-semibold text-white">
      <CircleAlert size={12} aria-hidden />
      Não enviada ao WhatsApp
    </p>
  );
}
