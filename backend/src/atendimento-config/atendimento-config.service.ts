import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AtendimentoConfig,
  ModoAtendimento,
} from './entities/atendimento-config.entity';
import { UpdateAtendimentoConfigDto } from './dto/update-atendimento-config.dto';
import { AvaliarEntradaDto } from './dto/avaliar-entrada.dto';
import { DepartmentsService } from '../departments/departments.service';
import { Department } from '../departments/entities/department.entity';

// Default em memória, usado se a tabela estiver vazia (seed não rodou) —
// mesmo padrão de AUTO_MESSAGES_PADRAO. Textos idênticos aos que eram fixos
// nos nodes "Montar Menu"/"Montar Confirmação" do n8n antes desta feature.
export const ATENDIMENTO_CONFIG_PADRAO = {
  modo: ModoAtendimento.SETORES,
  departamento_unico_id: null as string | null,
  mensagem_boas_vindas:
    'Olá! Seja bem-vindo(a) 👋\n\nRecebemos sua mensagem e em instantes um atendente vai continuar seu atendimento por aqui. 🙂',
  mensagem_menu:
    'Olá! Seja bem-vindo(a) 👋\n\nEscolha o departamento que você deseja falar:\n\n{opcoes}\n\nDigite o número da opção desejada.',
  mensagem_confirmacao_setor:
    'Perfeito! Você foi direcionado para o setor de *{setor}*. Em instantes um atendente vai continuar seu atendimento por aqui. 🙂',
};

type AtendimentoConfigDados = Omit<
  AtendimentoConfig,
  'id' | 'atualizado_em' | 'departamento_unico'
>;

export type ResultadoEntrada =
  | {
      acao: 'criar_conversa';
      departamento_id: string;
      departamento_nome: string;
      mensagem: string;
    }
  | { acao: 'enviar_menu'; mensagem: string };

@Injectable()
export class AtendimentoConfigService {
  constructor(
    @InjectRepository(AtendimentoConfig)
    private readonly repo: Repository<AtendimentoConfig>,
    private readonly departmentsService: DepartmentsService,
  ) {}

  async obter(): Promise<AtendimentoConfig | AtendimentoConfigDados> {
    const [config] = await this.repo.find({ take: 1 });
    return config ?? ATENDIMENTO_CONFIG_PADRAO;
  }

  async atualizar(dto: UpdateAtendimentoConfigDto): Promise<AtendimentoConfig> {
    let [config] = await this.repo.find({ take: 1 });
    if (!config) {
      config = this.repo.create(ATENDIMENTO_CONFIG_PADRAO);
    }
    Object.assign(config, dto);

    if (config.modo === ModoAtendimento.UNICO) {
      // Falha aqui, no salvar, em vez de o cliente ficar sem resposta no
      // WhatsApp depois.
      const ativos = await this.departmentsService.findAll();
      if (ativos.length === 0) {
        throw new BadRequestException(
          'Cadastre ao menos um setor ativo antes de usar o atendimento único — é a fila onde as conversas vão entrar.',
        );
      }
      if (
        config.departamento_unico_id &&
        !ativos.some((d) => d.id === config!.departamento_unico_id)
      ) {
        throw new BadRequestException('O setor escolhido não existe ou está inativo.');
      }
    }

    return this.repo.save(config);
  }

  // Decide o que o n8n faz com a mensagem de quem ainda não tem atendimento
  // aberto: criar a conversa já (modo único, ou escolha válida no menu) ou
  // (re)enviar o menu. Numeração do menu = ordem alfabética dos setores
  // ativos, igual à que o n8n usava.
  async avaliarEntrada(dto: AvaliarEntradaDto): Promise<ResultadoEntrada> {
    const config = await this.obter();
    const departamentos = await this.departmentsService.findAll();
    const nome = dto.nome?.trim() || '';

    if (config.modo === ModoAtendimento.UNICO) {
      const departamento =
        departamentos.find((d) => d.id === config.departamento_unico_id) ??
        departamentos[0];
      if (!departamento) {
        throw new BadRequestException(
          'Atendimento único sem nenhum setor ativo para receber as conversas.',
        );
      }
      return this.criarConversa(departamento, config.mensagem_boas_vindas, nome);
    }

    const numero = Number((dto.texto ?? '').trim());
    const valido =
      Number.isInteger(numero) && numero >= 1 && numero <= departamentos.length;
    if (valido) {
      return this.criarConversa(
        departamentos[numero - 1],
        config.mensagem_confirmacao_setor,
        nome,
      );
    }

    const opcoes = departamentos.map((d, i) => `${i + 1} - ${d.nome}`).join('\n');
    const template = config.mensagem_menu.includes('{opcoes}')
      ? config.mensagem_menu
      : `${config.mensagem_menu.trimEnd()}\n\n{opcoes}`;
    return {
      acao: 'enviar_menu',
      mensagem: aplicarTemplate(template, { opcoes, nome }),
    };
  }

  private criarConversa(
    departamento: Department,
    template: string,
    nome: string,
  ): ResultadoEntrada {
    return {
      acao: 'criar_conversa',
      departamento_id: departamento.id,
      departamento_nome: departamento.nome,
      mensagem: aplicarTemplate(template, { setor: departamento.nome, nome }),
    };
  }
}

// Troca {chave} pelo valor. {nome} vazio (cliente sem nome no WhatsApp)
// some junto com o espaço antes dele, pra "Olá {nome}!" virar "Olá!".
function aplicarTemplate(template: string, valores: Record<string, string>): string {
  let texto = template;
  for (const [chave, valor] of Object.entries(valores)) {
    const marcador = `{${chave}}`;
    texto = valor
      ? texto.split(marcador).join(valor)
      : texto.split(` ${marcador}`).join('').split(marcador).join('');
  }
  return texto;
}
