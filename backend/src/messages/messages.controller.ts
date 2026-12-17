import {
  Controller,
  Delete,
  Get,
  Body,
  Param,
  Patch,
  Query,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { MessagesService } from './messages.service';
import { CreateMessageDto } from './dto/create-message.dto';
import { EditMessageDto } from './dto/edit-message.dto';
import { DeleteMessageDto } from './dto/delete-message.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { N8nOrJwtAuthGuard } from '../auth/guards/n8n-or-jwt-auth.guard';
import { parsePagina } from '../common/paginacao';

@Controller('conversations/:conversationId/messages')
export class MessagesController {
  constructor(private readonly messagesService: MessagesService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  findAll(
    @Param('conversationId') conversationId: string,
    @Req() req: any,
    @Query('pagina') pagina?: string,
    @Query('por_pagina') por_pagina?: string,
  ) {
    return this.messagesService.findByConversation(
      conversationId,
      req.user,
      parsePagina(pagina),
      parsePagina(por_pagina),
    );
  }

  // Só o painel autenticado busca mídia de volta — o n8n só empurra mídia
  // pra dentro (POST abaixo), nunca precisa reler o arquivo.
  @UseGuards(JwtAuthGuard)
  @Get(':id/media')
  async media(
    @Param('conversationId') conversationId: string,
    @Param('id') id: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const { buffer, mimetype } = await this.messagesService.getMedia(
      conversationId,
      id,
      req.user,
    );
    res.set('Content-Type', mimetype);
    res.send(buffer);
  }

  // N8nOrJwtAuthGuard: essa rota também é chamada pelo n8n quando o cliente
  // manda uma mensagem para uma conversa já existente (origem: cliente),
  // sem token de atendente — usa o header "x-n8n-api-key" nesse caso. O
  // painel usa a mesma rota (origem: atendente) com o JWT normal.
  @UseGuards(N8nOrJwtAuthGuard)
  @Post()
  create(
    @Param('conversationId') conversationId: string,
    @Body() dto: CreateMessageDto,
    @Req() req: any,
  ) {
    // req.user só existe se autenticou com JWT do painel; via
    // x-n8n-api-key vem undefined e o service mantém o fluxo do n8n.
    return this.messagesService.create(conversationId, dto, req.user);
  }

  // Só o próprio painel autenticado edita/apaga — e o service ainda checa
  // que req.user.id é quem mandou a mensagem (ver MessagesService.editar).
  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  editar(
    @Param('conversationId') conversationId: string,
    @Param('id') id: string,
    @Body() dto: EditMessageDto,
    @Req() req: any,
  ) {
    return this.messagesService.editar(
      conversationId,
      id,
      req.user,
      dto.mensagem,
      dto.instance,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  apagar(
    @Param('conversationId') conversationId: string,
    @Param('id') id: string,
    @Body() dto: DeleteMessageDto,
    @Req() req: any,
  ) {
    return this.messagesService.apagar(
      conversationId,
      id,
      req.user,
      dto.instance,
    );
  }
}
