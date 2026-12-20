import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AtendimentoConfig } from './entities/atendimento-config.entity';
import { AtendimentoConfigService } from './atendimento-config.service';
import { AtendimentoConfigController } from './atendimento-config.controller';
import { DepartmentsModule } from '../departments/departments.module';

@Module({
  imports: [TypeOrmModule.forFeature([AtendimentoConfig]), DepartmentsModule],
  controllers: [AtendimentoConfigController],
  providers: [AtendimentoConfigService],
})
export class AtendimentoConfigModule {}
