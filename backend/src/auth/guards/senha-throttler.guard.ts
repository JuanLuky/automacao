import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

// Limite do PUT /auth/senha, por usuário: quem achar um painel aberto não
// consegue ficar chutando a senha atual. Usar depois do JwtAuthGuard
// (precisa de req.user). Mesmos números do login (ver AuthModule).
@Injectable()
export class SenhaThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return `senha:${req.user.id}`;
  }
}
