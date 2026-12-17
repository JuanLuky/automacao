# Deploy numa VPS (produção)

Passo a passo pra colocar o Maré no ar numa VPS, com HTTPS, portas internas fechadas e backup automático. Modelo: **uma VPS por cliente** (infra isolada). Arquivos envolvidos: `docker-compose.prod.yml`, `Caddyfile`, `.env.prod.example`, `scripts/install.sh`, `scripts/update.sh`, `scripts/backup.sh`.

> Pra rodar em dev na sua máquina, o roteiro continua sendo o [`SETUP-NOVA-MAQUINA.md`](./SETUP-NOVA-MAQUINA.md). Este arquivo reaproveita as partes de configuração da Evolution API/n8n de lá e só explica o que muda.

## Como fica no ar

```
Internet ──443──► Caddy (HTTPS automático)
                    ├── painel.cliente.com ──► frontend :3001
                    └── api.cliente.com ─────► backend  :3000 (API + WebSocket)

Só dentro da VPS (rede Docker): postgres, redis, evolution-api, n8n
Acesso de admin a n8n / Evolution Manager / Postgres: túnel SSH (passo 7)
```

## 0. Escolher a VPS

- **Mínimo recomendado:** 2 vCPU, **4 GB de RAM**, 40 GB de disco SSD. A stack usa por volta de 1,5–2 GB de RAM (conferir com `docker stats` depois de subir).
- **Sistema:** Ubuntu 24.04 LTS.
- **Região:** Brasil (São Paulo) ou o mais perto possível, por causa da latência do painel.
- Provedores comuns: Hetzner, Contabo, Hostinger, DigitalOcean, Vultr, Magalu Cloud. Pra este projeto, qualquer um serve; compare preço e se tem datacenter no Brasil.

## 1. Domínio e DNS

Com um domínio comprado (Registro.br, Cloudflare, Hostinger...), criar **dois registros DNS tipo A** apontando pro IP público da VPS:

| Nome | Tipo | Valor |
|---|---|---|
| `painel` | A | IP da VPS |
| `api` | A | IP da VPS |

Se usar Cloudflare, deixar o proxy (nuvem laranja) **desligado** no começo: o Caddy precisa falar direto com o Let's Encrypt pra emitir o certificado.

Conferir antes de seguir: `ping painel.seudominio.com.br` precisa responder com o IP da VPS.

## 2. Preparar o servidor

Conectado por SSH como root, na primeira vez:

```bash
# Atualizar e criar um usuário próprio (não trabalhar como root)
apt update && apt upgrade -y
adduser mare && usermod -aG sudo mare
apt install -y git
```

Sair e entrar de novo como `mare` (`ssh mare@IP_DA_VPS`). Recomendado: configurar login por chave SSH e desativar login por senha.

Docker, firewall (ufw: SSH + 80 + 443) e o resto o `scripts/install.sh` faz sozinho no passo seguinte.

> Por que as portas internas estão presas em `127.0.0.1` no `docker-compose.prod.yml`: o Docker ignora o `ufw` quando publica uma porta. Não adianta "fechar no firewall"; tem que ser no compose. (O compose de dev também prende tudo em `127.0.0.1` — mesmo assim, produção é sempre o `docker-compose.prod.yml`.)

## 3. Instalar (script)

```bash
git clone <URL_DO_REPO> mare && cd mare
DOMINIO_PAINEL=painel.seudominio.com.br \
DOMINIO_API=api.seudominio.com.br \
ACME_EMAIL=voce@exemplo.com.br \
ADMIN_EMAIL=admin@seudominio.com.br \
INSTALAR_CRON_BACKUP=1 \
./scripts/install.sh
```

O script instala o Docker se faltar, configura o ufw, gera o `.env` com **segredos aleatórios** (senhas do Postgres/Redis/Evolution/n8n, `JWT_SECRET`, `N8N_ENCRYPTION_KEY` e a senha do admin inicial), roda migrations + seed, sobe a stack e espera os healthchecks. A **senha do admin é exibida uma única vez** no final — anote no gerenciador de senhas, entre no painel e **troque no primeiro acesso**. Não existe senha padrão no código: o seed lê `ADMIN_EMAIL`/`ADMIN_PASSWORD` do `.env`.

Rodar o script de novo é seguro: com `.env` existente ele não sobrescreve segredo nenhum (só completa variável nova que faltar) e não roda o seed outra vez sem `RODAR_SEED=1`.

### Variáveis novas que você precisa conhecer

