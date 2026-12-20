import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { AtendimentoConfigService } from './atendimento-config.service';
import { UpdateAtendimentoConfigDto } from './dto/update-atendimento-config.dto';
import { AvaliarEntradaDto } from './dto/avaliar-entrada.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { N8nOrJwtAuthGuard } from '../auth/guards/n8n-or-jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@Controller('atendimento-config')
export class AtendimentoConfigController {
  constructor(private readonly service: AtendimentoConfigService) {}

  // Tela /departamentos (só admin).
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @Get()
  obter() {
    return this.service.obter();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @Patch()
  atualizar(@Body() dto: UpdateAtendimentoConfigDto) {
    return this.service.atualizar(dto);
  }

  // Chamado pelo n8n (header "x-n8n-api-key") no lugar do antigo
  // "Buscar Departamentos" + lógica de menu dentro do workflow.
  @UseGuards(N8nOrJwtAuthGuard)
  @Post('avaliar-entrada')
  @HttpCode(200)
  avaliarEntrada(@Body() dto: AvaliarEntradaDto) {
    return this.service.avaliarEntrada(dto);
  }
}
