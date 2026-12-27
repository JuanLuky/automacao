#!/usr/bin/env bash
# Backup da produção (docker-compose.prod.yml), restaurável numa VPS nova:
#   - os 3 bancos do Postgres (atendimento_db, evolution_db, n8n_db) em
#     formato custom do pg_dump (-Fc, restaura com pg_restore);
#   - backend/uploads (mídias das conversas);
#   - volume evolution_instances (sessão do WhatsApp — sem ela, restaurar
#     exige escanear o QR de novo);
#   - volume n8n_data (config do n8n + dados binários dos workflows). O
#     banco do n8n vai no dump acima; as CREDENCIAIS dos workflows só
#     voltam legíveis com a mesma N8N_ENCRYPTION_KEY do .env — por isso o
#     .env precisa estar guardado FORA da VPS (este script NÃO copia o .env
#     pro backup de propósito: backup remoto com todos os segredos dentro
#     vira o alvo mais valioso da stack).
#
# Uso (a partir de qualquer pasta):   ./scripts/backup.sh
# Agendado (cron, todo dia às 3h):    0 3 * * * /caminho/do/repo/scripts/backup.sh >> /var/log/mare-backup.log 2>&1
#
# Lê BACKUP_REMOTO e BACKUP_DIAS_RETENCAO do .env da raiz. Com BACKUP_REMOTO
# preenchido, envia a pasta do dia pro destino via rclone (precisa de
# "rclone config" feito antes). Restauração: ver DEPLOY-VPS.md.

set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"

# Com EMPRESA definida (scripts/empresas.sh), tudo vem de empresas/<nome>/ e
# do projeto Docker mare-<nome>. Sem ela, é a instalação única de sempre.
BASE="$RAIZ"
PASTA_UPLOADS="$RAIZ/backend"
PROJETO_PADRAO="mare"
COMPOSE=(docker compose -f docker-compose.prod.yml)
if [[ -n "${EMPRESA:-}" ]]; then
  BASE="$RAIZ/empresas/$EMPRESA"
  PASTA_UPLOADS="$BASE"
  PROJETO_PADRAO="mare-$EMPRESA"
  COMPOSE=(docker compose -p "$PROJETO_PADRAO" --env-file "$BASE/.env"
    -f docker-compose.prod.yml -f docker-compose.empresa.yml)
fi

if [[ ! -f "$BASE/.env" ]]; then
  echo "ERRO: .env não encontrado em $BASE — backup abortado." >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a; source "$BASE/.env"; set +a

DATA="$(date +%Y-%m-%d_%H%M)"
DESTINO="$BASE/backups/$DATA"
RETENCAO="${BACKUP_DIAS_RETENCAO:-7}"
# Nome do projeto no compose prod é "mare" (name: mare) → volumes mare_*.
PROJETO="${COMPOSE_PROJECT_NAME:-$PROJETO_PADRAO}"

if [[ -z "${N8N_ENCRYPTION_KEY:-}" ]]; then
  echo "[$(date)] AVISO: N8N_ENCRYPTION_KEY vazia no .env — as credenciais do n8n" >&2
  echo "         podem não restaurar. O volume n8n_data vai no backup, mas fixe a" >&2
  echo "         chave no .env (ver .env.prod.example) e guarde o .env fora da VPS." >&2
fi

# Sem Postgres de pé não há dump — falhar alto em vez de gerar pasta vazia
# que parece backup válido.
if ! "${COMPOSE[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER:?POSTGRES_USER vazio no .env}" >/dev/null 2>&1; then
  echo "ERRO: Postgres não respondeu (stack parada?). Backup abortado." >&2
  exit 1
fi

mkdir -p "$DESTINO" "$PASTA_UPLOADS/uploads"
echo "[$(date)] Backup em $DESTINO"

for banco in atendimento_db evolution_db n8n_db; do
  # Dump em arquivo temporário e só promove se terminar: dump cortado no
  # meio não pode passar por backup bom.
  "${COMPOSE[@]}" exec -T postgres pg_dump -U "$POSTGRES_USER" -Fc "$banco" > "$DESTINO/$banco.dump.tmp"
  if [[ ! -s "$DESTINO/$banco.dump.tmp" ]]; then
    echo "ERRO: dump de $banco ficou vazio — backup abortado." >&2
    exit 1
  fi
  mv "$DESTINO/$banco.dump.tmp" "$DESTINO/$banco.dump"
done

tar -czf "$DESTINO/uploads.tar.gz" -C "$PASTA_UPLOADS" uploads

for volume in evolution_instances n8n_data; do
  docker run --rm -v "${PROJETO}_${volume}:/dados:ro" -v "$DESTINO":/saida alpine \
    tar -czf "/saida/${volume}.tar.gz" -C /dados .
done

# Manifesto de integridade: na restauração, `sha256sum -c SHA256SUMS`
# confirma que nenhum arquivo corrompeu no caminho.
(cd "$DESTINO" && sha256sum ./*.dump ./*.tar.gz > SHA256SUMS)

if [[ -n "${BACKUP_REMOTO:-}" ]]; then
  if ! command -v rclone >/dev/null 2>&1; then
    echo "ERRO: BACKUP_REMOTO preenchido mas rclone não está instalado/configurado." >&2
    exit 1
  fi
  rclone copy "$DESTINO" "$BACKUP_REMOTO/$DATA"
  echo "[$(date)] Enviado para $BACKUP_REMOTO/$DATA"
else
  echo "[$(date)] AVISO: BACKUP_REMOTO vazio — backup ficou só nesta VPS (não protege contra perda do disco)."
fi

# Retenção local (o remoto é controlado pela regra do bucket).
find "$BASE/backups" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$RETENCAO" -exec rm -rf {} +
echo "[$(date)] OK"
