#!/usr/bin/env bash
# Várias empresas na mesma VPS, cada uma com a sua cópia isolada do Maré.
# Passo a passo completo em DEPLOY-VARIAS-EMPRESAS.md.
#
#   ./scripts/empresas.sh preparar                       Docker, firewall e backup diário (1ª vez)
#   ./scripts/empresas.sh nova NOME DOMINIO EMAIL_ADMIN  instala uma empresa
#   ./scripts/empresas.sh lista                          empresas, domínios e situação
#   ./scripts/empresas.sh tunel NOME                     comando do túnel SSH dessa empresa
#   ./scripts/empresas.sh backup [NOME]                  backup de uma ou de todas
#   ./scripts/empresas.sh atualizar                      backup + versão nova em todas, uma por vez
#   ./scripts/empresas.sh compose NOME ...               docker compose direto (logs, ps, stop...)
#
# Cada empresa vive em empresas/<nome>/ (.env, uploads/, backups/) e no projeto
# Docker mare-<nome>. Nada disso vai para o git.

set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"

log()  { echo "[empresas] $*"; }
erro() { echo "[empresas] ERRO: $*" >&2; exit 1; }
segredo() { openssl rand -hex 32; }

ler() { # ler NOME VARIAVEL — valor no .env da empresa
  sed -n "s/^$2=//p" "empresas/$1/.env" | tail -n1
}

