import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('departments')
export class Department {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  // Código curto de identificação (RH, FIN...). O menu do WhatsApp não usa
  // mais: a numeração é a ordem alfabética dos setores ativos.
  @Column({ unique: true })
  codigo: string;

  @Column({ default: true })
  ativo: boolean;
}
