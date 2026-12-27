import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from './entities/user.entity';
import { parsePagina } from '../common/paginacao';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  findAll(
    @Query('pagina') pagina?: string,
    @Query('por_pagina') por_pagina?: string,
  ) {
    return this.usersService.findAll(
      parsePagina(pagina),
      parsePagina(por_pagina),
    );
  }

  @Post()
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateUserDto, @Req() req: any) {
    return this.usersService.update(id, dto, req.user.id);
  }

  @Patch(':id/inactivate')
  inactivate(@Param('id') id: string, @Req() req: any) {
    return this.usersService.setAtivo(id, false, req.user.id);
  }

  @Patch(':id/reactivate')
  reactivate(@Param('id') id: string, @Req() req: any) {
    return this.usersService.setAtivo(id, true, req.user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: any) {
    return this.usersService.remove(id, req.user.id);
  }
}
