# Teste grátis de 48 horas

## A regra

- Loja nova ganha 48 horas, contadas pelo relógio do servidor, a partir do fim do cadastro.
- Acabou sem plano escolhido: a loja pausa. Nada é apagado e nada é cobrado.
- Pausada, ela não recebe pedido novo nem cria produto. Continua entrando no painel,
  concluindo os pedidos em andamento, vendo o histórico e contratando.
- Escolheu o CENTS ou pagou o Premium: volta na hora.
- Quem já tinha 30 dias continua com os 30 dias e com a regra de antes.

É como a mesa reservada com horário: passou da hora, a reserva cai sozinha, mesmo
que o garçom demore a tirar a plaquinha. Quem decide é a data gravada, não o robô.

## Onde fica cada coisa

| O quê | Onde |
| --- | --- |
| Duração padrão, mensagens ligadas/desligadas | Painel → Períodos de teste → Alterar regra |
| Regra de bloqueio | função `store_trial_blocked` no banco |
| Concessão, encerramento, contratação do CENTS | `start_free_trial`, `expire_trial`, `contract_cents_plan` |
| Textos do contador | `src/lib/billing/trialClock.ts` |
| Textos das mensagens | `src/lib/billing/trialMessages.ts` |
| Despertador de 15 em 15 minutos | `wrangler.jsonc` e `src/lib/billing/trialCron.server.ts` |

O despertador só arruma a casa (status e cardápio público). Se ele falhar, o bloqueio
continua valendo.

## Publicar

1. Confirmar que o projeto do Supabase está ativo (não pausado).
2. Aplicar a migração: pelo robô "Migrações do banco" ou colando
   `docs/APLICAR-NO-SUPABASE-teste-48-horas.sql`.
3. Publicar o painel (automático ao entrar na `main`).

Se o painel subir antes da migração, ele funciona com o banco antigo, mas **a loja não
pausa** ao fim das 48 horas: ela segue no grátis, sem cobrança, até a migração chegar. Ao
ser aplicada, a migração adota essas lojas e a regra passa a valer.

## Mensagens automáticas (desligadas de fábrica)

O painel monta a fila; quem envia é o n8n.

1. Criar o segredo `TRIAL_MESSAGES_SECRET` no servidor (Cloudflare) e no n8n.
2. No n8n, a cada 5 minutos, chamar `POST https://flydelivery.app/api/trial/messages`
   com o cabeçalho `Authorization: Bearer <segredo>` e o corpo
   `{ "limit": 20, "results": [{ "id": "…", "status": "sent" }] }`.
3. Enviar cada item de `messages` (`phone`, `text`) e devolver o resultado em `results`
   na chamada seguinte.
4. Só então ligar em Períodos de teste → Alterar regra.

O banco cuida de não repetir, respeitar horário, cancelar após a contratação e registrar.

## Provas

- `bunx vitest run` — relógio simulado, painel e cobrança.
- `scripts/testes-teste-gratis/validar.sql` — regras do banco, em banco de testes.

## Voltar atrás

1. Cloudflare → Workers → o painel → Deployments → versão anterior → Rollback.
2. Se for preciso liberar as lojas pausadas, rodar
   `docs/REVERTER-NO-SUPABASE-teste-48-horas.sql` e ler a lista que ele mostra no final.
