import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { UsuarioAutenticado } from './usuario-autenticado';

// O bcrypt ignora em silêncio o que passa de 72 bytes.
const MAXIMO_BYTES_SENHA = 72;

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async login(email: string, senha: string) {
    // incluirSenha: único lugar que precisa do hash (comparar no login).
    const user = await this.usersService.findByEmail(email, true);

    // Mensagem genérica de propósito: não revelar se o email existe ou não
    if (!user || !user.ativo || !user.senha_hash) {
      throw new UnauthorizedException('Credenciais inválidas.');
    }

    const senhaValida = await bcrypt.compare(senha, user.senha_hash);
    if (!senhaValida) {
      throw new UnauthorizedException('Credenciais inválidas.');
    }

    return {
      access_token: this.emitirToken(user),
      user: {
        id: user.id,
        nome: user.nome,
        email: user.email,
        role: user.role,
        departamento_id: user.departamento_id,
        foto_atualizada_em: user.foto_atualizada_em,
      },
    };
  }

  // Derruba todas as sessões abertas e devolve um token novo, para quem
  // trocou continuar logado neste aparelho.
  async trocarSenha(usuario: UsuarioAutenticado, senhaAtual: string, novaSenha: string) {
    const user = await this.usersService.findByEmail(usuario.email, true);
    // 400, não 401: o painel trata 401 como sessão vencida e deslogaria.
    if (!user || !(await bcrypt.compare(senhaAtual, user.senha_hash))) {
      throw new BadRequestException('A senha atual não confere.');
    }
    if (Buffer.byteLength(novaSenha) > MAXIMO_BYTES_SENHA) {
      throw new BadRequestException('A nova senha é longa demais.');
    }
    if (novaSenha === senhaAtual) {
      throw new BadRequestException('A nova senha precisa ser diferente da atual.');
    }

    await this.usersService.trocarSenha(user.id, novaSenha);
    return { access_token: this.emitirToken(user) };
  }

  private emitirToken(user: UsuarioAutenticado): string {
    return this.jwtService.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
      departamento_id: user.departamento_id,
    });
  }
}
