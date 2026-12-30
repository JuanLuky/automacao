// Healthcheck do container da Evolution API (ver docker-compose).
// Quando o WhatsApp cai e a Evolution reconecta sozinha, ela pode continuar
// "open" sem receber mais nada (incidente de 2026-12-29 no PROGRESSO.md).
// Reiniciar a instância pela API mantém a fila interna travada; só o processo
// novo limpa. Por isso: avisa o n8n (e-mail) e encerra o processo 1, que o
// Docker religa pelo `restart: unless-stopped`.
const fs = require('node:fs');

// Conexão feita até aqui depois da partida é a normal, não uma reconexão.
const PARTIDA_MS = 120_000;
// Tempo para a reconexão assentar antes de reiniciar.
const ASSENTAR_MS = 60_000;

function precisaReiniciar({ estado, conectadoEm, inicio, agora }) {
  return (
    estado === 'open' &&
    conectadoEm - inicio > PARTIDA_MS &&
    agora - conectadoEm > ASSENTAR_MS
  );
}

async function vigiar() {
  const resposta = await fetch('http://127.0.0.1:8080/instance/fetchInstances', {
    headers: { apikey: process.env.AUTHENTICATION_API_KEY },
    signal: AbortSignal.timeout(5_000),
  });
  if (!resposta.ok) throw new Error(`Evolution respondeu ${resposta.status}`);

  const inicio = fs.statSync('/proc/1').ctimeMs;
  const caida = (await resposta.json()).find((i) =>
    precisaReiniciar({
      estado: i.connectionStatus,
      // A Evolution grava updatedAt da instância ao conectar.
      conectadoEm: Date.parse(i.updatedAt),
      inicio,
      agora: Date.now(),
    }),
  );
  if (!caida) return;

  // Sem o n8n o reinício acontece do mesmo jeito, só não sai o e-mail.
  await fetch('http://n8n:5678/webhook/evolution-reiniciada', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instance: caida.name, reconectou_em: caida.updatedAt }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
  process.kill(1, 'SIGTERM');
}

module.exports = { precisaReiniciar };

if (require.main === module) {
  vigiar().catch((erro) => {
    console.error(erro.message);
    process.exit(1);
  });
}
