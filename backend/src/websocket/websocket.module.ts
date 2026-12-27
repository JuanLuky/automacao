import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { SessaoModule } from '../auth/sessao.module';
import { EventsGateway } from './events.gateway';

@Module({
  imports: [
    SessaoModule,
    // Mesmo JWT_SECRET do auth HTTP (ver AuthModule) — o gateway valida o
    // token do handshake do Socket.IO com o mesmo segredo/expiração.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
      }),
    }),
  ],
  providers: [EventsGateway],
  exports: [EventsGateway],
})
export class WebsocketModule {}
