#!/usr/bin/env bash
# Instalação do Maré numa VPS Ubuntu limpa (modelo: 1 instalação por cliente).
#
# O que faz, nesta ordem:
#   1. Instala Docker (+ plugin compose), git e openssl se faltarem;
#   2. Clona o repositório (ou atualiza, se já existir);
#   3. Gera o .env de produção com segredos aleatórios — incluindo a senha
#      do admin inicial, exibida UMA vez no final. Se o .env já existir,
#      NADA é sobrescrito (só completa variáveis novas que faltarem);
#   4. Sobe o Postgres, roda migrations e seed, depois sobe a stack inteira;
#   5. Espera os healthchecks e mostra os próximos passos manuais
#      (DNS, QR Code do WhatsApp, importar workflow do n8n, backup remoto).
#
# Uso (na VPS, como usuário com sudo — não precisa ser root):
#   DOMINIO_PAINEL=painel.cliente.com.br \
#   DOMINIO_API=api.cliente.com.br \
#   ACME_EMAIL=voce@exemplo.com.br \
#   ADMIN_EMAIL=admin@cliente.com.br \
#   ./scripts/install.sh
#
# Sem as variáveis acima, o script pergunta (se houver terminal). Variáveis
# opcionais:
#   REPO_URL            URL do git (padrão: repo oficial; use a URL SSH se o
#                       repositório for privado e a chave já estiver na VPS)
#   BRANCH              branch a instalar (padrão: main)
#   INSTALL_DIR         onde clonar (padrão: $HOME/mare). Se o script já
#                       estiver rodando de dentro de um clone, usa essa pasta.
#   ADMIN_PASSWORD      senha do admin inicial (padrão: gerar aleatória)
#   EVOLUTION_INSTANCE  nome da instância na Evolution (padrão: atendimento-empresa)
#   BACKUP_REMOTO       destino rclone do backup (pode preencher depois no .env)
#   CONFIGURAR_UFW=0    não mexe no firewall (padrão: configura se o ufw existir)
#   INSTALAR_CRON_BACKUP=1  agenda o backup diário às 3h no crontab do usuário
#
# Pré-requisito que o script NÃO faz por você: os registros DNS tipo A de
# DOMINIO_PAINEL e DOMINIO_API apontando pro IP da VPS (sem isso o Caddy não
# emite o certificado HTTPS).

set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/JuanLuky/automacao.git}"
BRANCH="${BRANCH:-main}"
EVOLUTION_INSTANCE="${EVOLUTION_INSTANCE:-atendimento-empresa}"
CONFIGURAR_UFW="${CONFIGURAR_UFW:-1}"
INSTALAR_CRON_BACKUP="${INSTALAR_CRON_BACKUP:-0}"

log()  { echo "[install] $*"; }
erro() { echo "[install] ERRO: $*" >&2; exit 1; }

SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  command -v sudo >/dev/null 2>&1 || erro "rode como root ou instale o sudo antes."
  SUDO="sudo"
fi

perguntar() { # perguntar VARIAVEL "rótulo"
  local var="$1" rotulo="$2"
  if [[ -z "${!var:-}" ]]; then
    if [[ -t 0 ]]; then
      read -r -p "$rotulo: " "$var"
    fi
    [[ -n "${!var:-}" ]] || erro "$var não definida (passe como variável de ambiente ou rode num terminal)."
  fi
}

# ── 1. Dependências ──────────────────────────────────────────────────────────
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  log "Instalando Docker (script oficial get.docker.com)..."
  command -v curl >/dev/null 2>&1 || { $SUDO apt-get update -y && $SUDO apt-get install -y curl; }
  curl -fsSL https://get.docker.com | $SUDO sh
fi
for ferramenta in git openssl; do
  if ! command -v "$ferramenta" >/dev/null 2>&1; then
    log "Instalando $ferramenta..."
    $SUDO apt-get update -y && $SUDO apt-get install -y "$ferramenta"
  fi
done
# Usuário atual no grupo docker (vale no próximo login; nesta sessão usa sudo
# se ainda não tiver acesso ao socket).
if [[ -n "$SUDO" ]] && ! docker info >/dev/null 2>&1; then
  $SUDO usermod -aG docker "$(id -un)" || true
  log "Usuário adicionado ao grupo docker — saia e entre de novo pra valer sem sudo."
fi
DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=($SUDO docker)

# ── 2. Código ────────────────────────────────────────────────────────────────
SCRIPT_RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -f "$SCRIPT_RAIZ/docker-compose.prod.yml" && -d "$SCRIPT_RAIZ/.git" ]]; then
  RAIZ="$SCRIPT_RAIZ"
  log "Usando o clone atual: $RAIZ"
