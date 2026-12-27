import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { ClaimsSessao, SessaoService } from '../sessao.service';
import { UsuarioAutenticado } from '../usuario-autenticado';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly sessaoService: SessaoService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET'),
    });
  }

  // O retorno daqui vira "req.user" em qualquer rota protegida por
  // JwtAuthGuard. Consulta o banco a cada chamada: inativar, excluir ou
  // mudar papel/setor vale na hora, sem esperar o token vencer.
  async validate(payload: ClaimsSessao): Promise<UsuarioAutenticado> {
    const usuario = await this.sessaoService.validar(payload);
    if (!usuario) throw new UnauthorizedException('Sessão encerrada.');
    return usuario;
  }
}
