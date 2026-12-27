import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { promises as fs } from 'fs';
import { join } from 'path';
import { User } from './entities/user.entity';

const DIRETORIO_PERFIS = join(process.cwd(), 'uploads', 'perfis');
const TAMANHO_MAXIMO_BYTES = 300 * 1024; // decodificado; o painel manda 256x256

// Perfil do próprio usuário logado: só a foto muda aqui. Nome, e-mail, papel
// e setor continuam sendo do admin (UsersService). O id vem sempre do JWT.
@Injectable()
export class ProfileService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  private caminho(id: string) {
    return join(DIRETORIO_PERFIS, `${id}.jpg`);
  }

  // Inativo ou excluído não mexe no perfil, mesmo com um JWT ainda válido.
  private async usuarioAtivo(id: string): Promise<User> {
    const user = await this.usersRepository.findOne({
      where: { id, ativo: true, excluido_em: IsNull() },
      relations: ['departamento'],
    });
    if (!user) throw new NotFoundException('Usuário não encontrado.');
    return user;
  }

  async me(id: string) {
    const u = await this.usuarioAtivo(id);
    // senha_hash já não vem (select: false); a lista abaixo deixa explícito o que sai.
    return {
      id: u.id,
      nome: u.nome,
      email: u.email,
      role: u.role,
      departamento_id: u.departamento_id,
      departamento: u.departamento ? { id: u.departamento.id, nome: u.departamento.nome } : null,
      foto_atualizada_em: u.foto_atualizada_em,
    };
  }

  async salvarFoto(id: string, imagemBase64: unknown) {
    await this.usuarioAtivo(id);
    if (typeof imagemBase64 !== 'string' || !imagemBase64) {
      throw new BadRequestException('Envie a imagem em imagem_base64.');
    }
    // Aceita "data:image/jpeg;base64,..." ou só o base64.
    const base64 = imagemBase64.replace(/^data:[^,]*,/, '');
    // Corta cedo antes de decodificar algo enorme (base64 ≈ 4/3 do tamanho).
    if (base64.length > Math.ceil((TAMANHO_MAXIMO_BYTES * 4) / 3) + 4) {
      throw new BadRequestException('A foto pode ter no máximo 300 KB.');
    }
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length === 0 || buffer.length > TAMANHO_MAXIMO_BYTES) {
      throw new BadRequestException('A foto pode ter no máximo 300 KB.');
    }
    // Confere os bytes, não o mimetype informado: só JPEG (FF D8 FF).
    if (!(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
      throw new BadRequestException('A foto precisa ser uma imagem JPEG.');
    }
    await fs.mkdir(DIRETORIO_PERFIS, { recursive: true });
    await fs.writeFile(this.caminho(id), buffer);
    const foto_atualizada_em = new Date();
    await this.usersRepository.update(id, { foto_atualizada_em });
    return { foto_atualizada_em };
  }

  async removerFoto(id: string) {
    await this.usuarioAtivo(id);
    await fs.rm(this.caminho(id), { force: true });
    await this.usersRepository.update(id, { foto_atualizada_em: null });
    return { foto_atualizada_em: null };
  }

  async lerFoto(id: string): Promise<Buffer> {
    const user = await this.usersRepository.findOne({ where: { id } });
    if (!user?.foto_atualizada_em) throw new NotFoundException('Sem foto.');
    try {
      return await fs.readFile(this.caminho(id));
    } catch {
      throw new NotFoundException('Sem foto.');
    }
  }
}
