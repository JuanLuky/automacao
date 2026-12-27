import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../users/entities/user.entity';
import { ConversationTipo } from '../conversations/enums/conversation-tipo.enum';

// Forma de `req.user` depois do JwtAuthGuard (ver JwtStrategy.validate) e
// também do usuário autenticado no handshake do Socket.IO
// (ver EventsGateway.handleConnection) — os dois vêm de SessaoService.validar,
// com papel e setor lidos do banco, não do token.
export interface UsuarioAutenticado {
  id: string;
  email: string;
  role: UserRole;
  departamento_id: string | null;
}

// Campos mínimos de uma conversa pra decidir acesso — evita acoplar este
// helper à entidade Conversation inteira.
export interface ConversaAcessivel {
  tipo: ConversationTipo;
  departamento_id: string | null;
  atendente_id: string | null;
}

// Admin e supervisor enxergam/operam todos os setores. Pro supervisor isso
// formaliza no servidor o "ver todos os setores" que antes era só um toggle
// client-side no painel.
export function temVisaoTotal(
  usuario: UsuarioAutenticado | null | undefined,
): boolean {
  return (
    usuario?.role === UserRole.ADMIN || usuario?.role === UserRole.SUPERVISOR
  );
}

// Regra de isolamento por departamento (modelo 1 instalação por cliente):
// - admin/supervisor: tudo;
// - atendente: conversas do próprio departamento, as atribuídas a ele
//   (cobre atendente sem departamento e conversa que caiu no nome dele) e
//   grupos — grupo não pertence a setor nenhum (departamento_id sempre
//   null, ver Conversation) e o produto já define que todo atendente tem
//   acesso à aba Grupos;
// - atendente sem departamento: só as atribuídas a ele (+ grupos);
// - conversa de cliente sem departamento e sem atendente: só visão total.
export function podeAcessarConversa(
  usuario: UsuarioAutenticado,
  conversa: ConversaAcessivel,
): boolean {
  if (temVisaoTotal(usuario)) return true;
  if (conversa.tipo === ConversationTipo.GRUPO) return true;
  if (conversa.atendente_id && conversa.atendente_id === usuario.id) {
    return true;
  }
  return (
    !!usuario.departamento_id &&
    conversa.departamento_id === usuario.departamento_id
  );
}

export function garantirAcessoConversa(
  usuario: UsuarioAutenticado,
  conversa: ConversaAcessivel,
): void {
  if (!podeAcessarConversa(usuario, conversa)) {
    throw new ForbiddenException(
      'Você não tem acesso a conversas de outro departamento.',
    );
  }
}

// Pra criar/iniciar conversa num departamento (outbound do painel, ou
// POST /conversations chamado com JWT em vez da chave do n8n): atendente só
// abre conversa no próprio setor. Grupo não tem setor, então passa.
export function garantirDepartamentoDoUsuario(
  usuario: UsuarioAutenticado,
  departamentoId: string | null | undefined,
): void {
  if (temVisaoTotal(usuario)) return;
  if (!departamentoId) return;
  if (usuario.departamento_id !== departamentoId) {
    throw new ForbiddenException(
      'Você só pode abrir conversas no seu departamento.',
    );
  }
}
