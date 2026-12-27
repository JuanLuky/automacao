import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { UsuarioAutenticado } from './usuario-autenticado';

// Claims do JWT que importam aqui. Papel e setor também vão no token, mas
// não são usados: valem os do banco (ver SessaoService.validar).
export interface ClaimsSessao {
  sub?: string;
  iat?: number;
}

// Única regra de "este token ainda vale?", usada pelo HTTP (JwtStrategy) e
// pelo handshake do Socket.IO (EventsGateway). A assinatura e o exp já foram
// conferidos por quem chama; aqui entra o que só o banco sabe.
@Injectable()
export class SessaoService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  // null = sessão recusada: usuário inexistente, inativo, excluído ou token
  // emitido antes da última troca de senha.
  async validar(claims: ClaimsSessao): Promise<UsuarioAutenticado | null> {
    if (!claims?.sub) return null;

    const user = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.senha_alterada_em')
      .where('user.id = :id', { id: claims.sub })
      .andWhere('user.ativo = true')
      .andWhere('user.excluido_em IS NULL')
      .getOne();
    if (!user) return null;

    // iat vem em segundos: arredonda a troca para baixo, senão o token
    // emitido no mesmo segundo dela (o da própria troca) seria recusado.
    if (user.senha_alterada_em) {
      const trocaEmSegundos = Math.floor(user.senha_alterada_em.getTime() / 1000);
      if ((claims.iat ?? 0) < trocaEmSegundos) return null;
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      departamento_id: user.departamento_id,
    };
  }
}
