# Roteiro da VPS

Plano combinado em 2026-12-27 para colocar o Maré numa VPS com mais de uma empresa. A compra está prevista para janeiro de 2027. Este arquivo diz o que fazer e em que ordem; os comandos ficam nos roteiros técnicos:

| Situação | Roteiro |
|---|---|
| Uma empresa só | [`DEPLOY-VPS.md`](./DEPLOY-VPS.md) |
| Várias empresas na mesma VPS | `DEPLOY-VARIAS-EMPRESAS.md`, na branch `feat/varias-empresas-vps` (ainda **não** mesclada na `main`) |

Não misture os dois na mesma VPS: ambos usam as portas 80 e 443.

## Decisões tomadas

- **VPS:** Hostinger KVM, 4 a 8 GB de RAM, em São Paulo. Pela estimativa do roteiro, 8 GB comportam 2 a 3 empresas.
- **Isolamento:** cada empresa tem cópia própria de backend, painel, n8n, Evolution API, Postgres e Redis, com senhas próprias. Só o Caddy, que recebe a internet, é compartilhado.
- **Código único:** muda apenas o `.env` e o domínio de cada empresa.
- **Acesso:** a instalação é feita do notebook, por SSH. O Claude não é instalado na VPS.

## O que é com você

1. Comprar a VPS (Ubuntu 24.04) e o domínio.
2. Informar o IP e cadastrar a chave SSH.
3. Criar no domínio um registro DNS **A** com nome `*` apontando para o IP.
4. Ler o QR Code do WhatsApp de cada empresa.
5. Criar a conta de dono do n8n e digitar todas as senhas.

## Ordem de trabalho

1. Atualizar a branch `feat/varias-empresas-vps` com a `main` e testar antes de instalar.
2. DNS.
3. Preparar a VPS: `scripts/empresas.sh preparar`.
4. Instalar a primeira empresa: `scripts/empresas.sh nova <nome> <domínio> <e-mail do admin>`.
5. Guardar **fora da VPS** o `.env` da empresa. Sem a `N8N_ENCRYPTION_KEY` dele, o backup não recupera as credenciais do n8n.
6. Conectar o WhatsApp e importar o fluxo do n8n.
7. Fazer o teste de isolamento antes de entregar.
8. Configurar um destino externo de backup, diferente para cada empresa.

Para um cliente novo, repita os passos 4 a 8.

## Riscos

- Se a VPS cair, todas as empresas param.
- Quem administra a VPS alcança os dados de todas: SSH só por chave.
- Nunca deixe duas instalações ligadas ao mesmo WhatsApp.
