import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConversationsService } from './conversations.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { StartConversationDto } from './dto/start-conversation.dto';
import { TransferConversationDto } from './dto/transfer-conversation.dto';
import { ConversationStatus } from './enums/conversation-status.enum';
import { ConversationTipo } from './enums/conversation-tipo.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { N8nOrJwtAuthGuard } from '../auth/guards/n8n-or-jwt-auth.guard';

@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversationsService: ConversationsService) {}

  // Rota usada pelo painel (autenticada)
  @UseGuards(JwtAuthGuard)
  @Get()
  findAll(
    @Req() req: any,
    @Query('status') status?: ConversationStatus,
    @Query('departamento_id') departamento_id?: string,
    @Query('busca') busca?: string,
    @Query('data_inicio') data_inicio?: string,
    @Query('data_fim') data_fim?: string,
    @Query('pagina') pagina?: string,
    @Query('por_pagina') por_pagina?: string,
    @Query('tipo') tipo?: ConversationTipo,
    @Query('tag_id') tag_id?: string,
    @Query('sem_ativo') sem_ativo?: string,
  ) {
    return this.conversationsService.findAll(req.user, {
      status,
      departamento_id,
      busca,
      data_inicio,
      data_fim,
      pagina: pagina ? parseInt(pagina, 10) : undefined,
      por_pagina: por_pagina ? parseInt(por_pagina, 10) : undefined,
      tipo,
      tag_id,
      sem_ativo: sem_ativo === 'true',
    });
  }

  // Métricas do dashboard (por setor/atendente + série diária) — precisa
  // vir ANTES de "@Get(':id')" abaixo, senão o Nest casa "metrics" como
  // valor de :id (rota de um segmento só, mesma pegadinha que "by-phone" e
  // "outbound" evitam por terem um segmento a mais no path).
  @UseGuards(JwtAuthGuard)
  @Get('metrics')
  metricas(
    @Req() req: any,
    @Query('departamento_id') departamento_id?: string,
    @Query('data_inicio') data_inicio?: string,
    @Query('data_fim') data_fim?: string,
  ) {
    if (!data_inicio || !data_fim) {
      throw new BadRequestException('Campos "data_inicio" e "data_fim" são obrigatórios.');
    }
    return this.conversationsService.metricas(req.user, { departamento_id, data_inicio, data_fim });
  }

  // Busca uma única conversa por id — usada pela tela de chat (cliente ou
  // grupo). Ver ConversationsService.buscarPorId.
  @UseGuards(JwtAuthGuard)
  @Get(':id')
  buscarPorId(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.buscarPorId(id, req.user);
  }

  // Atendimento anterior do mesmo telefone ({ id: null } se não houver) —
  // botão "Carregar mensagens antigas" do chat.
  @UseGuards(JwtAuthGuard)
  @Get(':id/anterior')
  buscarAnterior(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.buscarAnterior(id, req.user);
  }

  // Nome/foto ao vivo do WhatsApp (grupo) ou só foto (cliente, o nome já
  // vem salvo na conversa) — usado pelos avatares na fila/grupos/chat. Ver
  // ConversationsService.buscarInfoWhatsapp.
  @UseGuards(JwtAuthGuard)
  @Get(':id/whatsapp-info')
  buscarInfoWhatsapp(
    @Param('id') id: string,
    @Query('instance') instance: string,
    @Req() req: any,
  ) {
    if (!instance) {
      throw new BadRequestException('Campo "instance" é obrigatório.');
    }
    return this.conversationsService.buscarInfoWhatsapp(id, instance, req.user);
  }

  // Foto de quem escreveu uma mensagem dentro do grupo — resolve "lid" pra
  // telefone real via a lista de participantes do grupo antes de buscar a
  // foto (ver ConversationsService.buscarAvatarParticipante).
  @UseGuards(JwtAuthGuard)
  @Get(':id/participant-avatar')
  buscarAvatarParticipante(
    @Param('id') id: string,
    @Query('instance') instance: string,
    @Query('participante') participante: string,
    @Req() req: any,
  ) {
    if (!instance || !participante) {
      throw new BadRequestException('Campos "instance" e "participante" são obrigatórios.');
    }
    return this.conversationsService.buscarAvatarParticipante(id, instance, participante, req.user);
  }

  // Rota usada pelo n8n para checar se já existe conversa em aberto.
  // Sem login de atendente de propósito (o n8n não tem usuário) — protegida
  // por N8nOrJwtAuthGuard (header "x-n8n-api-key"), não mais só pela rede
  // interna do Docker.
  //
  // "texto" e "nome" são opcionais: o n8n manda o texto da mensagem e o
  // pushName do WhatsApp que disparou essa checagem (query params, não
  // corpo — GET) pra alimentar o histórico da aba Bot quando não existe
  // conversa (ver
  // ConversationsService.findConversaAtivaPorTelefone/BotSessionsService).
  @UseGuards(N8nOrJwtAuthGuard)
  @Get('by-phone/:telefone')
  findByPhone(
    @Param('telefone') telefone: string,
    @Query('texto') texto: string | undefined,
    @Query('nome') nome: string | undefined,
    @Query('mensagem_id') mensagemId: string | undefined,
    @Req() req: any,
  ) {
    // req.user só existe se autenticou com JWT; via x-n8n-api-key vem
    // undefined e o service mantém o comportamento do n8n.
    return this.conversationsService.findConversaAtivaPorTelefone(
      telefone,
      texto,
      nome,
      req.user,
      mensagemId,
    );
  }

  // Rota usada pelo n8n para criar o atendimento quando o cliente escolhe o setor.
  @UseGuards(N8nOrJwtAuthGuard)
  @Post()
  create(@Body() dto: CreateConversationDto, @Req() req: any) {
    return this.conversationsService.create(dto, req.user);
  }

  // "Chamar o cliente sem ele chamar" — inicia atendimento pelo painel.
  // Autenticada (diferente do POST / acima, que o n8n usa sem token): o
  // atendimento nasce no nome de quem chamou, então precisa saber quem é.
  @UseGuards(JwtAuthGuard)
  @Post('outbound')
  iniciar(@Body() dto: StartConversationDto, @Req() req: any) {
    return this.conversationsService.iniciar(dto, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/assume')
  assumir(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.assumir(id, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/transfer')
  transferir(
    @Param('id') id: string,
    @Body() dto: TransferConversationDto,
    @Req() req: any,
  ) {
    return this.conversationsService.transferir(id, dto, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/finish')
  finalizar(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.finalizar(id, req.user);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/reopen')
  reabrir(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.reabrir(id, req.user);
  }
}
