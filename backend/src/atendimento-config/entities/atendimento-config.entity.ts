import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Department } from '../../departments/entities/department.entity';

export enum ModoAtendimento {
  // Padrão histórico: cliente recebe o menu numerado de setores e escolhe.
  SETORES = 'setores',
  // Empresa pequena (ex: clínica de estética) com uma fila só: o cliente
  // recebe uma única mensagem de boas-vindas, sem menu, e a conversa já
  // entra na fila do setor escolhido aqui.
  UNICO = 'unico',
}

// Configuração global de como o cliente é recebido no WhatsApp — linha
// única (singleton), mesmo padrão de BusinessHours/AutoMessages. Lida pelo
// n8n via POST /atendimento-config/avaliar-entrada, que decide se manda o
// menu ou já cria a conversa (regra de negócio fica no backend).
@Entity('atendimento_config')
export class AtendimentoConfig {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20, default: ModoAtendimento.SETORES })
  modo: ModoAtendimento;

  // Setor que recebe todas as conversas no modo "unico". Nulo = primeiro
  // setor ativo em ordem alfabética (ver AtendimentoConfigService).
  @Column({ type: 'uuid', nullable: true })
  departamento_unico_id: string | null;

  @ManyToOne(() => Department, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'departamento_unico_id' })
  departamento_unico: Department | null;

  // Modo "unico": única mensagem que o cliente recebe ao escrever.
  // Aceita {nome} (nome do cliente no WhatsApp) e {setor}.
  @Column('text')
  mensagem_boas_vindas: string;

  // Modo "setores": texto do menu. {opcoes} vira a lista numerada
  // ("1 - Financeiro"...); se o admin apagar o marcador, a lista vai no fim.
  @Column('text')
  mensagem_menu: string;

  // Modo "setores": confirmação depois da escolha. {setor} = nome do setor.
  @Column('text')
  mensagem_confirmacao_setor: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  atualizado_em: Date;
}