else
  RAIZ="${INSTALL_DIR:-$HOME/mare}"
  if [[ -d "$RAIZ/.git" ]]; then
    log "Repositório já existe em $RAIZ — atualizando (git pull --ff-only)..."
    git -C "$RAIZ" pull --ff-only
  else
    log "Clonando $REPO_URL (branch $BRANCH) em $RAIZ..."
    git clone --branch "$BRANCH" "$REPO_URL" "$RAIZ"
  fi
fi
cd "$RAIZ"
COMPOSE=("${DOCKER[@]}" compose -f docker-compose.prod.yml)

# ── 3. Firewall (opcional) ───────────────────────────────────────────────────
if [[ "$CONFIGURAR_UFW" == "1" ]] && command -v ufw >/dev/null 2>&1; then
  log "Configurando ufw (SSH + 80 + 443)..."
  $SUDO ufw allow OpenSSH >/dev/null
  $SUDO ufw allow 80/tcp >/dev/null
  $SUDO ufw allow 443/tcp >/dev/null
  $SUDO ufw --force enable >/dev/null
fi

# ── 4. .env de produção ──────────────────────────────────────────────────────
segredo() { openssl rand -hex 32; }

# Extrai a chave de criptografia que o n8n já gerou no volume (instalação
# antiga sem N8N_ENCRYPTION_KEY no .env). Gerar uma nova nesse caso tornaria
# as credenciais salvas ilegíveis — por isso tenta recuperar antes.
chave_n8n_existente() {
  "${DOCKER[@]}" run --rm -v mare_n8n_data:/dados:ro alpine \
    sh -c 'sed -n "s/.*\"encryptionKey\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" /dados/config 2>/dev/null | head -n1' \
    2>/dev/null || true
}

completar_env() { # completar_env CHAVE VALOR — adiciona só se faltar
  if ! grep -q "^$1=" .env; then
    echo "$1=$2" >> .env
    log ".env: adicionado $1 (estava faltando)."
  fi
}

SENHA_ADMIN_GERADA=""
ENV_NOVO=0
if [[ -f .env ]]; then
  log ".env já existe — segredos atuais preservados, só completo o que faltar."
  # Variáveis novas de versões recentes da stack:
  if ! grep -q '^N8N_ENCRYPTION_KEY=' .env; then
    CHAVE="$(chave_n8n_existente)"
    if [[ -n "$CHAVE" ]]; then
      completar_env N8N_ENCRYPTION_KEY "$CHAVE"
      log "N8N_ENCRYPTION_KEY recuperada do volume n8n_data existente."
    else
      completar_env N8N_ENCRYPTION_KEY "$(segredo)"
    fi
  fi
  completar_env REDIS_PASSWORD "$(segredo)"
  completar_env ADMIN_EMAIL "${ADMIN_EMAIL:-admin@empresa.com}"
  if ! grep -q '^ADMIN_PASSWORD=' .env; then
    SENHA_ADMIN_GERADA="$(openssl rand -hex 16)"
    completar_env ADMIN_PASSWORD "${ADMIN_PASSWORD:-$SENHA_ADMIN_GERADA}"
    [[ -n "${ADMIN_PASSWORD:-}" ]] && SENHA_ADMIN_GERADA=""
  fi
else
  perguntar DOMINIO_PAINEL "Domínio do painel (ex: painel.cliente.com.br)"
  perguntar DOMINIO_API "Domínio da API (ex: api.cliente.com.br)"
  perguntar ACME_EMAIL "E-mail pro Let's Encrypt"
  perguntar ADMIN_EMAIL "E-mail do admin inicial"
  if [[ -z "${ADMIN_PASSWORD:-}" ]]; then
    ADMIN_PASSWORD="$(openssl rand -hex 16)"
    SENHA_ADMIN_GERADA="$ADMIN_PASSWORD"
  fi
  ENV_NOVO=1
  log "Gerando .env de produção com segredos aleatórios..."
  umask 077
  cat > .env <<EOF
# Gerado por scripts/install.sh em $(date '+%Y-%m-%d %H:%M'). Nunca commitar.
# Guarde uma cópia FORA da VPS (gerenciador de senhas): sem este arquivo —
# em especial sem a N8N_ENCRYPTION_KEY — o backup não restaura o n8n.
DOMINIO_PAINEL=$DOMINIO_PAINEL
DOMINIO_API=$DOMINIO_API
ACME_EMAIL=$ACME_EMAIL
POSTGRES_DB=postgres
POSTGRES_USER=postgres
POSTGRES_PASSWORD=$(segredo)
REDIS_PASSWORD=$(segredo)
EVOLUTION_API_KEY=$(segredo)
EVOLUTION_SERVER_URL=http://localhost:8089
N8N_USER=admin
N8N_PASSWORD=$(segredo)
N8N_ENCRYPTION_KEY=$(segredo)
JWT_SECRET=$(segredo)
JWT_EXPIRES_IN=8h
N8N_API_KEY=$(segredo)
ADMIN_EMAIL=$ADMIN_EMAIL
ADMIN_PASSWORD=$ADMIN_PASSWORD
NEXT_PUBLIC_EVOLUTION_INSTANCE=$EVOLUTION_INSTANCE
BACKUP_REMOTO=${BACKUP_REMOTO:-}
BACKUP_DIAS_RETENCAO=7
EOF
  chmod 600 .env
