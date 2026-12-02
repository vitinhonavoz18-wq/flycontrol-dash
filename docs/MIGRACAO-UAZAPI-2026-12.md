# Troca de servidor da UAZAPI — dezembro de 2026

Nenhum token aparece neste arquivo. Os valores vivem só nos cofres
(segredos do Cloudflare, tabela `whatsapp_instance_secrets`, credenciais do n8n).

## Os servidores

| Servidor | Situação em 02/12/2026 | Quem usava |
|---|---|---|
| `conectflyapp.uazapi.com` | **NOVO**, no ar, 100 vagas | painel FlyDelivery (após a troca) |
| `flycontrol.uazapi.com` | antigo, no ar | painel FlyDelivery (antes), CRM Farmácia Preço Bom, CRM TG Baterias |
| `empresarialconectfly.uazapi.com` | antigo, **fora do ar (503)** | fluxo "receber mensagens fly control" (MAYA de vendas), rascunho MAYA 2.0 |

## Onde o painel guarda cada coisa

- Endereço do servidor e chave de administrador: segredos do Worker
  `flycontrol-dash` no Cloudflare (`UAZAPI_BASE_URL`, `UAZAPI_ADMIN_TOKEN`).
  Nunca no navegador, no banco ou no n8n.
- Token de cada loja: `whatsapp_instance_secrets` (RLS sem política — só o
  servidor lê).
- Os fluxos do n8n das lojas **não** têm o endereço da UAZAPI escrito: pedem
  ao painel (`/api/crm/outbox`, `/reply`, `/order-notifications`,
  `/whatsapp-device`). Trocar o segredo no Cloudflare troca para todos.

## Lojas do FlyDelivery com WhatsApp (estado no servidor antigo)

| Loja | Situação no antigo |
|---|---|
| Açaí Deus Proverá | desconectada desde 22/10 |
| Açaí e Love | desconectada desde 14/11 |
| Shallom Tapiocaria | desconectada desde 29/10 |
| Cozinha Gourmet da Dri | desconectada desde 08/11 |
| Admin FlyControl (Boteco VT) | token já recusado (aparelho apagado) |
| Rocket Pizzaria | sem fluxo no n8n; aparelho existia no cofre |

Nenhuma estava conectada: a troca não derruba atendimento em andamento.

## Como a troca funciona

1. O painel confere se o token guardado é reconhecido pelo servidor atual.
2. Se o servidor responder **401** (token de outro servidor), o painel procura
   na conta um aparelho com `adminField01` = id da loja; se não achar, cria —
   respeitando o limite de `UAZAPI_MAX_INSTANCES`.
3. Guarda o token novo no cofre, aponta o aviso de mensagem para o fluxo da
   loja (`crm_n8n_links.inbound_webhook_url`) e deixa o QR Code pronto.
4. Lentidão ou queda (5xx, tempo esgotado) **nunca** disparam aparelho novo.

Em lote: `POST /api/whatsapp/servidor` com cabeçalho `admintoken`
(`{"aplicar": false}` = ensaio; `{"aplicar": true}` = executa). Saúde:
`GET /api/whatsapp/servidor` com `x-whatsapp-monitor-secret`.

## Como voltar atrás

1. No Cloudflare, Worker `flycontrol-dash` → Settings → Variables and
   Secrets: recolocar `UAZAPI_BASE_URL`/`UAZAPI_ADMIN_TOKEN` antigos.
2. Os aparelhos antigos continuam no servidor antigo (nada foi apagado lá).
   As lojas reconectam pela tela; o painel procura o aparelho pela
   identificação da loja e não cria duplicata.

## Resultado da execução (02/12/2026)

- Segredos do Worker trocados: `UAZAPI_BASE_URL`, `UAZAPI_ADMIN_TOKEN`,
  `UAZAPI_MAX_INSTANCES` (100) e `WHATSAPP_MONITOR_SECRET` (novo).
- Migração em lote: 6 lojas com aparelho novo no servidor novo, aviso de
  mensagem apontado para o fluxo de cada uma. Rodada 3 vezes: nenhuma
  duplicata. Todas aguardando a leitura do QR Code pelo lojista.
- Aparelho `conectfly-vendas-maya` criado para o WhatsApp de vendas (o
  servidor antigo dele está fora do ar), com aviso apontado para o fluxo
  "receber mensagens fly control". **Falta** trocar endereço e token nos 3
  blocos HTTP desse fluxo e ler o QR Code.
- Monitor no n8n: "WhatsApp — Monitor do servidor UAZAPI" (a cada 15 min,
  e-mail no máximo 1x/hora).
- Farmácia Preço Bom e TG Baterias: mantidos no servidor antigo por decisão
  do dono (exigem reler QR no celular do cliente).
