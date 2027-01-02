import 'reflect-metadata';
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { QueryFailedError } from 'typeorm';
import { ConversationsService } from './conversations.service';
import { ConversationStatus } from './enums/conversation-status.enum';
import { ConversationTipo } from './enums/conversation-tipo.enum';

// Uma linha em memória no lugar do Postgres: findOne devolve cópia (cada
// requisição lê a sua) e update só altera se o critério ainda bater, como o
// UPDATE ... WHERE do banco.
function montar(status = ConversationStatus.AGUARDANDO) {
  const linha: any = {
    id: 'c1',
    tipo: ConversationTipo.CLIENTE,
    departamento_id: 'd1',
    atendente_id: null,
    status,
  };
  const eventos: any[] = [];
  const repo = {
    findOne: async () => ({ ...linha }),
    save: async (c: any) => Object.assign(linha, c),
    update: async (criterio: any, dados: any) => {
      const bate = Object.entries(criterio).every(([k, v]) => linha[k] === v);
      if (bate) Object.assign(linha, dados);
      return { affected: bate ? 1 : 0 };
    },
  };
  const service: ConversationsService = Object.assign(
    Object.create(ConversationsService.prototype),
    {
      conversationsRepository: repo,
      eventsGateway: { emitConversaAtualizada: (c: any) => eventos.push(c) },
    },
  );
  return { service, linha, eventos };
}

const atendente = (id: string): any => ({
  id,
  role: 'atendente',
  departamento_id: 'd1',
});

test('assumir coloca a conversa em atendimento com o atendente', async () => {
  const { service, linha, eventos } = montar();
  const conversa = await service.assumir('c1', atendente('ana'));
  assert.equal(conversa.atendente_id, 'ana');
  assert.equal(conversa.status, ConversationStatus.EM_ATENDIMENTO);
  assert.equal(linha.atendente_id, 'ana');
  assert.equal(eventos.length, 1);
});

test('dois atendentes assumindo ao mesmo tempo: só um consegue', async () => {
  const { service, linha, eventos } = montar();
  const resultados = await Promise.allSettled([
    service.assumir('c1', atendente('ana')),
    service.assumir('c1', atendente('bia')),
  ]);
  const venceram = resultados.filter((r) => r.status === 'fulfilled');
  assert.equal(venceram.length, 1);
  assert.equal(linha.atendente_id, (venceram[0] as any).value.atendente_id);
  assert.equal(eventos.length, 1);
});

test('assumir recusa conversa que não está aguardando', async () => {
  const { service } = montar(ConversationStatus.FINALIZADO);
  await assert.rejects(service.assumir('c1', atendente('ana')), /aguardando/);
});

// Banco que já tem uma conversa aberta do telefone e recusa a segunda, como
// o índice único parcial UQ_conversations_telefone_aberta.
function montarComAberta() {
  const aberta: any = { id: 'aberta', telefone: '55', status: 'aguardando' };
  const mensagens: any[] = [];
  const eventos: string[] = [];
  const consulta: any = {
    where: () => consulta,
    andWhere: () => consulta,
    orderBy: () => consulta,
    getCount: async () => 0,
    getOne: async () => aberta,
  };
  const service: ConversationsService = Object.assign(
    Object.create(ConversationsService.prototype),
    {
      conversationsRepository: {
        create: (c: any) => c,
        findOne: async () => ({
          id: 'antiga',
          telefone: '55',
          tipo: ConversationTipo.CLIENTE,
          departamento_id: 'd1',
          status: ConversationStatus.FINALIZADO,
        }),
        save: async () => {
          throw new QueryFailedError('INSERT', [], {
            code: '23505',
            constraint: 'UQ_conversations_telefone_aberta',
          } as any);
        },
        createQueryBuilder: () => consulta,
      },
      messagesRepository: {
        create: (m: any) => m,
        save: async (m: any) => mensagens.push(m),
      },
      botSessionsService: { consumirHistorico: async () => [] },
      eventsGateway: {
        emitNovaConversa: () => eventos.push('nova'),
        emitConversaAtualizada: () => eventos.push('atualizada'),
      },
    },
  );
  return { service, mensagens, eventos };
}

const dtoCriar: any = {
  telefone: '55',
  departamento_id: 'd1',
  mensagem_inicial: 'oi',
};

test('criar em duplicidade pelo n8n usa a conversa aberta e guarda a mensagem', async () => {
  const { service, mensagens, eventos } = montarComAberta();
  const conversa = await service.create(dtoCriar);
  assert.equal(conversa.id, 'aberta');
  assert.equal(mensagens[0].conversation_id, 'aberta');
  assert.equal(mensagens[0].mensagem, 'oi');
  assert.deepEqual(eventos, ['atualizada']);
});

test('criar em duplicidade pelo painel recusa sem devolver a conversa', async () => {
  const { service } = montarComAberta();
  await assert.rejects(
    service.create(dtoCriar, atendente('ana')),
    /Já existe uma conversa em aberto/,
  );
});

test('reabrir quando outra conversa abriu no mesmo instante recusa', async () => {
  const { service } = montarComAberta();
  await assert.rejects(
    service.reabrir('antiga', atendente('ana')),
    /Já existe uma conversa em aberto/,
  );
});

test('atendimento anterior: devolve o mais recente que o usuário pode ver', async () => {
  const { service } = montar();
  const conversa = (id: string, departamento_id: string) => ({
    id,
    departamento_id,
    tipo: ConversationTipo.CLIENTE,
    atendente_id: null,
  });
  (service as any).conversationsRepository.find = async () => [
    conversa('outro-setor', 'd2'),
    conversa('mesmo-setor', 'd1'),
  ];
  assert.deepEqual(await service.buscarAnterior('c1', atendente('a1')), {
    id: 'mesmo-setor',
  });
  assert.deepEqual(
    await service.buscarAnterior('c1', { ...atendente('a2'), role: 'admin' }),
    { id: 'outro-setor' },
  );
});