fi
chmod 600 .env

# ── 5. Build, migrations, seed, subir tudo ──────────────────────────────────
log "Build das imagens (primeira vez demora alguns minutos)..."
"${COMPOSE[@]}" build

PG_USER="$(grep -E '^POSTGRES_USER=' .env | tail -n1 | cut -d= -f2-)"
PG_USER="${PG_USER:-postgres}"
log "Subindo Postgres e Redis..."
"${COMPOSE[@]}" up -d postgres redis
for _ in $(seq 1 30); do
  if "${COMPOSE[@]}" exec -T postgres pg_isready -U "$PG_USER" >/dev/null 2>&1; then break; fi
  sleep 2
done
"${COMPOSE[@]}" exec -T postgres pg_isready -U "$PG_USER" >/dev/null \
  || erro "Postgres não ficou pronto — veja: docker compose -f docker-compose.prod.yml logs postgres"

log "Rodando migrations..."
"${COMPOSE[@]}" run --rm migrate

# Seed só faz sentido na instalação nova (cria o admin inicial). Numa
# reexecução do install com .env antigo, não roda de novo sem pedir.
if [[ "$ENV_NOVO" == "1" || -n "$SENHA_ADMIN_GERADA" || "${RODAR_SEED:-0}" == "1" ]]; then
  log "Rodando seed (cria o admin inicial a partir de ADMIN_EMAIL/ADMIN_PASSWORD)..."
  "${COMPOSE[@]}" run --rm migrate npm run seed
else
  log "Seed pulado (instalação já existia). Pra rodar: RODAR_SEED=1 ./scripts/install.sh"
fi

log "Subindo a stack inteira..."
"${COMPOSE[@]}" up -d

# ── 6. Esperar healthchecks ──────────────────────────────────────────────────
log "Aguardando healthchecks (até ~3 min)..."
PRAZO=$((SECONDS + 180))
while (( SECONDS < PRAZO )); do
  PENDENTES="$("${COMPOSE[@]}" ps --format '{{.Service}} {{.Health}}' 2>/dev/null \
    | awk '$2 != "" && $2 != "healthy" {print $1}' || true)"
  [[ -z "$PENDENTES" ]] && break
  sleep 5
done
"${COMPOSE[@]}" ps
if [[ -n "${PENDENTES:-}" ]]; then
  log "AVISO: ainda não saudáveis: $(echo "$PENDENTES" | tr '\n' ' ')"
  log "Veja os logs: docker compose -f docker-compose.prod.yml logs -f <serviço>"
fi

# ── 7. Cron do backup (opcional) ─────────────────────────────────────────────
if [[ "$INSTALAR_CRON_BACKUP" == "1" ]]; then
  LINHA="0 3 * * * $RAIZ/scripts/backup.sh >> $HOME/mare-backup.log 2>&1"
  if crontab -l 2>/dev/null | grep -qF "$RAIZ/scripts/backup.sh"; then
    log "Cron do backup já estava agendado."
  else
    (crontab -l 2>/dev/null; echo "$LINHA") | crontab -
    log "Backup diário agendado às 3h (log em $HOME/mare-backup.log)."
  fi
fi

# ── Resumo ───────────────────────────────────────────────────────────────────
# shellcheck disable=SC1091
set -a; source .env; set +a
echo
log "Instalação concluída."
echo "  Painel:  https://$DOMINIO_PAINEL"
echo "  API:     https://$DOMINIO_API"
echo "  Admin:   $ADMIN_EMAIL"
if [[ -n "$SENHA_ADMIN_GERADA" ]]; then
  echo "  Senha do admin (gerada agora, exibida SÓ desta vez): $SENHA_ADMIN_GERADA"
  echo "  → Entre no painel e TROQUE essa senha no primeiro acesso."
fi
cat <<'EOF'

Próximos passos (manuais, ver DEPLOY-VPS.md):
  1. Confirmar que painel/api abrem com HTTPS válido (DNS propagado).
  2. Guardar uma cópia do .env fora da VPS (gerenciador de senhas).
  3. Conectar o WhatsApp (QR Code na tela WhatsApp do painel ou túnel SSH)
     e configurar o webhook da instância: http://n8n:5678/webhook/whatsapp
  4. Importar o workflow do n8n pelo túnel SSH e configurar as credenciais
     (a credencial Redis usa a REDIS_PASSWORD do .env).
  5. Preencher BACKUP_REMOTO no .env (rclone), testar ./scripts/backup.sh
     e agendar no cron. Backup só nesta VPS não protege contra perda do disco.
  6. Configurar monitoramento externo (uptime do painel/API + alerta).
EOF
