// Rodar: node --test "evolution/*.test.js"
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { precisaReiniciar } = require('./vigia.js');

const min = 60_000;
const inicio = 1_000 * min;
const caso = (conectouApos, agoraApos, estado = 'open') =>
  precisaReiniciar({
    estado,
    conectadoEm: inicio + conectouApos,
    inicio,
    agora: inicio + agoraApos,
  });

test('conexão feita na partida não reinicia', () => {
  assert.equal(caso(20_000, 60 * min), false);
});
test('reconexão no meio da vida do processo reinicia', () => {
  assert.equal(caso(50 * min, 52 * min), true);
});
test('reconexão recente espera assentar', () => {
  assert.equal(caso(50 * min, 50 * min + 30_000), false);
});
test('ainda desconectada não reinicia (o alerta do n8n cuida)', () => {
  assert.equal(caso(50 * min, 55 * min, 'connecting'), false);
});
