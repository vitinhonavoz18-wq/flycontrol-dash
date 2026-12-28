import { MENSAGEM_LOJA_INDISPONIVEL, lojaPausadaPorTeste } from "@/lib/billing/trialAccess.server";
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { normalizePhone } from "@/lib/marketing/phone";
import {
  chaveDoPedidoExterno,
  ehRecusaPorPedidoRepetido,
  respostaDePedidoRepetido,
} from "@/lib/orders/pedidoRepetido";

// Função auxiliar para gerar headers CORS robustos
const getCorsHeaders = (request?: Request) => {
  const origin = request?.headers.get("origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-api-key, accept, x-idempotency-key",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Access-Control-Allow-Credentials": "true",
    "Content-Type": "application/json",
  };
};

export const Route = createFileRoute("/api/orders")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => {
        return new Response(null, {
          status: 204,
          headers: getCorsHeaders(request),
        });
      },
      POST: async ({ request }) => {
        const cors = getCorsHeaders(request);

        const getOrCreateTableSession = async (
          restaurantId: string,
          tableId: string | null,
          tableNumber: string,
          tableName?: string,
        ) => {
          console.log(
            `🔍 [API/Orders] TABLE_ORDER_SESSION_LOOKUP para Mesa ${tableNumber} (Restaurant: ${restaurantId})`,
          );
          const { data: session, error: sError } = await supabaseAdmin
            .from("table_sessions")
            .select(
              "id, total_amount, subtotal_amount, customer_name, service_fee_enabled, service_fee_percent",
            )
            .eq("restaurant_id", restaurantId)
            .eq("table_number", tableNumber)
            .eq("status", "open")
            .maybeSingle();

          if (sError) {
            console.error("❌ [API/Orders] Erro ao buscar sessão:", sError.message);
            throw sError;
          }

          if (session) {
            console.log(`✅ [API/Orders] TABLE_ORDER_LINKED_TO_SESSION: ${session.id}`);
            return session;
          }

          console.log(`🆕 [API/Orders] TABLE_SESSION_CREATED para Mesa ${tableNumber}`);
          const { data: pzCfg } = await supabaseAdmin
            .from("pizzerias")
            .select("service_fee_percent")
            .eq("id", restaurantId)
            .maybeSingle();
          const defaultPct = Number((pzCfg as any)?.service_fee_percent ?? 10);
          const { data: newSession, error: iError } = await supabaseAdmin
            .from("table_sessions")
            .insert({
              restaurant_id: restaurantId,
              table_id: tableId,
              table_number: tableNumber,
              table_name: tableName || `Mesa ${tableNumber}`,
              status: "open",
              subtotal_amount: 0,
              service_fee_enabled: false,
              service_fee_percent: defaultPct,
              service_fee_amount: 0,
              total_amount: 0,
              opened_at: new Date().toISOString(),
            })
            .select(
              "id, total_amount, subtotal_amount, customer_name, service_fee_enabled, service_fee_percent",
            )
            .single();

          if (iError) {
            console.error("❌ [API/Orders] Erro ao criar sessão:", iError.message);
            throw iError;
          }

          return newSession;
        };
        let body: any;
        try {
          console.log("ORDER_RECEIVE_STARTED");
          const origin = request.headers.get("origin") || "N/A";

          console.log("📥 [API/Orders] Requisição POST recebida");
          console.log(`🌐 Origem: ${origin}`);

          try {
            const bodyText = await request.clone().text();
            body = JSON.parse(bodyText);

            // O QUE NÃO VAI PARA O REGISTRO
            //
            // Antes, o pedido inteiro era copiado para o registro de eventos:
            // nome, telefone e endereço do cliente e, quando o site mandava a
            // chave dentro do corpo, a própria chave de integração.
            //
            // Registro é caderno que fica: quem tem acesso a ele passa a ter
            // acesso à agenda de clientes de todas as lojas. É anotar o
            // telefone do cliente no quadro da cozinha, onde todo mundo passa.
            //
            // Aqui fica só o que serve para achar o problema depois: quantos
            // itens, quanto deu, de que tipo é o pedido.
            console.log(
              "ORDER_RECEBIDO:",
              JSON.stringify({
                itens: Array.isArray(body?.items) ? body.items.length : 0,
                total: body?.total ?? null,
                tipo: body?.order_type ?? body?.service_mode ?? null,
                mesa: body?.table_number ? "sim" : "não",
                origem: body?.source ?? null,
              }),
            );
          } catch (err) {
            console.error("❌ [API/Orders] JSON inválido");
            console.log("ORDER_RESPONSE_SENT: error (invalid_json)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "invalid_json",
                message: "JSON inválido",
              }),
              { status: 400, headers: cors },
            );
          }

          const apiKey = (
            request.headers.get("x-api-key") ||
            body?.api_key ||
            (request.headers.get("authorization")?.startsWith("Bearer ")
              ? request.headers.get("authorization")?.substring(7)
              : "") ||
            ""
          ).trim();

          console.log(`🔑 API Key identificada: ${apiKey ? "Sim (presente)" : "Não (ausente)"}`);

          if (!apiKey) {
            console.error("❌ [API/Orders] Erro: API Key ausente");
            console.log("ORDER_RESPONSE_SENT: error (api_key_missing)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "api_key_missing",
                message: "API Key ausente",
              }),
              { status: 401, headers: cors },
            );
          }

          // 1. Identificar Pizzaria
          console.log(`🔍 [API/Orders] Buscando pizzaria pela API Key...`);
          const { data: pz, error: pErr } = await supabaseAdmin
            .from("pizzerias")
            .select(
              "id, name, slug, status, is_active, is_open, subscription_status, fiqon_enabled, fiqon_webhook_url, site_settings",
            )
            .eq("api_key", apiKey)
            .neq("status", "deleted")
            .neq("status", "inactive")
            .maybeSingle();

          if (pErr) {
            console.error("❌ [API/Orders] Erro no banco:", pErr.message);
            console.log("ORDER_RESPONSE_SENT: error (db_error)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "db_error",
                message: "Erro de banco de dados interno",
              }),
              { status: 500, headers: cors },
            );
          }

          if (!pz) {
            console.error("❌ [API/Orders] Pizzaria não encontrada para esta API Key");
            console.log("ORDER_RESTAURANT_FOUND: false");
            console.log("ORDER_RESPONSE_SENT: error (restaurant_not_found)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "restaurant_not_found",
                message: "Pizzaria não encontrada ou API Key inválida",
              }),
              { status: 404, headers: cors },
            );
          }

          console.log("ORDER_RESTAURANT_FOUND: true");
          console.log(
            `✅ [API/Orders] Loja identificada: ${pz.name} (ID: ${pz.id}) | Aberta: ${pz.is_open}`,
          );

          // TETO DE PEDIDOS POR MINUTO
          //
          // Este endereço aceita pedidos de fora usando só a chave da loja. Se
          // a chave vazar — e as chaves antigas vazaram —, quem estiver com ela
          // pode despejar pedidos falsos sem parar. O prejuízo não é só a
          // bagunça na tela: cada pedido entra na conta do CENTS, ou seja, o
          // lojista é COBRADO por pedido que ninguém fez.
          //
          // É a campainha do delivery tocando sozinha a noite inteira, e a
          // cozinha pagando o gás de cada pedido fantasma.
          //
          // O teto é folgado de propósito: a loja mais movimentada da
          // plataforma fez 125 pedidos no total. Sessenta por MINUTO é volume
          // que nenhuma cozinha entrega — só um script alcança.
          const UM_MINUTO_ATRAS = new Date(Date.now() - 60_000).toISOString();
          const { count: pedidosNoUltimoMinuto } = await supabaseAdmin
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", pz.id)
            .gte("created_at", UM_MINUTO_ATRAS);

          if ((pedidosNoUltimoMinuto ?? 0) >= 60) {
            console.error(`❌ [API/Orders] Loja ${pz.id} passou do teto de pedidos por minuto.`);
            console.log("ORDER_RESPONSE_SENT: error (rate_limited)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "rate_limited",
                message: "Muitos pedidos em pouco tempo. Tente novamente em instantes.",
              }),
              { status: 429, headers: cors },
            );
          }

          // Loja pausada: assinatura suspensa ou teste grátis encerrado. A
          // segunda pergunta vai à DATA gravada, não ao status: vale mesmo que
          // o despertador ainda não tenha rodado.
          if (
            pz.subscription_status === "suspended" ||
            pz.is_active === false ||
            (await lojaPausadaPorTeste(pz.id))
          ) {
            console.error(`❌ [API/Orders] Loja ${pz.name} está SUSPENSA. Bloqueando pedido.`);
            console.log("ORDER_RESPONSE_SENT: error (store_suspended)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "store_suspended",
                // Quem lê isto é o consumidor final: nada de falar em assinatura.
                message: MENSAGEM_LOJA_INDISPONIVEL,
              }),
              { status: 403, headers: cors },
            );
          }

          // Verificação de loja aberta
          if (pz.is_open === false) {
            console.error(`❌ [API/Orders] Loja ${pz.name} está FECHADA. Bloqueando pedido.`);
            console.log("ORDER_RESPONSE_SENT: error (store_closed)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "store_closed",
                message: "Loja fechada no momento. Os pedidos estão temporariamente indisponíveis.",
              }),
              { status: 403, headers: cors },
            );
          }

          // 2. Tratar TESTE REAL (Item 5 e 6 do pedido do usuário)
          if (body.test === true || body.payload?.test === true) {
            console.log("🧪 [API/Orders] RECEBIDO PAYLOAD DE TESTE");

            // Registrar log de teste
            await logExternalOrder(apiKey, body, 200, "Teste de conexão bem-sucedido");

            return new Response(
              JSON.stringify({
                success: true,
                message: "FlyDelivery recebeu teste",
                received_at: new Date().toISOString(),
                pizzeria: pz.name,
              }),
              { status: 200, headers: cors },
            );
          }

          // 3. Processamento de Pedido Real
          const orderData = body.order || body || {};
          const customer = body.customer || body || {};
          const items = orderData.items || body.items || [];

          // ── O MESMO PEDIDO NÃO ENTRA DUAS VEZES ────────────────────────────
          //
          // O site reenvia o pedido quando não recebe a resposta. Se o pedido
          // já tinha sido gravado e só a resposta se perdeu, o reenvio criava
          // um segundo pedido igual: duas comandas na cozinha e dois pedidos
          // na conta de quem paga por pedido.
          //
          // Cada pedido sai do site com um número de série único. Se a loja
          // já tem um pedido com esse número, a resposta é "já recebi" — com
          // os mesmos campos de um pedido novo, para o site parar de insistir.
          //
          // Fica AQUI, antes de tudo: mais abaixo o código abre comanda de
          // mesa e mexe em totais, e nada disso pode acontecer duas vezes.
          //
          // A explicação completa está em `lib/orders/pedidoRepetido.ts`.
          const chaveExterna = chaveDoPedidoExterno({
            idDoPedido: orderData.id,
            orderIdDoCorpo: body.order_id,
            idDoCorpo: body.id,
            cabecalho: request.headers.get("x-idempotency-key"),
          });

          const buscarPedidoJaGravado = async () => {
            if (!chaveExterna) return null;
            const { data, error } = await (supabaseAdmin.from("orders") as any)
              .select("id, order_number, delivery_type, order_type, table_number")
              // O filtro de loja não é detalhe: sem ele, o número de série de
              // uma loja poderia encontrar o pedido de outra.
              .eq("tenant_id", pz.id)
              .eq("external_order_id", chaveExterna)
              .order("created_at", { ascending: true })
              .limit(1)
              .maybeSingle();
            // Se a consulta falhar, segue o fluxo normal: é melhor correr o
            // risco raro de duplicar do que recusar um pedido de verdade.
            if (error) {
              console.error("PEDIDO_REPETIDO_CONSULTA_FALHOU:", error.message);
              return null;
            }
            return data ?? null;
          };

          const pedidoJaGravado = await buscarPedidoJaGravado();
          if (pedidoJaGravado) {
            console.log(
              "PEDIDO_REPETIDO_IGNORADO:",
              JSON.stringify({ loja: pz.id, pedido: pedidoJaGravado.id }),
            );
            await logExternalOrder(apiKey, body, 200, "Reenvio de pedido já recebido (ignorado)");
            console.log("ORDER_RESPONSE_SENT: success (duplicate)");
            return new Response(JSON.stringify(respostaDePedidoRepetido(pedidoJaGravado)), {
              status: 200,
              headers: cors,
            });
          }

          const parseMoney = (val: any) => {
            if (typeof val === "number") return val;
            if (typeof val === "string") {
              const num = parseFloat(val.replace(/[^\d.,]/g, "").replace(",", "."));
              return isNaN(num) ? 0 : num;
            }
            return 0;
          };

          const totalValue = parseMoney(orderData.total || body.total || 0);
          console.log("ORDER_ITEMS_COUNT:", items.length);
          console.log("ORDER_TOTAL:", totalValue);

          // Validações básicas de pedido
          if (!Array.isArray(items) || items.length === 0) {
            console.error("❌ [API/Orders] Itens vazios");
            console.log("ORDER_RESPONSE_SENT: error (empty_items)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "empty_items",
                message: "O pedido deve conter pelo menos um item",
              }),
              { status: 400, headers: cors },
            );
          }

          if (totalValue <= 0) {
            console.error("❌ [API/Orders] Total inválido");
            console.log("ORDER_RESPONSE_SENT: error (invalid_total)");
            return new Response(
              JSON.stringify({
                success: false,
                error: "invalid_total",
                message: "O valor total do pedido deve ser maior que zero",
              }),
              { status: 400, headers: cors },
            );
          }

          // Pizzas montadas no configurador chegam com a "fotografia" da
          // pizza (sabores, frações, borda, adicionais e preços). Conferimos
          // se a conta dela fecha antes de gravar — ver
          // `lib/pizza/conferirItensRecebidos.ts`. Pedidos sem pizza do
          // configurador seguem exatamente como antes.
          {
            const { conferirItensRecebidos } = await import("@/lib/pizza/conferirItensRecebidos");
            const conferencia = conferirItensRecebidos({
              itens: items,
              subtotalEnviado: orderData.subtotal ?? body.subtotal,
            });
            if (!conferencia.ok) {
              console.warn(`❌ [API/Orders] Pizza recusada: ${conferencia.motivo}`);
              await logExternalOrder(apiKey, body, 422, `Pizza recusada: ${conferencia.motivo}`);
              return new Response(
                JSON.stringify({
                  success: false,
                  error: conferencia.motivo,
                  message:
                    conferencia.motivo === "subtotal_inconsistente"
                      ? "O subtotal do pedido não confere com a soma dos itens."
                      : "A conta de um dos itens montados (pizza ou montagem do nicho) não fecha. O pedido não foi gravado.",
                  details: conferencia,
                }),
                { status: 422, headers: cors },
              );
            }
          }

          // 3. Detecção/validação de Mesa (detecta por presença de table_number/token OU dining_session_id)
          const rawDeliveryType = (
            orderData.delivery_type ||
            body.delivery_type ||
            body.service_mode ||
            orderData.service_mode ||
            orderData.order_type ||
            body.order_type ||
            "delivery"
          ).toLowerCase();
          const rawTableNumber = body.table_number || orderData.table_number || "";
          const rawTableToken = body.table_token || orderData.table_token || "";
          const rawDiningSessionId =
            String(body.dining_session_id || orderData.dining_session_id || "").trim() || null;
          const rawCustomerToken =
            String(body.customer_token || orderData.customer_token || "").trim() || null;
          const explicitTable = ["table", "mesa"].includes(rawDeliveryType);
          const inferredTable =
            !!String(rawTableNumber).trim() ||
            !!String(rawTableToken).trim() ||
            !!rawDiningSessionId ||
            !!rawCustomerToken;
          const isTableOrder = explicitTable || inferredTable;
          const deliveryType = isTableOrder ? "table" : rawDeliveryType;

          console.log(
            "ORDER_TYPE_DETECTED:",
            isTableOrder ? "table" : deliveryType,
            "explicit:",
            explicitTable,
            "inferred:",
            inferredTable,
            "dining_session_id:",
            rawDiningSessionId ? "present" : "absent",
          );

          let validatedTableId: string | null = null;
          let validatedTableNumber = rawTableNumber;
          let validatedTableName = body.table_name || orderData.table_name || "";
          let validatedDiningSessionId: string | null = null;
          let validatedCustomerToken: string | null = null;
          let resolvedSessionRow: {
            id: string;
            status: string;
            table_number: string | null;
            table_name: string | null;
            table_id: string | null;
          } | null = null;

          if (isTableOrder) {
            // Preferred path: dining_session_id / customer_token from SiteCreatorFly (authoritative).
            if (rawDiningSessionId || rawCustomerToken) {
              const q = supabaseAdmin
                .from("table_sessions")
                .select(
                  "id, status, table_number, table_name, table_id, dining_session_id, customer_token, restaurant_id",
                );
              const { data: sess, error: sErr } = rawDiningSessionId
                ? await q.eq("dining_session_id", rawDiningSessionId).maybeSingle()
                : await q.eq("customer_token", rawCustomerToken!).maybeSingle();

              if (sErr)
                console.error(
                  "❌ [API/Orders] Erro ao buscar sessão via dining_session_id:",
                  sErr.message,
                );

              if (sess) {
                if ((sess as any).restaurant_id !== pz.id) {
                  return new Response(
                    JSON.stringify({
                      success: false,
                      error: "dining_session_restaurant_mismatch",
                      message: "Este dining_session_id não pertence a esta loja.",
                    }),
                    { status: 400, headers: cors },
                  );
                }
                if (["closed", "archived"].includes((sess as any).status)) {
                  return new Response(
                    JSON.stringify({
                      success: false,
                      error: "session_closed",
                      message:
                        "Esta mesa foi encerrada. Refaça o scan do QR Code para abrir uma nova comanda.",
                      dining_session_id: (sess as any).dining_session_id,
                    }),
                    { status: 409, headers: cors },
                  );
                }

                resolvedSessionRow = {
                  id: (sess as any).id,
                  status: (sess as any).status,
                  table_number: (sess as any).table_number,
                  table_name: (sess as any).table_name,
                  table_id: (sess as any).table_id,
                };
                validatedDiningSessionId = (sess as any).dining_session_id;
                validatedCustomerToken = (sess as any).customer_token;
                validatedTableId = (sess as any).table_id ?? validatedTableId;
                validatedTableNumber = (sess as any).table_number || validatedTableNumber;
                validatedTableName = (sess as any).table_name || validatedTableName;
              } else {
                // AUTHORITATIVE ADOPTION: dining_session_id was minted by SiteCreatorFly
                // and does not yet exist locally. Persist it verbatim instead of rejecting.
                console.log("ADOPT_FOREIGN_DINING_SESSION:", {
                  dining: rawDiningSessionId,
                  token: rawCustomerToken ? rawCustomerToken.slice(0, 6) + "…" : null,
                });

                // Resolve real restaurant_tables UUID from table_number (+ token if present).
                let tableRow: {
                  id: string;
                  table_name: string | null;
                  table_number: string;
                } | null = null;
                if (rawTableNumber) {
                  const tq = supabaseAdmin
                    .from("restaurant_tables")
                    .select("id, table_name, table_number")
                    .eq("restaurant_id", pz.id)
                    .eq("table_number", String(rawTableNumber))
                    .eq("is_active", true);
                  const { data: t } = rawTableToken
                    ? await tq.eq("public_token", rawTableToken).maybeSingle()
                    : await tq.maybeSingle();
                  tableRow = (t as any) ?? null;
                }
                if (!tableRow) {
                  return new Response(
                    JSON.stringify({
                      success: false,
                      error: "invalid_table",
                      message:
                        "Não foi possível localizar a mesa (table_number/table_token) para vincular ao dining_session_id.",
                    }),
                    { status: 400, headers: cors },
                  );
                }

                // Look for an existing OPEN session on this table to adopt SCF's IDs into.
                const { data: openOnTable } = await supabaseAdmin
                  .from("table_sessions")
                  .select(
                    "id, status, dining_session_id, customer_token, table_id, table_number, table_name",
                  )
                  .eq("restaurant_id", pz.id)
                  .eq("table_number", tableRow.table_number)
                  .in("status", ["open", "requested_close", "waiting_operator", "closing"])
                  .maybeSingle();

                let sessionRow: any = null;
                if (openOnTable) {
                  const updates: any = { table_id: tableRow.id };
                  if (
                    rawDiningSessionId &&
                    (openOnTable as any).dining_session_id !== rawDiningSessionId
                  ) {
                    updates.dining_session_id = rawDiningSessionId;
                  }
                  if (
                    rawCustomerToken &&
                    (openOnTable as any).customer_token !== rawCustomerToken
                  ) {
                    updates.customer_token = rawCustomerToken;
                  }
                  const { data: upd, error: uErr } = await supabaseAdmin
                    .from("table_sessions")
                    .update(updates as any)
                    .eq("id", (openOnTable as any).id)
                    .select(
                      "id, status, dining_session_id, customer_token, table_id, table_number, table_name",
                    )
                    .single();
                  if (uErr) {
                    console.error(
                      "❌ [API/Orders] Failed to adopt SCF IDs on existing session:",
                      uErr.message,
                    );
                    return new Response(
                      JSON.stringify({
                        success: false,
                        error: "session_adopt_failed",
                        message: uErr.message,
                      }),
                      { status: 409, headers: cors },
                    );
                  }
                  sessionRow = upd;
                } else {
                  const { data: pzCfg } = await supabaseAdmin
                    .from("pizzerias")
                    .select("service_fee_percent")
                    .eq("id", pz.id)
                    .maybeSingle();
                  const defaultPct = Number((pzCfg as any)?.service_fee_percent ?? 10);
                  const insertPayload: any = {
                    restaurant_id: pz.id,
                    table_id: tableRow.id,
                    table_number: tableRow.table_number,
                    table_name: tableRow.table_name || `Mesa ${tableRow.table_number}`,
                    status: "open",
                    subtotal_amount: 0,
                    service_fee_enabled: false,
                    service_fee_percent: defaultPct,
                    service_fee_amount: 0,
                    total_amount: 0,
                    opened_at: new Date().toISOString(),
                  };
                  if (rawDiningSessionId) insertPayload.dining_session_id = rawDiningSessionId;
                  if (rawCustomerToken) insertPayload.customer_token = rawCustomerToken;
                  const { data: ins, error: iErr } = await supabaseAdmin
                    .from("table_sessions")
                    .insert(insertPayload)
                    .select(
                      "id, status, dining_session_id, customer_token, table_id, table_number, table_name",
                    )
                    .single();
                  if (iErr) {
                    console.error(
                      "❌ [API/Orders] Failed to create adopted session:",
                      iErr.message,
                    );
                    return new Response(
                      JSON.stringify({
                        success: false,
                        error: "session_create_failed",
                        message: iErr.message,
                      }),
                      { status: 500, headers: cors },
                    );
                  }
                  sessionRow = ins;
                }

                resolvedSessionRow = {
                  id: sessionRow.id,
                  status: sessionRow.status,
                  table_number: sessionRow.table_number,
                  table_name: sessionRow.table_name,
                  table_id: sessionRow.table_id,
                };
                validatedDiningSessionId = sessionRow.dining_session_id;
                validatedCustomerToken = sessionRow.customer_token;
                validatedTableId = sessionRow.table_id;
                validatedTableNumber = sessionRow.table_number;
                validatedTableName = sessionRow.table_name || validatedTableName;
              }
            } else {
              console.error("❌ [API/Orders] table order without dining_session_id/customer_token");
              return new Response(
                JSON.stringify({
                  success: false,
                  error: "missing_dining_session",
                  message:
                    "Pedido de mesa exige dining_session_id (ou customer_token). Refaça o scan do QR Code.",
                }),
                { status: 400, headers: cors },
              );
            }
          }

          // ── Desconto por aceitar ofertas ─────────────────────────────
          //
          // O site manda quanto ele calculou. NÃO acreditamos nele.
          //
          // Quem decide é o percentual guardado aqui, na configuração da
          // própria loja, e a conta é refeita do zero sobre o subtotal. Se o
          // que veio do site for diferente, vale o número daqui.
          //
          // É o caixa conferindo a conta em vez de aceitar o valor que o
          // cliente escreveu no guardanapo. Sem isso, bastaria alguém mexer
          // no que o navegador envia para pedir 90% de desconto.
          //
          // Regras: só para pedido que não é de mesa, só se o cliente marcou
          // que aceita, só sobre os produtos (nunca sobre a entrega), teto de
          // 50% para um zero digitado a mais não zerar a venda.
          const percentConfigurado = (() => {
            const bruto = (pz as any)?.site_settings?.marketing_opt_in_discount_percent;
            const n =
              typeof bruto === "number" ? bruto : Number(String(bruto ?? "").replace(",", "."));
            if (!Number.isFinite(n) || n <= 0) return 0;
            return Math.min(Math.round(n * 2) / 2, 50);
          })();

          const subtotalValor = parseMoney(orderData.subtotal || body.subtotal || 0);
          const aceitouOfertas = customer?.marketing_opt_in === true;

          const descontoConferido =
            !isTableOrder && aceitouOfertas && percentConfigurado > 0 && subtotalValor > 0
              ? Math.floor(subtotalValor * percentConfigurado) / 100
              : 0;

          const descontoQueVeio = parseMoney(orderData.discount || body.discount || 0);
          if (Math.abs(descontoQueVeio - descontoConferido) > 0.01) {
            console.warn(
              `ORDER_DISCOUNT_MISMATCH: site enviou ${descontoQueVeio}, conferido ${descontoConferido} (percentual da loja: ${percentConfigurado}%)`,
            );
          }

          // O total também é refeito, senão o desconto conferido não teria
          // efeito nenhum no que é cobrado.
          const entregaValor = isTableOrder
            ? 0
            : parseMoney(orderData.delivery_fee || body.delivery_fee || 0);
          const totalConferido =
            subtotalValor > 0
              ? Math.max(0, subtotalValor - descontoConferido + entregaValor)
              : totalValue;

          const orderToInsert: any = {
            tenant_id: pz.id,
            discount: descontoConferido > 0 ? descontoConferido : null,
            // Sem número de série (integração antiga), nasce um provisório
            // só para o campo não ficar vazio — e esse pedido entra sem trava.
            external_order_id: chaveExterna ?? `ext_${Date.now()}`,
            customer_name:
              customer.name || customer.customer_name || body.customer_name || "Cliente Site",
            customer_phone: customer.phone || customer.customer_phone || body.customer_phone || "",
            customer_address: isTableOrder
              ? "Consumo no Local"
              : customer.address ||
                customer.customer_address ||
                body.customer_address ||
                "Não informado",
            neighborhood: isTableOrder
              ? "Mesa"
              : customer.neighborhood || body.neighborhood || null,
            total: totalConferido,
            subtotal: subtotalValor,
            delivery_fee: entregaValor,
            payment_method: orderData.payment_method || body.payment_method || "Não informado",
            delivery_type: isTableOrder ? "table" : deliveryType,
            order_type: isTableOrder ? "table" : deliveryType,
            service_mode: isTableOrder ? "mesa" : deliveryType,
            table_number: String(validatedTableNumber),
            table_id: validatedTableId,
            table_name: validatedTableName,
            table_token: body.table_token || orderData.table_token || null,
            dining_session_id: validatedDiningSessionId,
            customer_token: validatedCustomerToken,
            notes: orderData.notes || body.notes || "",
            status: "novo",
            source: body.source || "sitecreatorfly",
            items: items,
          };

          console.log("ORDER_SAVE_STARTED");
          // Mesmo motivo do registro lá de cima: nome, telefone e endereço do
          // cliente não vão para o caderno de eventos.
          console.log(
            "ORDER_INSERT_RESUMO:",
            JSON.stringify({
              loja: orderToInsert.tenant_id,
              itens: Array.isArray(items) ? items.length : 0,
              total: orderToInsert.total,
              tipo: orderToInsert.order_type,
              origem: orderToInsert.source,
            }),
          );

          const { data: order, error: orderError } = await (supabaseAdmin.from("orders") as any)
            .insert(orderToInsert)
            .select("id, order_number")
            .single();

          // Dois reenvios no MESMO instante: os dois consultaram, nenhum achou,
          // os dois tentaram gravar. A trava do banco deixou passar só um; este
          // aqui é o outro, e a resposta certa é "já recebi", não "deu erro".
          if (orderError && ehRecusaPorPedidoRepetido(orderError)) {
            const gravadoPeloOutro = await buscarPedidoJaGravado();
            if (gravadoPeloOutro) {
              console.log(
                "PEDIDO_REPETIDO_IGNORADO:",
                JSON.stringify({ loja: pz.id, pedido: gravadoPeloOutro.id, simultaneo: true }),
              );
              await logExternalOrder(apiKey, body, 200, "Reenvio simultâneo de pedido (ignorado)");
              console.log("ORDER_RESPONSE_SENT: success (duplicate)");
              return new Response(JSON.stringify(respostaDePedidoRepetido(gravadoPeloOutro)), {
                status: 200,
                headers: cors,
              });
            }
          }

          if (orderError) {
            console.error("ORDER_INSERT_ERROR:", orderError.message);
            console.log("ORDER_SAVE_ERROR:", orderError.message);
            console.log("ORDER_RESPONSE_SENT: error (save_error)");
            await logExternalOrder(apiKey, body, 500, `Erro insert: ${orderError.message}`);
            return new Response(
              JSON.stringify({
                success: false,
                error: "save_error",
                message: "Erro ao salvar pedido no FlyDelivery",
              }),
              { status: 500, headers: cors },
            );
          }

          console.log("ORDER_SAVE_SUCCESS");
          console.log(`✨ [API/Orders] Pedido salvo! ID: ${order.id}`);

          // 5. Vincular à Comanda (se for pedido de mesa)
          if (isTableOrder) {
            try {
              const customerName = orderToInsert.customer_name;

              console.log("TABLE_SESSION_CREATE_OR_UPDATE:", {
                tableId: validatedTableId,
                tableNumber: validatedTableNumber,
              });

              // Prefer the already-resolved dining session (validated above). Fall back to lookup/create for legacy payloads.
              const session = resolvedSessionRow
                ? (
                    await supabaseAdmin
                      .from("table_sessions")
                      .select(
                        "id, total_amount, subtotal_amount, customer_name, service_fee_enabled, service_fee_percent",
                      )
                      .eq("id", resolvedSessionRow.id)
                      .single()
                  ).data!
                : await getOrCreateTableSession(
                    pz.id,
                    validatedTableId,
                    String(validatedTableNumber),
                    validatedTableName,
                  );

              // Log do ID da sessão recebida/encontrada
              console.log("TABLE_ORDER_SESSION_ID_FOUND:", session.id);

              // Atualizar nome do cliente e table_name na sessão se necessário
              const updateData: any = {};
              if (customerName && customerName !== "Cliente Site" && !session.customer_name) {
                updateData.customer_name = customerName;
              }
              if (validatedTableName) {
                updateData.table_name = validatedTableName;
              }

              if (Object.keys(updateData).length > 0) {
                await supabaseAdmin.from("table_sessions").update(updateData).eq("id", session.id);
              }

              // Vincular pedido à sessão
              console.log(
                `🔗 [API/Orders] TABLE_ORDER_LINKED_TO_SESSION: Order ${order.id} -> Session ${session.id}`,
              );
              await supabaseAdmin.from("table_session_orders").insert({
                table_session_id: session.id,
                order_id: order.id,
              });

              // RECALCULAR TOTAIS DA SESSÃO USANDO DADOS REAIS DOS PEDIDOS
              console.log(
                `🔄 [API/Orders] SYNC_ORDER_TO_TABLE_SESSION_STARTED: Session ${session.id}`,
              );

              const { data: linkedOrders, error: linkError } = await supabaseAdmin
                .from("table_session_orders")
                .select("order_id")
                .eq("table_session_id", session.id);

              if (linkError) throw linkError;

              // Log informativo
              console.log("TABLE_ORDER_REAL_RECEIVED:", order.id);
              console.log("TABLE_ORDER_LINKED_TO_SESSION:", session.id);

              const orderIds = (linkedOrders || []).map((lo) => lo.order_id);
              console.log("SYNC_ORDER_ID_LIST:", orderIds);

              if (orderIds.length > 0) {
                const { data: ordersInfo, error: ordersError } = await supabaseAdmin
                  .from("orders")
                  .select("id, total, items")
                  .in("id", orderIds);

                if (ordersError) throw ordersError;

                const subtotal = (ordersInfo || []).reduce((sum, o) => {
                  const orderTotal = Number(o.total) || 0;
                  console.log(
                    `[API/Orders] SYNC_ORDER_ID=${o.id} SYNC_ORDER_TOTAL_FROM_DASHBOARD_PARSER=${orderTotal}`,
                  );
                  return sum + orderTotal;
                }, 0);

                let serviceFeeAmount = 0;
                let finalTotal = subtotal;

                if (session.service_fee_enabled) {
                  const percent = Number(session.service_fee_percent) || 10;
                  serviceFeeAmount = subtotal * (percent / 100);
                  finalTotal = subtotal + serviceFeeAmount;
                  console.log(`[API/Orders] SYNC_SESSION_TOTAL_RECALCULATED: ${finalTotal}`);
                }

                const { error: updateSessionError } = await supabaseAdmin
                  .from("table_sessions")
                  .update({
                    subtotal_amount: subtotal,
                    service_fee_amount: serviceFeeAmount,
                    total_amount: finalTotal,
                    updated_at: new Date().toISOString(),
                  })
                  .eq("id", session.id);

                if (updateSessionError) {
                  console.error(
                    "❌ [API/Orders] SYNC_SESSION_SUBTOTAL_RECALCULATE_ERROR:",
                    updateSessionError.message,
                  );
                } else {
                  console.log(`📊 [API/Orders] SYNC_SESSION_SUBTOTAL_RECALCULATED: ${subtotal}`);
                }
              }
            } catch (err) {
              console.error("❌ [API/Orders] Erro ao processar sessão da mesa:", err);
            }
          }

          // Tenta salvar itens na tabela relacionada (não bloqueante)
          if (Array.isArray(items) && items.length > 0) {
            try {
              const orderItemsToInsert = items.map((it: any) => ({
                order_id: order.id,
                pizzeria_id: pz.id,
                product_name: it.product_name || it.name || "Item",
                quantity: Number(it.quantity || 1),
                unit_price: parseMoney(it.unit_price || it.price || 0),
                total_price: Number(it.quantity || 1) * parseMoney(it.unit_price || it.price || 0),
                // Pizza do configurador: a descrição completa (frações, borda,
                // adicionais, "sem cebola", observação) é o que a cozinha lê.
                // Item montado no fluxo de um nicho (açaí, hambúrguer, bolo...):
                // a descrição da montagem inteira, do mesmo jeito.
                observations:
                  it.pizza?.descricao ||
                  it.montagem_nicho?.descricao ||
                  it.notes ||
                  it.observacao ||
                  it.item_notes ||
                  null,
              }));
              await (supabaseAdmin.from("order_items") as any).insert(orderItemsToInsert);
            } catch (err) {
              console.warn("⚠️ [API/Orders] Erro não-crítico ao salvar itens:", err);
            }
          }

          await logExternalOrder(apiKey, body, 200);
          console.log("ORDER_RESPONSE_SENT: success");

          // 3.5 Aceite de propaganda, se o cliente marcou no site.
          //
          // O cadastro do cliente no caderno de marketing acontece sozinho, no
          // banco, a cada pedido. O que NÃO acontece sozinho é a permissão de
          // mandar promoção — essa depende de a pessoa ter marcado a caixa no
          // checkout, e é só isso que este trecho grava.
          //
          // Fica fora do caminho crítico e com o erro engolido: se falhar,
          // perdemos um aceite (chato, o cliente marca de novo no próximo
          // pedido), mas o pedido já foi salvo e respondido. Perder pedido é
          // que não pode.
          if (customer?.marketing_opt_in === true) {
            try {
              const tel = normalizePhone(orderToInsert.customer_phone);
              if (tel) {
                await (supabaseAdmin as any)
                  .from("marketing_customers")
                  .update({
                    marketing_opt_in: true,
                    marketing_opt_in_at: new Date().toISOString(),
                    marketing_opt_in_source: "checkout",
                    marketing_opt_out_at: null,
                  })
                  .eq("tenant_id", pz.id)
                  .eq("phone_e164", tel.e164);
              }
            } catch (e) {
              console.warn("[API/Orders] não consegui registrar o aceite de ofertas:", e);
            }
          }

          // 4. Integração FIQON (Assíncrona/Não-bloqueante para o cliente)
          if (pz.fiqon_enabled && pz.fiqon_webhook_url) {
            console.log("🚀 [API/Orders] Disparando integração FIQON...");
            // Usamos uma IIFE para não aguardar a resposta da FIQON antes de responder ao cliente
            (async () => {
              try {
                const fiqonPayload = {
                  event: "order.created",
                  source: "flycontrol",
                  restaurant: {
                    slug: pz.slug,
                    name: pz.name,
                  },
                  order: {
                    id: order.id,
                    customer_name: orderToInsert.customer_name,
                    customer_phone: orderToInsert.customer_phone,
                    address: orderToInsert.customer_address,
                    items: orderToInsert.items,
                    subtotal: orderToInsert.subtotal,
                    delivery_fee: orderToInsert.delivery_fee,
                    total: orderToInsert.total,
                    payment_method: orderToInsert.payment_method,
                    notes: orderToInsert.notes,
                    status: orderToInsert.status,
                    created_at: new Date().toISOString(),
                  },
                };

                const response = await fetch(pz.fiqon_webhook_url!, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(fiqonPayload),
                });

                const respText = await response.text();
                const isSuccess = response.status >= 200 && response.status < 300;

                // Registrar log da FIQON
                await supabaseAdmin.from("flycontrol_fiqon_logs").insert({
                  restaurant_id: pz.id,
                  order_id: order.id,
                  fiqon_url: pz.fiqon_webhook_url,
                  payload: fiqonPayload,
                  status_http: response.status,
                  response_body: respText,
                  success: isSuccess,
                  error_message: isSuccess
                    ? null
                    : `Status ${response.status}: ${respText.substring(0, 100)}`,
                });

                console.log(`✅ [FIQON] Resposta: ${response.status}`);
              } catch (err: any) {
                console.error("❌ [FIQON] Erro no envio:", err.message);
                await supabaseAdmin.from("flycontrol_fiqon_logs").insert({
                  restaurant_id: pz.id,
                  order_id: order.id,
                  fiqon_url: pz.fiqon_webhook_url,
                  payload: {},
                  success: false,
                  error_message: err.message,
                });
              }
            })();
          }

          console.log("ORDER_RESPONSE_SENT: success");

          return new Response(
            JSON.stringify({
              success: true,
              order_id: order.id,
              order_number: order.order_number,
              order_type: orderToInsert.delivery_type,
              service_mode:
                orderToInsert.delivery_type === "table" ? "mesa" : orderToInsert.delivery_type,
              table_number: orderToInsert.table_number,
              message: "Pedido recebido com sucesso",
            }),
            { status: 201, headers: cors },
          );
        } catch (err: any) {
          console.error("❌ [API/Orders] Erro não tratado:", err?.stack || err?.message || err);
          try {
            await supabaseAdmin.from("external_order_logs").insert({
              api_key_partial: "N/A",
              payload: typeof body !== "undefined" ? body : null,
              status_code: 500,
              error_message: `Erro não tratado: ${err?.message || String(err)}`,
            });
          } catch (logErr) {
            console.error("❌ [API/Orders] Falha ao registrar log de erro não tratado:", logErr);
          }
          return new Response(
            JSON.stringify({
              success: false,
              error: "internal_error",
              message: "Erro interno ao processar pedido no FlyDelivery",
            }),
            { status: 500, headers: cors },
          );
        }
      },
    },
  },
});

async function logExternalOrder(
  apiKey: string,
  payload: any,
  statusCode: number,
  errorMessage?: string,
) {
  try {
    const partialKey = apiKey ? `${apiKey.substring(0, 4)}***${apiKey.slice(-4)}` : "N/A";
    // O site às vezes manda a chave da loja DENTRO do corpo. A chave inteira
    // não pode ir para o registro: quem lê o registro passaria a ter a chave
    // de todas as lojas. Fica só o pedaço acima, que serve para identificar.
    const semChave =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? { ...payload, api_key: undefined }
        : payload;
    await supabaseAdmin.from("external_order_logs").insert({
      api_key_partial: partialKey,
      payload: semChave,
      status_code: statusCode,
      error_message: errorMessage,
    });
  } catch (err) {
    console.error("Falha ao registrar log externo:", err);
  }
}
