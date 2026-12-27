# Várias empresas na mesma VPS

Cada empresa roda numa cópia isolada do Maré: WhatsApp, n8n, backend, painel, bancos, Redis e senhas próprios. A única peça compartilhada é o Caddy, que recebe a internet e encaminha cada domínio para a empresa certa.

Para uma VPS com um cliente só, o roteiro continua sendo o [`DEPLOY-VPS.md`](./DEPLOY-VPS.md). Não misture os dois modelos na mesma VPS: ambos usam as portas 80 e 443.

```
Internet ──443──► Caddy central (mare-borda)
                    ├── clinica.seudominio.com.br ────► empresa "clinica"    (mare-clinica)
                    └── escritorio.seudominio.com.br ─► empresa "escritorio" (mare-escritorio)
                          /            painel
                          /api         backend
                          /socket.io   tempo real
```

- **Um endereço por empresa.** O painel chama a API no próprio endereço (`/api`), então não existe mais um domínio `api.` por cliente.
- **Um painel para todas.** O código e a imagem são os mesmos; compila uma vez por versão.
- **Sem rede em comum.** Os containers de uma empresa não alcançam os da outra.

## Tamanho da VPS

Cada empresa usa cerca de 1,2 GB de RAM parada, e os limites do `docker-compose.empresa.yml` somam 2,4 GB por empresa.

| RAM da VPS | Empresas |
|---|---|
| 8 GB | 2 a 3 |
| 16 GB | 5 a 6 |

É estimativa: acompanhe com `docker stats` quando houver atendimento de verdade.

## 1. DNS (uma vez)

No seu domínio, crie um registro **A** com nome `*` apontando para o IP da VPS. Ele cobre todas as empresas, atuais e futuras. Se preferir, crie um registro por empresa.

## 2. Preparar a VPS (uma vez)

Ubuntu 24.04, com um usuário próprio (seção 2 do `DEPLOY-VPS.md`):

```bash
git clone <URL_DO_REPO> mare && cd mare
bash scripts/empresas.sh preparar
```

Instala o Docker, libera só SSH, 80 e 443 no firewall e agenda o backup diário de todas às 3h. Saia do SSH e entre de novo.

## 3. Instalar uma empresa

```bash
ACME_EMAIL=voce@exemplo.com.br \
bash scripts/empresas.sh nova clinica clinica.seudominio.com.br admin@clinica.com.br
```

O `ACME_EMAIL` (avisos do certificado HTTPS) só é pedido na primeira empresa. No fim aparece a senha do administrador: anote e troque no primeiro acesso. Se algo falhar no meio, rode o mesmo comando de novo; os segredos são mantidos.

**Copie `empresas/clinica/.env` para fora da VPS.** Sem a `N8N_ENCRYPTION_KEY` dele, o backup não recupera as credenciais do n8n.

## 4. WhatsApp e n8n de cada empresa

```bash
bash scripts/empresas.sh tunel clinica
```

O comando mostra o túnel SSH dessa empresa. Rode no seu computador e siga a seção 4 do `DEPLOY-VPS.md`: criar a instância `atendimento-empresa`, configurar o webhook, importar o fluxo e preencher as credenciais com os valores de `empresas/clinica/.env`.

- O fluxo do n8n é **o mesmo para todas**. Com setores ou só mensagem personalizada se escolhe no painel, em **Departamentos**.
- Abra o túnel de **uma empresa por vez**. As portas no seu computador são sempre as mesmas, então confira de quem é o túnel antes de mexer.

## 5. Antes de entregar: teste de isolamento

- [ ] Mensagem para a empresa A não aparece no painel da B
- [ ] Login da A é recusado no painel da B
- [ ] O mesmo celular fala com A e B ao mesmo tempo, e cada conversa fica no seu painel
- [ ] De outra rede, `nc -zv IP_DA_VPS 20012` falha

Vale também o checklist do `DEPLOY-VPS.md`.

## 6. Dia a dia

```bash
bash scripts/empresas.sh lista                              # domínio, versão e saúde
bash scripts/empresas.sh compose clinica logs -f backend    # logs
bash scripts/empresas.sh compose clinica stop               # parar uma empresa
bash scripts/empresas.sh backup clinica                     # backup de uma
bash scripts/empresas.sh atualizar                          # versão nova em todas
```

**Atualizar** faz o backup de todas, compila uma vez e troca uma empresa por vez. Se uma falhar, ela volta para a versão anterior e as seguintes nem são tocadas. Migrations já aplicadas não são desfeitas.

**Backup:** fica em `empresas/<nome>/backups/`. Preencha `BACKUP_REMOTO` no `.env` de cada empresa, com um destino **diferente** para cada uma (ex.: `b2:mare-backups/clinica`). Só na VPS, não protege contra perda do disco.

## 7. Restaurar uma empresa

Numa VPS nova, com o repositório clonado, o `.env` guardado em `empresas/clinica/.env` e o backup em `empresas/clinica/backups/<data>`:

```bash
N=clinica; B=empresas/$N/backups/<data>
C="bash scripts/empresas.sh compose $N"

(cd "$B" && sha256sum -c SHA256SUMS)
$C up -d --wait postgres
for banco in atendimento_db evolution_db n8n_db; do
  $C exec -T postgres pg_restore -U postgres -d "$banco" --clean --if-exists < "$B/$banco.dump"
done
tar -xzf "$B/uploads.tar.gz" -C "empresas/$N"
$C create evolution-api n8n
for volume in evolution_instances n8n_data; do
  docker run --rm -v "mare-${N}_$volume:/dados" -v "$PWD/$B":/b alpine tar -xzf "/b/$volume.tar.gz" -C /dados
done
ACME_EMAIL=voce@exemplo.com.br bash scripts/empresas.sh nova $N    # sobe o resto e publica o domínio
```

É também o caminho para mover um cliente que cresceu para uma VPS própria: restaure lá, mude o DNS e pare a cópia antiga. Nunca deixe as duas ligadas ao mesmo WhatsApp.

## Riscos deste modelo

- **Se a VPS cair, todas as empresas param.** Monitoramento e backup externos são obrigatórios.
- **Quem administra a VPS alcança os dados de todas.** O acesso SSH deve ser só seu, por chave.
