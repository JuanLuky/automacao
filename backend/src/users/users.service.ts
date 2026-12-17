import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  Paginado,
  montarPaginado,
  normalizarPaginacao,
} from '../common/paginacao';

const SALT_ROUNDS = 10;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  async create(dto: CreateUserDto): Promise<Omit<User, 'senha_hash'>> {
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
    const { senha_hash: _senha_hash, ...semSenha } = salvo;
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

  async update(id: string, dto: UpdateUserDto): Promise<Omit<User, 'senha_hash'>> {
    const user = await this.findOneAtivo(id);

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
    }

    await this.usersRepository.update(id, alteracoes);
    const salvo = await this.findOneAtivo(id);
    const { senha_hash: _senha_hash, ...semSenha } = salvo;
    return semSenha;
  }

  async setAtivo(id: string, ativo: boolean): Promise<Omit<User, 'senha_hash'>> {
    await this.findOneAtivo(id);
    // update() parcial pelo mesmo motivo do update() acima (senha_hash
    // select: false não pode ir num save() da entidade carregada).
    await this.usersRepository.update(id, { ativo });
    const salvo = await this.findOneAtivo(id);
    const { senha_hash: _senha_hash, ...semSenha } = salvo;
    return semSenha;
  }

  async remove(id: string): Promise<void> {
    await this.findOneAtivo(id);
    await this.usersRepository.update(id, {
      ativo: false,
      excluido_em: new Date(),
    });
  }
}