| Variável | Pra que serve |
|---|---|
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Admin inicial criado pelo seed. A senha gerada aparece uma vez no install; troque no painel no primeiro login. |
| `N8N_ENCRYPTION_KEY` | Criptografa as credenciais dos workflows do n8n. **Nunca troque** numa instalação existente e guarde o `.env` fora da VPS: sem a mesma chave, restaurar o banco do n8n deixa as credenciais ilegíveis. Numa instalação antiga que rodou sem ela, o `update.sh`/`install.sh` recupera a chave atual do volume `n8n_data` pro `.env` em vez de gerar outra. |
| `REDIS_PASSWORD` | Senha do Redis (obrigatória em produção). A Evolution recebe automática pelo compose; a **credencial Redis dentro do n8n** (host `redis`, porta 6379, banco 0) precisa ser configurada com esta senha. |
| CORS / Socket.IO | Derivam de `DOMINIO_PAINEL` no compose (`https://$DOMINIO_PAINEL`) — não há variável separada. |

O `.env` nunca vai pro git. **Guarde uma cópia dele num lugar seguro** (gerenciador de senhas): sem ele, os backups não servem pra muita coisa. O compose tem trava (`${VAR:?...}`) nos segredos e domínios: `.env` incompleto falha na hora, em vez de subir com segredo vazio.

### Instalação manual (alternativa)

```bash
cp .env.prod.example .env
nano .env      # preencher tudo; gerar cada segredo com: openssl rand -hex 32
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm migrate
docker compose -f docker-compose.prod.yml run --rm migrate npm run seed
docker compose -f docker-compose.prod.yml ps        # tudo "running"/"healthy"
```

O primeiro build demora alguns minutos. O Caddy emite os certificados sozinho em até ~1 minuto depois de subir; se falhar, ver `docker compose -f docker-compose.prod.yml logs caddy` (quase sempre é DNS ainda não propagado ou porta 80 fechada).

## 4. Conectar o WhatsApp e configurar o n8n

Abrir o túnel SSH (passo 5) e seguir as seções **5** e **6** do [`SETUP-NOVA-MAQUINA.md`](./SETUP-NOVA-MAQUINA.md), com estas diferenças:

- Evolution Manager e n8n são acessados em `http://localhost:8089` e `http://localhost:5678` **pelo túnel**, no seu computador.
- A URL do webhook da instância continua `http://n8n:5678/webhook/whatsapp` (é tráfego interno da VPS).
- **Não precisa trocar `host.docker.internal:3000` nos nós do n8n**: no compose de produção, esse nome aponta pro container do backend.
- Credencial Redis: host `redis`, porta `6379`, banco `0`, **senha = `REDIS_PASSWORD` do `.env`**.
- O QR Code também pode ser escaneado pela tela **WhatsApp** do painel (admin), sem túnel.

Por fim, o teste ponta a ponta da seção 7 do mesmo arquivo.

## 5. Túnel SSH (acesso de administrador)

n8n, Evolution Manager e Postgres **não ficam expostos na internet**. Pra acessar do seu computador:

```bash
ssh -N -L 5678:localhost:5678 -L 8089:localhost:8089 -L 5433:localhost:5433 mare@IP_DA_VPS
```

Enquanto esse comando estiver rodando: n8n em `http://localhost:5678`, Evolution Manager em `http://localhost:8089`, Postgres em `localhost:5433` (DBeaver/pgAdmin local). Se alguma dessas portas já estiver ocupada na sua máquina (ex: o dev do Maré rodando), troque o número da esquerda: `-L 15678:localhost:5678`.

## 6. Backup automático

1. Criar um bucket num storage externo (Backblaze B2 é barato; S3, Google Drive etc. também servem) e configurar o `rclone config` na VPS.
2. Preencher `BACKUP_REMOTO` no `.env` (ex: `b2:mare-backups/cliente-x`).
3. Testar na mão: `./scripts/backup.sh`
4. Agendar todo dia às 3h — ou já no install com `INSTALAR_CRON_BACKUP=1`, ou na mão (`crontab -e`):
   ```
   0 3 * * * /home/mare/mare/scripts/backup.sh >> /home/mare/backup.log 2>&1
   ```

O backup leva os 3 bancos (`atendimento_db`, `evolution_db`, `n8n_db`), a pasta `backend/uploads` (mídias), o volume `evolution_instances` (sessão do WhatsApp) e o volume `n8n_data` (config/dados do n8n), com manifesto `SHA256SUMS` pra conferir integridade. O `.env` **não** vai dentro do backup de propósito — ele fica guardado separadamente, fora da VPS; é a `N8N_ENCRYPTION_KEY` dele que torna as credenciais do n8n legíveis na restauração. Guarda `BACKUP_DIAS_RETENCAO` dias na VPS; o remoto você controla pela regra de retenção do próprio bucket.

### Restaurar (VPS nova ou desastre)

Com o repo clonado, o **mesmo `.env`** (mesma `N8N_ENCRYPTION_KEY`!) e a pasta do backup copiada pra `backups/<data>`:

