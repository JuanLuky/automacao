import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Department } from '../../departments/entities/department.entity';

export enum UserRole {
  ADMIN = 'admin',
  ATENDENTE = 'atendente',
  // Como atendente (só vê a fila/dashboard do próprio setor por padrão),
  // mas pode alternar pra ver todos os setores via um toggle no painel
  // (ver useVerTodosSetores no frontend). O isolamento é garantido no
  // backend (ver auth/usuario-autenticado.ts): atendente só acessa
  // conversas do próprio departamento (+ atribuídas a ele e grupos);
  // admin e supervisor têm visão total no servidor.
  SUPERVISOR = 'supervisor',
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ unique: true })
  email: string;

  // Nunca retornar esse campo nas respostas da API nem no socket.
  // select: false = o TypeORM não carrega a coluna em nenhuma query comum
  // (find, relations, leftJoinAndSelect) — só quem pedir explicitamente
  // com addSelect('user.senha_hash') recebe o hash, e isso só acontece no
  // login (ver UsersService.findByEmail com incluirSenha).
  @Column({ select: false })
  senha_hash: string;

  // Última troca de senha: derruba os tokens emitidos antes dela (ver
  // SessaoService). select: false porque só essa checagem precisa dela.
  @Column({ type: 'timestamptz', nullable: true, select: false })
  senha_alterada_em: Date | null;

  @Column({ type: 'uuid', nullable: true })
  departamento_id: string | null;

  @ManyToOne(() => Department, { nullable: true })
  @JoinColumn({ name: 'departamento_id' })
  departamento: Department;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.ATENDENTE })
  role: UserRole;

  @Column({ default: true })
  ativo: boolean;

  // Soft-delete: preenchido só quando o usuário é "excluído" (ex: desligado).
  // Diferente de ativo=false sozinho (ex: férias), que é reversível e continua
  // aparecendo no GET /users. excluido_em preenchido = some da lista.
  @Column({ type: 'timestamptz', nullable: true })
  excluido_em: Date | null;

  // Foto de perfil (só interna, nunca vai pra Evolution): o arquivo fica em
  // uploads/perfis/<id>.jpg; esta data serve de versão pro cache do painel.
  @Column({ type: 'timestamptz', nullable: true })
  foto_atualizada_em: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  criado_em: Date;
}
