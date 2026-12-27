import { Body, Controller, Post, Put, Req, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { TrocarSenhaDto } from './dto/trocar-senha.dto';
import { SenhaThrottlerGuard } from './guards/senha-throttler.guard';
import { LoginThrottlerGuard } from './guards/login-throttler.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @UseGuards(LoginThrottlerGuard)
  @Post('login')
  login(@Body() body: { email: string; senha: string }) {
    return this.authService.login(body.email, body.senha);
  }

  @UseGuards(JwtAuthGuard)
  @Post('me')
  me(@Req() req: any) {
    return req.user;
  }

  // Troca da própria senha (id sempre do JWT). Quem esqueceu a atual pede
  // para o admin redefinir em PATCH /users/:id.
  @UseGuards(JwtAuthGuard, SenhaThrottlerGuard)
  @Put('senha')
  trocarSenha(@Req() req: any, @Body() dto: TrocarSenhaDto) {
    return this.authService.trocarSenha(req.user, dto.senha_atual, dto.nova_senha);
  }
}