```bash
C="docker compose -f docker-compose.prod.yml"
B=backups/<data>

(cd "$B" && sha256sum -c SHA256SUMS)          # confere integridade
$C up -d postgres
for banco in atendimento_db evolution_db n8n_db; do
  $C exec -T postgres pg_restore -U postgres -d "$banco" --clean --if-exists < "$B/$banco.dump"
done
tar -xzf "$B/uploads.tar.gz" -C backend
for volume in evolution_instances n8n_data; do
  docker volume create "mare_$volume"
  docker run --rm -v "mare_$volume:/dados" -v "$PWD/$B":/b alpine tar -xzf "/b/$volume.tar.gz" -C /dados
done
$C up -d --build
```

**Teste uma restauração pelo menos uma vez** (numa VPS descartável): backup que nunca foi restaurado não é garantia.

## 7. Atualizar a versão no ar

```bash
cd ~/mare
./scripts/update.sh
```

O script registra o commit atual, faz **backup prévio obrigatório**, completa variáveis novas no `.env` (recuperando a `N8N_ENCRYPTION_KEY` do volume, se faltar), dá `git pull --ff-only`, builda, roda as migrations **antes** de subir o backend novo e espera os healthchecks. Se algo falhar depois do pull, ele volta pro commit anterior e sobe a versão antiga de novo — com o aviso de que migration já aplicada não é desfeita pelo rollback de código (nesse caso, restaurar o backup prévio).

Se o workflow do n8n mudou na versão nova, o script avisa: reimportar pelo túnel e reconfigurar as credenciais, que não vêm no JSON.

## 8. Monitoramento

Todos os serviços têm healthcheck no compose (`docker compose -f docker-compose.prod.yml ps` mostra `healthy`/`unhealthy`), mas healthcheck sozinho **não reinicia** container travado nem avisa ninguém. Configure um monitoramento **externo** (ex.: UptimeRobot ou similar, gratuito) apontando pra `https://painel...` e `https://api...`, com alerta por e-mail/WhatsApp, e confira periodicamente: instância da Evolution conectada, backup remoto chegando e disco da VPS (`df -h`).

## Checklist antes de entregar pro cliente

- [ ] `https://painel...` e `https://api...` abrem com cadeado válido
- [ ] Senha do admin trocada no primeiro login (a gerada pelo install não vale mais)
- [ ] Nenhuma porta além de 22/80/443 acessível de fora (testar de outra rede: `nc -zv IP_DA_VPS 5678` deve falhar)
- [ ] Mensagem de teste passa pelo menu e aparece no painel; resposta chega no WhatsApp (texto, imagem e áudio)
- [ ] Monitoramento externo configurado e alerta testado
- [ ] `scripts/backup.sh` rodou e o arquivo apareceu no storage remoto
- [ ] `.env` guardado fora da VPS (com a `N8N_ENCRYPTION_KEY`)

## 9. Atualizar o n8n (versão pinada)

A imagem do n8n é **fixa** nos composes (`docker.n8n.io/n8nio/n8n:${N8N_VERSION:-3.6.6}`) — nunca volte pra `:latest`: cada pull viraria um upgrade não testado, e a migração de banco do n8n é **só pra frente** (voltar a tag não desfaz; rollback de verdade é restaurar o backup).

- **3.6.6** é a estável de 17/12/2026 e já inclui as correções dos advisories de segurança de 10/12/2026 (corrigidos em 3.5.6/3.6.1; na linha 2.x, em 2.50.9). Instalação nova já nasce nela.
- **Instalação existente: confira a versão atual ANTES de qualquer pull** — `docker compose -f docker-compose.prod.yml exec n8n n8n --version`. Se estiver na **2.x**, defina `N8N_VERSION=2.50.15` no `.env` antes de atualizar (última 2.x com as correções) e planeje a ida pra 3.x depois: um major por vez, rodando **Settings > Migration Report** ainda na 2.x, ensaiando num clone restaurado do backup e conferindo se os workflows importam/ativam sem erro (a 3.0 removeu nós antigos — Function, Cron, Interval, entre outros — e workflow com nó removido não ativa). Se estiver na **1.x**, o caminho é 1.123.x → 2.50.15 → 3.x, nunca direto.
- Pra atualizar de propósito: backup completo primeiro (`scripts/backup.sh`, incluindo volume `n8n_data` e a `N8N_ENCRYPTION_KEY` do `.env` guardado fora da VPS), trocar `N8N_VERSION` no `.env`, `docker compose -f docker-compose.prod.yml pull n8n && docker compose -f docker-compose.prod.yml up -d n8n`, e testar o fluxo ponta a ponta (menu, roteamento, mídia) antes de considerar pronto.
- `N8N_BASIC_AUTH_*` não protege mais nada: foi removido no n8n 1.0 e as variáveis são ignoradas silenciosamente. A proteção real do editor é a conta owner criada na UI no primeiro acesso (ative 2FA) + o editor só acessível por túnel SSH.
