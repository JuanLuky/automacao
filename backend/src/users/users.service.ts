import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User, UserRole } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  Paginado,
  montarPaginado,
  normalizarPaginacao,
} from '../common/paginacao';
import { EventsGateway } from '../websocket/events.gateway';

const SALT_ROUNDS = 10;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly eventsGateway: EventsGateway,
  ) {}

  async create(
    dto: CreateUserDto,
  ): Promise<Omit<User, 'senha_hash' | 'senha_alterada_em'>> {
    const existente = await this.findByEmail(dto.email);
    if (existente) {
      throw new ConflictException('Já existe um usuário com esse email.');
    }

    const senha_hash = await bcrypt.hash(dto.senha, SALT_ROUNDS);

    const user = this.usersRepository.create({
      nome: dto.nome,
      email: dto.email,
      senha_hash,
      departamento_id: dto.departamento_id ?? null,
      role: dto.role,
    });

    const salvo = await this.usersRepository.save(user);
    const {
      senha_hash: _senha_hash,
      senha_alterada_em: _senha_alterada_em,
      ...semSenha
    } = salvo;
    return semSenha;
  }

  // senha_hash tem select: false na entidade, então por padrão ele NÃO vem
  // aqui. Só o login (AuthService) passa incluirSenha=true, que adiciona a
  // coluna explicitamente via addSelect.
  findByEmail(email: string, incluirSenha = false): Promise<User | null> {
    const qb = this.usersRepository
      .createQueryBuilder('user')
      .where('user.email = :email', { email });
    if (incluirSenha) {
      qb.addSelect('user.senha_hash');
    }
    return qb.getOne();
  }

  async findAll(
    pagina?: number,
    porPagina?: number,
  ): Promise<Paginado<Omit<User, 'senha_hash'>>> {
    const pag = normalizarPaginacao(pagina, porPagina);
    const [users, total] = await this.usersRepository.findAndCount({
      where: { excluido_em: IsNull() },
      relations: ['departamento'],
      order: { nome: 'ASC', id: 'ASC' },
      skip: pag.skip,
      take: pag.take,
    });
    const dados = users.map(
      ({ senha_hash: _senha_hash, ...semSenha }) => semSenha,
    );
    return montarPaginado(dados, total, pag.pagina, pag.por_pagina);
  }

  private async findOneAtivo(id: string): Promise<User> {
    const user = await this.usersRepository.findOne({
      where: { id, excluido_em: IsNull() },
    });
    if (!user) {
      throw new NotFoundException('Usuário não encontrado.');
    }
    return user;
  }

  // `solicitanteId` é o admin logado: ele não pode se trancar para fora
  // (perder o papel, se inativar ou se excluir) — outro admin faz isso.
  async update(
    id: string,
    dto: UpdateUserDto,
    solicitanteId: string,
  ): Promise<Omit<User, 'senha_hash'>> {
    const user = await this.findOneAtivo(id);
    if (id === solicitanteId && dto.role !== undefined && dto.role !== UserRole.ADMIN) {
      throw new BadRequestException('Você não pode tirar o seu próprio acesso de administrador.');
    }

    if (dto.email && dto.email !== user.email) {
      const existente = await this.findByEmail(dto.email);
      if (existente) {
        throw new ConflictException('Já existe um usuário com esse email.');
      }
      user.email = dto.email;
    }

    // update() parcial em vez de save(): a entidade foi carregada sem
    // senha_hash (select: false) e um save() dela poderia tentar gravar a
    // coluna como vazia. Aqui só as colunas alteradas vão pro UPDATE — a
    // senha só muda se dto.senha vier.
    const alteracoes: Partial<User> = { email: user.email };
    if (dto.nome !== undefined) alteracoes.nome = dto.nome;
    if (dto.departamento_id !== undefined) {
      alteracoes.departamento_id = dto.departamento_id;
    }
    if (dto.role !== undefined) alteracoes.role = dto.role;
    if (dto.senha) {
      alteracoes.senha_hash = await bcrypt.hash(dto.senha, SALT_ROUNDS);
      alteracoes.senha_alterada_em = new Date();
    }

    const mudouAcesso =
      Boolean(dto.senha) ||
      (dto.role !== undefined && dto.role !== user.role) ||
      (dto.departamento_id !== undefined && dto.departamento_id !== user.departamento_id);

    await this.usersRepository.update(id, alteracoes);
    if (mudouAcesso) this.eventsGateway.desconectarUsuario(id);
    const salvo = await this.findOneAtivo(id);
    const { senha_hash: _senha_hash, ...semSenha } = salvo;
    return semSenha;
  }

  // Troca feita pelo próprio usuário (a senha atual já foi conferida em
  // AuthService.trocarSenha). Derruba todas as sessões abertas dele.
  async trocarSenha(id: string, novaSenha: string): Promise<void> {
    await this.usersRepository.update(id, {
      senha_hash: await bcrypt.hash(novaSenha, SALT_ROUNDS),
      senha_alterada_em: new Date(),
    });
    this.eventsGateway.desconectarUsuario(id);
  }

  async setAtivo(
    id: string,
    ativo: boolean,
    solicitanteId: string,
  ): Promise<Omit<User, 'senha_hash'>> {
    if (!ativo && id === solicitanteId) {
      throw new BadRequestException('Você não pode inativar a sua própria conta.');
    }
    await this.findOneAtivo(id);
    // update() parcial pelo mesmo motivo do update() acima (senha_hash
    // select: false não pode ir num save() da entidade carregada).
    await this.usersRepository.update(id, { ativo });
    if (!ativo) this.eventsGateway.desconectarUsuario(id);
    const salvo = await this.findOneAtivo(id);
    const { senha_hash: _senha_hash, ...semSenha } = salvo;
    return semSenha;
  }

  async remove(id: string, solicitanteId: string): Promise<void> {
    if (id === solicitanteId) {
      throw new BadRequestException('Você não pode excluir a sua própria conta.');
    }
    await this.findOneAtivo(id);
    await this.usersRepository.update(id, {
      ativo: false,
      excluido_em: new Date(),
    });
    this.eventsGateway.desconectarUsuario(id);
  }
}
