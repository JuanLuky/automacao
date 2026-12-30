import 'reflect-metadata';
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { MessagesService } from './messages.service';

function montar(enviarMensagem: () => Promise<any>) {
  const linhas = new Map<string, any>();
  const eventos: any[] = [];
  const service: MessagesService = Object.assign(
    Object.create(MessagesService.prototype),
    {
      logger: { error: () => undefined },
      messagesRepository: {
        create: (m: any) => m,
        save: async (m: any) => {
          linhas.set(m.id, { ...m });
          return m;
        },
        update: async (id: string, dados: any) =>
          Object.assign(linhas.get(id), dados),
      },
      conversationsRepository: {
        findOne: async () => ({ id: 'c1', tipo: 'cliente', telefone: '55' }),
      },
      evolutionService: { enviarMensagem },
      eventsGateway: { emitNovaMensagem: (m: any) => eventos.push(m) },
    },
  );
  return { service, linhas, eventos };
}

const dto: any = { origem: 'atendente', mensagem: 'oi', instance: 'x' };

test('envio que falha: marca a mensagem, avisa o painel e devolve erro', async () => {
  const { service, linhas, eventos } = montar(async () => {
    throw new Error('Evolution fora do ar');
  });
  await assert.rejects(service.create('c1', dto), /não foi enviada/);
  assert.equal([...linhas.values()][0].envio_falhou, true);
  assert.equal(eventos.length, 1);
  assert.equal(eventos[0].envio_falhou, true);
});

test('envio que dá certo não marca falha e guarda o id do WhatsApp', async () => {
  const { service, linhas, eventos } = montar(async () => ({ id: 'wpp1' }));
  await service.create('c1', dto);
  const [linha] = [...linhas.values()];
  assert.ok(!linha.envio_falhou);
  assert.equal(linha.evolution_message_id, 'wpp1');
  assert.equal(eventos.length, 1);
});

test('sem "instance" a mensagem do atendente nem é gravada', async () => {
  const { service, linhas } = montar(async () => ({ id: 'wpp1' }));
  await assert.rejects(
    service.create('c1', { ...dto, instance: undefined }),
    /instance/,
  );
  assert.equal(linhas.size, 0);
});
