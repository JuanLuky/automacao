import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProfileService } from './profile.service';

// Fora do UsersController de propósito: aquele é só admin; este é de
// qualquer usuário logado, e só para a própria foto (id sempre do JWT).
@UseGuards(JwtAuthGuard)
@Controller('profile')
export class ProfileController {
  constructor(private readonly profileService: ProfileService) {}

  @Get('me')
  me(@Req() req: any) {
    return this.profileService.me(req.user.id);
  }

  @Put('me/foto')
  salvarFoto(@Req() req: any, @Body() body: { imagem_base64?: unknown }) {
    return this.profileService.salvarFoto(req.user.id, body?.imagem_base64);
  }

  @Delete('me/foto')
  removerFoto(@Req() req: any) {
    return this.profileService.removerFoto(req.user.id);
  }

  @Get(':id/foto')
  async foto(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const buffer = await this.profileService.lerFoto(id);
    res.set({
      'Content-Type': 'image/jpeg',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=86400',
    });
    res.send(buffer);
  }
}
