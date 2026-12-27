import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { UsersModule } from '../users/users.module';
import { SessaoModule } from './sessao.module';

@Module({
  imports: [
    UsersModule,
    SessaoModule,
    PassportModule,
    // Só o login usa (LoginThrottlerGuard) — 5 tentativas por minuto por
    // IP+e-mail; passou disso, bloqueia essa combinação por 5 minutos.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5, blockDuration: 5 * 60_000 }]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '8h'),
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy],
})
export class AuthModule {}