listar_nomes() {
  local arquivo
  for arquivo in empresas/*/.env; do
    [[ -f "$arquivo" ]] && basename "$(dirname "$arquivo")"
  done
  return 0
}

exigir_empresa() {
  [[ -n "${1:-}" && -f "empresas/$1/.env" ]] \
    || erro "empresa '${1:-}' não encontrada. Existentes: $(listar_nomes | tr '\n' ' ')"
}

compor() { # compor NOME args... — docker compose da empresa
  local nome="$1"; shift
  docker compose -p "mare-$nome" --env-file "empresas/$nome/.env" \
    -f docker-compose.prod.yml -f docker-compose.empresa.yml "$@"
}

borda() { docker compose --env-file empresas/.borda.env -f docker-compose.borda.yml "$@"; }

esperar_saudavel() { # esperar_saudavel NOME — até 3 min
  local prazo=$((SECONDS + 180)) pendentes=""
  while (( SECONDS < prazo )); do
    # "sem healthcheck" não existe nesta stack: vazio conta como pendente.
    pendentes="$(compor "$1" ps -a --format '{{.Service}} {{.State}} {{.Health}}' \
      | awk '$2 != "running" || $3 != "healthy" {print $1}')"
    [[ -z "$pendentes" ]] && return 0
    sleep 3
  done
  log "$1: não ficaram saudáveis: $(echo "$pendentes" | tr '\n' ' ')"
  log "Logs: ./scripts/empresas.sh compose $1 logs --tail 100 <serviço>"
  return 1
}

versao_atual() { git rev-parse --short=12 HEAD; }

construir() { # construir NOME VERSAO — uma vez por versão, serve para todas
  local imagem faltando=0
  for imagem in backend frontend migrate; do
    docker image inspect "mare-$imagem:$2" >/dev/null 2>&1 || faltando=1
  done
  (( faltando )) || return 0
  log "Compilando a versão $2 (alguns minutos; as outras empresas não recompilam)..."
  MARE_VERSAO="$2" compor "$1" --profile ferramentas build backend frontend migrate
}

subir_borda() {
  borda up -d --wait
  borda exec -T caddy caddy reload --config /etc/caddy/Caddyfile
}

# ── preparar ─────────────────────────────────────────────────────────────────
cmd_preparar() {
  local sudo=""
  [[ "$(id -u)" -eq 0 ]] || sudo="sudo"
  if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
    log "Instalando Docker (script oficial get.docker.com)..."
    curl -fsSL https://get.docker.com | $sudo sh
  fi
  command -v openssl >/dev/null 2>&1 || $sudo apt-get install -y openssl
  if command -v ufw >/dev/null 2>&1; then
    log "Firewall: só SSH, 80 e 443."
    $sudo ufw allow OpenSSH >/dev/null
    $sudo ufw allow 80/tcp >/dev/null
    $sudo ufw allow 443/tcp >/dev/null
    $sudo ufw --force enable >/dev/null
  fi
  if crontab -l 2>/dev/null | grep -qF "$RAIZ/scripts/empresas.sh backup"; then
    log "Backup diário já estava agendado."
  else
    { crontab -l 2>/dev/null || true
      echo "0 3 * * * bash $RAIZ/scripts/empresas.sh backup >> $HOME/mare-backup.log 2>&1"
    } | crontab -
    log "Backup diário de todas as empresas às 3h (log em $HOME/mare-backup.log)."
  fi
  if ! docker info >/dev/null 2>&1; then
    $sudo usermod -aG docker "$(id -un)"
    log "Saia do SSH e entre de novo antes de continuar (grupo docker)."
  fi
}

# ── nova ─────────────────────────────────────────────────────────────────────
cmd_nova() {
  local nome="${1:-}" dominio="${2:-}" email="${3:-}" outra base n nova=0
  [[ "$nome" =~ ^[a-z][a-z0-9-]{1,18}[a-z0-9]$ ]] \
    || erro "NOME inválido: use de 3 a 20 letras minúsculas, números ou hífen (ex.: clinica-sol)."
  # "borda" é o projeto Docker do Caddy central.
  [[ "$nome" != "borda" ]] || erro "o nome 'borda' é reservado."
  docker info >/dev/null 2>&1 || erro "sem acesso ao Docker. Rode antes: ./scripts/empresas.sh preparar"

  mkdir -p empresas/.caddy
  if [[ ! -f empresas/.borda.env ]]; then
    [[ -n "${ACME_EMAIL:-}" ]] || erro "na primeira empresa, informe seu e-mail: ACME_EMAIL=voce@... ./scripts/empresas.sh nova ..."
    echo "ACME_EMAIL=$ACME_EMAIL" > empresas/.borda.env
  fi

  if [[ -f "empresas/$nome/.env" ]]; then
    [[ -z "$dominio" || "$dominio" == "$(ler "$nome" DOMINIO_PAINEL)" ]] \
      || erro "$nome já existe com outro domínio ($(ler "$nome" DOMINIO_PAINEL))."
    log "$nome já existe: mantenho os segredos e continuo a instalação."
    dominio="$(ler "$nome" DOMINIO_PAINEL)"
    email="$(ler "$nome" ADMIN_EMAIL)"
  else
    [[ "$dominio" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] \
      || erro "DOMINIO inválido: use só o endereço, sem https:// (ex.: clinica.seudominio.com.br)."
    [[ "$email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || erro "EMAIL_ADMIN inválido."
    for outra in $(listar_nomes); do
      [[ "$(ler "$outra" DOMINIO_PAINEL)" != "$dominio" ]] || erro "o domínio $dominio já é da empresa $outra."
    done

    # Bloco de 10 portas locais por empresa: 20010, 20020, ...
    for (( n = 1; n <= 99; n++ )); do
      base=$((20000 + n * 10))
      grep -qs "^PORTA_PAINEL=$((base + 1))$" empresas/*/.env || break
    done

    nova=1
    mkdir -p "empresas/$nome/uploads"
    ( umask 077
      cat > "empresas/$nome/.env" <<EOF
# Gerado por scripts/empresas.sh em $(date '+%Y-%m-%d %H:%M'). Nunca commitar.
# Guarde uma cópia FORA da VPS: sem a N8N_ENCRYPTION_KEY, o backup não
# recupera as credenciais do n8n.
EMPRESA=$nome
MARE_VERSAO=$(versao_atual)
DOMINIO_PAINEL=$dominio
DOMINIO_API=$dominio
ACME_EMAIL=nao-usado@exemplo.com
PORTA_PAINEL=$((base + 1))
PORTA_API=$((base + 2))
PORTA_EVOLUTION=$((base + 3))
PORTA_N8N=$((base + 4))
PORTA_POSTGRES=$((base + 5))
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
ADMIN_EMAIL=$email
ADMIN_PASSWORD=$(openssl rand -hex 16)
NEXT_PUBLIC_EVOLUTION_INSTANCE=atendimento-empresa
BACKUP_REMOTO=
BACKUP_DIAS_RETENCAO=7
EOF
    )
  fi

  local livre
  livre="$(awk '/MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)"
  (( livre >= 2000 )) || log "AVISO: só ${livre} MB de memória livre. Cada empresa usa cerca de 1,2 GB parada."

  construir "$nome" "$(ler "$nome" MARE_VERSAO)"
  log "$nome: banco, migrations e admin..."
  compor "$nome" up -d --wait postgres redis
  compor "$nome" run --rm migrate
  compor "$nome" run --rm migrate npm run seed
  log "$nome: subindo tudo..."
  compor "$nome" up -d
  esperar_saudavel "$nome" || erro "$nome não subiu por completo. Corrija e rode o mesmo comando de novo."

  # O domínio só entra no ar depois que a empresa está de pé.
  cat > "empresas/.caddy/$nome.caddy" <<EOF
$dominio {
	encode zstd gzip
	handle_path /api/* {
		reverse_proxy 127.0.0.1:$(ler "$nome" PORTA_API)
	}
	handle /socket.io/* {
		reverse_proxy 127.0.0.1:$(ler "$nome" PORTA_API)
	}
	handle {
		reverse_proxy 127.0.0.1:$(ler "$nome" PORTA_PAINEL)
	}
}
EOF
  subir_borda

  echo
  log "$nome instalada."
  echo "  Painel: https://$dominio"
  echo "  Admin:  $email"
  if (( nova )); then
    echo "  Senha:  $(ler "$nome" ADMIN_PASSWORD)   (troque no primeiro acesso)"
  else
    echo "  Senha:  a inicial está em empresas/$nome/.env (ADMIN_PASSWORD)"
  fi
  echo
  echo "Falta fazer: copiar empresas/$nome/.env para fora da VPS, conectar o WhatsApp,"
  echo "importar o fluxo do n8n e preencher BACKUP_REMOTO (DEPLOY-VARIAS-EMPRESAS.md)."
}

# ── lista / tunel ────────────────────────────────────────────────────────────
cmd_lista() {
  local nome total ok
  printf '%-20s %-38s %-14s %s\n' EMPRESA DOMINIO VERSAO SAUDAVEIS
  for nome in $(listar_nomes); do
    total="$(compor "$nome" ps -a -q | wc -l)"
    ok="$(compor "$nome" ps --format '{{.Health}}' | grep -cx healthy || true)"
    printf '%-20s %-38s %-14s %s\n' "$nome" "$(ler "$nome" DOMINIO_PAINEL)" "$(ler "$nome" MARE_VERSAO)" "$ok/$total"
  done
}

cmd_tunel() {
  exigir_empresa "${1:-}"
  echo "No seu computador (um túnel por vez, uma empresa por vez):"
  echo "ssh -N -L 5678:localhost:$(ler "$1" PORTA_N8N) -L 8089:localhost:$(ler "$1" PORTA_EVOLUTION) -L 5433:localhost:$(ler "$1" PORTA_POSTGRES) $(id -un)@IP_DA_VPS"
  echo "n8n: http://localhost:5678 | Evolution: http://localhost:8089/manager | Postgres: localhost:5433"
}

# ── backup ───────────────────────────────────────────────────────────────────
cmd_backup() {
  local nome falhas="" nomes
  if [[ -n "${1:-}" ]]; then exigir_empresa "$1"; nomes="$1"; else nomes="$(listar_nomes)"; fi
  # Uma por vez, para não somar o esforço de disco; a falha de uma não
  # impede o backup das outras, mas o comando termina com erro.
  for nome in $nomes; do
    EMPRESA="$nome" bash scripts/backup.sh || falhas+=" $nome"
  done
  [[ -z "$falhas" ]] || erro "backup falhou em:$falhas"
}

# ── atualizar ────────────────────────────────────────────────────────────────
atualizar_uma() { # atualizar_uma NOME VERSAO
  local nome="$1" nova="$2" anterior
  anterior="$(ler "$nome" MARE_VERSAO)"
  if [[ "$anterior" == "$nova" ]]; then log "$nome já está em $nova."; return 0; fi
  log "$nome: $anterior → $nova"
  # Migration antes do backend novo; se falhar, a versão antiga segue no ar.
  MARE_VERSAO="$nova" compor "$nome" run --rm migrate || return 1
  sed -i "s/^MARE_VERSAO=.*/MARE_VERSAO=$nova/" "empresas/$nome/.env"
  if compor "$nome" up -d && esperar_saudavel "$nome"; then return 0; fi
  log "$nome: voltando para $anterior (migrations já aplicadas não são desfeitas)..."
  sed -i "s/^MARE_VERSAO=.*/MARE_VERSAO=$anterior/" "empresas/$nome/.env"
  compor "$nome" up -d || true
  return 1
}

cmd_atualizar() {
  local nomes nome nova antes
  nomes="$(listar_nomes)"
  [[ -n "$nomes" ]] || erro "nenhuma empresa instalada."
  [[ -z "$(git status --porcelain)" ]] || erro "há alterações locais não commitadas nesta pasta."
  antes="$(git rev-parse HEAD)"

  log "Backup de todas antes de mexer..."
  cmd_backup
  git pull --ff-only
  nova="$(versao_atual)"
  if git diff --name-only "$antes" HEAD | grep -q '^fluxo-.*\.json$'; then
    log "AVISO: o fluxo do n8n mudou. Reimporte em cada empresa depois da atualização."
  fi

  construir "$(head -n1 <<<"$nomes")" "$nova"
  for nome in $nomes; do
    atualizar_uma "$nome" "$nova" \
      || erro "parei em $nome. As empresas seguintes continuam na versão anterior."
  done
  subir_borda
  log "Todas na versão $nova. Imagens antigas ocupam disco; confira com: docker image ls 'mare-*'"
}

main() {
  local comando="${1:-}"
  [[ $# -eq 0 ]] || shift
  case "$comando" in
    preparar)  cmd_preparar ;;
    nova)      cmd_nova "$@" ;;
    lista)     cmd_lista ;;
    tunel)     cmd_tunel "$@" ;;
    backup)    cmd_backup "$@" ;;
    atualizar) cmd_atualizar ;;
    compose)   exigir_empresa "${1:-}"; compor "$@" ;;
    *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
  esac
}

# Tudo em funções e exit na mesma linha: "atualizar" troca este arquivo no
# meio da execução (git pull), e o bash lê o script aos poucos.
main "$@"; exit
