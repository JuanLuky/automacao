import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { SessaoService } from './sessao.service';

// Separado do AuthModule para o WebsocketModule poder usar sem ciclo
// (AuthModule importa UsersModule, que importa WebsocketModule).
@Module({
  imports: [TypeOrmModule.forFeature([User])],
  providers: [SessaoService],
  exports: [SessaoService],
})
export class SessaoModule {}
