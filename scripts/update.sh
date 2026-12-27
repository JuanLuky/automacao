#!/usr/bin/env bash
# Atualização do Maré em produção, com backup prévio e rollback simples.
#
# Ordem (de propósito — a versão antiga subia o app novo antes da migration
# e o backup era só recomendação):
#   1. Registra o commit atual (pra onde o rollback volta);
#   2. Backup completo (scripts/backup.sh) — obrigatório;
#   3. Completa variáveis novas no .env, se a versão nova exigir
#      (N8N_ENCRYPTION_KEY é RECUPERADA do volume existente, nunca gerada
#      por cima das credenciais já salvas; REDIS_PASSWORD é gerada);
#   4. git pull --ff-only + build das imagens;
#   5. Migrations ANTES de subir o backend novo;
#   6. Sobe a stack e espera os healthchecks.
# Se qualquer passo depois do pull falhar, volta pro commit anterior,
# rebuilda e sobe de novo. ATENÇÃO: migration já aplicada não é desfeita
# pelo rollback de código — se a versão nova mudou o schema de forma
# incompatível, a saída é restaurar o backup do passo 2 (ver DEPLOY-VPS.md).
#
# Uso:  ./scripts/update.sh
# Opções por variável de ambiente:
#   PULAR_BACKUP=1   pula o backup prévio (NÃO recomendado; só emergência)
#   PERMITIR_SUJO=1  atualiza mesmo com alterações locais não commitadas

set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"

log()  { echo "[update] $*"; }
erro() { echo "[update] ERRO: $*" >&2; exit 1; }

[[ -f .env ]] || erro ".env não encontrado em $RAIZ — isto é uma instalação de produção? (ver scripts/install.sh)"
[[ -d .git ]] || erro "$RAIZ não é um clone git — sem como atualizar/rollback."

DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo docker)
COMPOSE=("${DOCKER[@]}" compose -f docker-compose.prod.yml)

if [[ -n "$(git status --porcelain)" && "${PERMITIR_SUJO:-0}" != "1" ]]; then
  erro "há alterações locais não commitadas. Commite/descarte antes, ou rode com PERMITIR_SUJO=1."
fi

COMMIT_ANTERIOR="$(git rev-parse HEAD)"
mkdir -p backups
echo "$COMMIT_ANTERIOR" > backups/.ultimo-commit-antes-update
log "Commit atual registrado: $COMMIT_ANTERIOR"

# ── Backup prévio (obrigatório) ──────────────────────────────────────────────
if [[ "${PULAR_BACKUP:-0}" == "1" ]]; then
  log "AVISO: backup prévio pulado por PULAR_BACKUP=1. Se a atualização quebrar o banco, não há volta."
else
  log "Backup prévio..."
  ./scripts/backup.sh
fi

# ── Completar .env com variáveis novas ───────────────────────────────────────
completar_env() { # completar_env CHAVE VALOR
  if ! grep -q "^$1=" .env; then
    echo "$1=$2" >> .env
    log ".env: adicionado $1."
    return 0
  fi
  return 1
}

if ! grep -q '^N8N_ENCRYPTION_KEY=' .env; then
  CHAVE="$("${DOCKER[@]}" run --rm -v mare_n8n_data:/dados:ro alpine \
    sh -c 'sed -n "s/.*\"encryptionKey\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" /dados/config 2>/dev/null | head -n1' \
    2>/dev/null || true)"
  if [[ -n "$CHAVE" ]]; then
    completar_env N8N_ENCRYPTION_KEY "$CHAVE" || true
    log "N8N_ENCRYPTION_KEY recuperada do volume n8n_data (credenciais atuais preservadas)."
  else
    completar_env N8N_ENCRYPTION_KEY "$(openssl rand -hex 32)" || true
    log "N8N_ENCRYPTION_KEY gerada (não havia chave no volume — n8n novo ou volume vazio)."
  fi
fi
if completar_env REDIS_PASSWORD "$(openssl rand -hex 32)"; then
  log "AVISO: Redis ganhou senha agora. Atualize a credencial Redis DENTRO do n8n"
  log "       (host redis, porta 6379, banco 0) com a REDIS_PASSWORD do .env,"
  log "       senão o workflow perde o acesso ao Redis."
fi
completar_env ADMIN_EMAIL "admin@empresa.com" || true
completar_env ADMIN_PASSWORD "$(openssl rand -hex 16)" || true
chmod 600 .env

# ── Pull + build + migration + subir, com rollback ───────────────────────────
rollback() {
  log "ROLLBACK: voltando pro commit $COMMIT_ANTERIOR..."
  git checkout "$COMMIT_ANTERIOR" || { log "Rollback de código falhou — intervenção manual necessária."; return 1; }
  "${COMPOSE[@]}" build && "${COMPOSE[@]}" up -d \
    || { log "Rollback subiu com erro — veja os logs e considere restaurar o backup prévio."; return 1; }
  log "Rollback concluído (código na versão anterior; migrations já aplicadas NÃO foram desfeitas)."
  log "Pra voltar pra branch depois de corrigir: git checkout <branch> && ./scripts/update.sh"
}

atualizar() {
  log "Buscando código novo (git pull --ff-only)..."
  git pull --ff-only

  if [[ "$(git rev-parse HEAD)" == "$COMMIT_ANTERIOR" ]]; then
    log "Já está na versão mais nova — nada a fazer."
    return 0
  fi
  log "Novo commit: $(git rev-parse HEAD)"

  # Workflow do n8n mudou? Reimport continua manual (credenciais não vêm no JSON).
  if git diff --name-only "$COMMIT_ANTERIOR"..HEAD | grep -qiE 'n8n.*\.json$'; then
    log "AVISO: o workflow do n8n mudou nesta versão — reimporte pelo túnel SSH"
    log "       depois da atualização e reconfigure as credenciais (ver DEPLOY-VPS.md)."
  fi

  log "Build das imagens..."
  "${COMPOSE[@]}" build
  "${COMPOSE[@]}" --profile ferramentas build migrate

  log "Migrations (antes de subir o backend novo)..."
  "${COMPOSE[@]}" run --rm migrate

  log "Subindo a stack..."
  "${COMPOSE[@]}" up -d

  log "Aguardando healthchecks (até ~3 min)..."
  local prazo=$((SECONDS + 180)) pendentes=""
  while (( SECONDS < prazo )); do
    pendentes="$("${COMPOSE[@]}" ps --format '{{.Service}} {{.Health}}' 2>/dev/null \
      | awk '$2 != "" && $2 != "healthy" {print $1}' || true)"
    [[ -z "$pendentes" ]] && break
    sleep 5
  done
  "${COMPOSE[@]}" ps
  if [[ -n "$pendentes" ]]; then
    log "Serviços não saudáveis após a atualização: $(echo "$pendentes" | tr '\n' ' ')"
    return 1
  fi
}

if ! atualizar; then
  log "Atualização falhou."
  rollback || true
  erro "atualização abortada; sistema voltou (ou tentou voltar) pro commit $COMMIT_ANTERIOR. Backup prévio em backups/."
fi

log "Atualização concluída: $COMMIT_ANTERIOR → $(git rev-parse HEAD)"
