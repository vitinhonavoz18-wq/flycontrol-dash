import { paraEnderecoComCache } from "@/lib/midia/enderecoComCache";
import { settingsParaOSite } from "@/lib/site/layoutDoCard";

type MenuType =
  | "category"
  | "product"
  | "beverage"
  | "border"
  | "additional"
  | "combo"
  | "pizza_size"
  | "delivery_zone"
  | "restaurant";

interface SyncParams {
  type: string;
  action: "create" | "update" | "delete" | "status";
  id?: string;
  externalId?: string;
  data?: any;
  pizzeriaSlug: string;
  pizzeriaApiKey: string;
  syncEndpoint?: string;
  /**
   * Sem o diário detalhado no console. A integração Muse roda no servidor e
   * não pode deixar trechos da chave da loja nem o conteúdo enviado nos logs.
   */
  silencioso?: boolean;
  /**
   * Repetir sozinho quando a rede falha. A integração Muse desliga isto na
   * CRIAÇÃO: se o site gravou e só a resposta se perdeu, repetir criaria o
   * item duas vezes. Ela mesma retoma depois, conferindo o site antes.
   */
  repetirEmFalhaDeRede?: boolean;
}

type Protocol = "rest" | "legacy";

// Map FlyControl resource type → REST URL segment.
// SiteCreatorFly REST routes use kebab-case (e.g. /pizza-size).
const REST_RESOURCE_PATH: Record<MenuType, string> = {
  product: "product",
  category: "category",
  beverage: "beverage",
  border: "border",
  additional: "additional",
  combo: "combo",
  pizza_size: "pizza-size",
  delivery_zone: "delivery-zone",
  restaurant: "restaurant",
};

/**
 * Detect which synchronization protocol the configured endpoint supports.
 * REST: any URL whose path ends with /api/menu-sync (optionally with trailing slash).
 * Legacy: anything else (old Supabase Function, old /api/public/pizzarias/.../menu-sync, etc.).
 */
function detectProtocol(endpoint: string): Protocol {
  try {
    const u = new URL(endpoint);
    const pathname = u.pathname.replace(/\/+$/, "");
    // REST: explicit /api/menu-sync, or any public read-only endpoint
    // (/api/public/menu-sync/{slug}/{token}) — writes will be redirected
    // to the authenticated REST base derived from the same origin.
    if (/\/api\/menu-sync$/i.test(pathname)) return "rest";
    if (/\/api\/public\/menu-sync(\/|$)/i.test(pathname)) return "rest";
    return "legacy";
  } catch {
    return "legacy";
  }
}

/**
 * Derive the authenticated REST base URL (…/api/menu-sync) from any
 * configured endpoint. Public read-only URLs
 * (…/api/public/menu-sync/{slug}/{token}) are automatically rewritten so
 * writes never hit the read-only SPA shell.
 */
export function deriveRestBase(endpoint: string): string {
  try {
    const u = new URL(endpoint);
    let pathname = u.pathname.replace(/\/+$/, "");
    const publicMatch = pathname.match(/^(.*)\/api\/public\/menu-sync(?:\/.*)?$/i);
    if (publicMatch) {
      pathname = `${publicMatch[1]}/api/menu-sync`;
    } else if (!/\/api\/menu-sync$/i.test(pathname)) {
      // Fall back to appending /api/menu-sync at the origin.
      pathname = `${pathname}`.replace(/\/api\/menu-sync\/.*$/i, "/api/menu-sync");
      if (!/\/api\/menu-sync$/i.test(pathname)) {
        pathname = "/api/menu-sync";
      }
    }
    return `${u.origin}${pathname}`;
  } catch {
    return endpoint.replace(/\/+$/, "");
  }
}

/**
 * Tenta de novo, uma única vez, só quando a falha foi de REDE — o `fetch`
 * nem conseguiu conversar com o servidor (sem resposta nenhuma). Quando o
 * servidor respondeu com erro (404, 500, etc.) não tenta de novo aqui:
 * repetir não muda uma resposta que já veio.
 *
 * Cobre a instabilidade de conexão que aparece só de vez em quando — sem
 * isso, um soluço de meio segundo na rede do lojista virava "Erro de
 * conexão ao atualizar o site público" e ele tinha que clicar em Salvar de
 * novo à mão.
 */
async function fetchComRetry(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (erroDeRede) {
    if (init.signal?.aborted) throw erroDeRede;
    console.warn(
      "[SyncExternal] Falha de rede na primeira tentativa, tentando mais uma vez:",
      erroDeRede,
    );
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return fetch(url, init);
  }
}

const SF_ID_PREFIXES = [
  "sf_prod_",
  "sf_cat_",
  "sf_combo_",
  "sf_border_",
  "sf_add_",
  "sf_bev_",
  // O site manda bebidas como "sf_drink_" e sabores como "sf_flavor_".
  // Sem tirar esse prefixo, o site procurava um item com esse nome inteiro,
  // não achava e respondia 404 ao salvar.
  "sf_drink_",
  "sf_flavor_",
  "sf_size_",
];

/**
 * Strip internal FlyControl prefix from a SiteCreatorFly external ID.
 * SF stores raw UUIDs in Postgres UUID columns; prefixed IDs are rejected.
 */
export function normalizeExternalId(externalId?: string): string | undefined {
  if (!externalId) return externalId;
  for (const prefix of SF_ID_PREFIXES) {
    if (externalId.startsWith(prefix)) {
      const stripped = externalId.slice(prefix.length);
      return stripped;
    }
  }
  return externalId;
}

function mapExternalType(type: string, data?: any): MenuType {
  if (type === "category") return "category";
  if (type === "beverage") return "beverage";
  if (type === "combo") return "combo";
  if (type === "pizza_size") return "pizza_size";
  if (type === "delivery_zone") return "delivery_zone";
  if (type === "restaurant") return "restaurant";
  if (type === "additional" || type === "adicional") return "additional";
  if (type === "extra" || type === "border" || type === "borda") {
    if (type === "extra" && data?.extra_type) {
      return data.extra_type === "borda" ? "border" : "additional";
    }
    return "border";
  }
  // standard | product | flavor | unknown
  return "product";
}

export async function syncToExternal(params: SyncParams): Promise<{
  success: boolean;
  externalId?: string;
  error?: string;
  dados?: unknown;
  /**
   * O site respondeu 404 dizendo que o ITEM não existe lá (o endereço está
   * certo; o item é que sumiu do site). Diferente de "endereço não
   * encontrado": aqui o site está no ar e o item pode ser posto de volta.
   */
  registroAusente?: boolean;
}> {
  const { type, action, externalId, data, pizzeriaSlug, pizzeriaApiKey, syncEndpoint } = params;
  const log: (...args: unknown[]) => void = params.silencioso ? () => {} : console.log;

  const externalType = mapExternalType(type, data);

  const rawEndpoint = (syncEndpoint || "").trim();

  // Endpoint validation — no fallback to obsolete Supabase Function.
  if (!rawEndpoint) {
    console.error("[SyncExternal] Missing SiteCreatorFly sync endpoint.");
    return { success: false, error: "Missing SiteCreatorFly sync endpoint." };
  }

  const protocol = detectProtocol(rawEndpoint);

  log(`--- [SyncExternal] Início da Ação: ${action} ---`);
  log("Protocolo selecionado:", protocol);
  log("Endpoint base:", rawEndpoint);
  log("Tipo do item:", externalType);
  log("Ação:", action);
  log("Slug usado:", pizzeriaSlug);
  log("ID/External ID usado:", externalId);
  log(
    "Headers: { Content-Type: application/json, x-api-key: " +
      (pizzeriaApiKey
        ? `${pizzeriaApiKey.substring(0, 4)}...${pizzeriaApiKey.substring(pizzeriaApiKey.length - 4)}`
        : "missing") +
      ", Authorization: Bearer <api_key> }",
  );

  // Dual auth headers throughout migration period.
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-api-key": pizzeriaApiKey,
    Authorization: `Bearer ${pizzeriaApiKey}`,
  };

  try {
    let url: string;
    let method: string;
    let bodyObj: any | undefined;
    if (params.silencioso) console.info(`[SyncExternal] ${action} ${externalType}`);

    if (protocol === "rest") {
      const resourcePath = REST_RESOURCE_PATH[externalType] ?? externalType;
      const base = deriveRestBase(rawEndpoint);

      if (base !== rawEndpoint.replace(/\/+$/, "")) {
        console.warn(
          "[SyncExternal] Invalid write endpoint.\n" +
            "Public menu-sync endpoints are read-only.\n" +
            "Switching automatically to REST endpoint.\n" +
            `  configured: ${rawEndpoint}\n` +
            `  rewritten:  ${base}`,
        );
      }

      const restId = normalizeExternalId(externalId);

      if (action === "create") {
        url = `${base}/${resourcePath}`;
        method = "POST";
        bodyObj = prepareDataForExternal(externalType, data);
        if (externalType === "beverage" && params.id) bodyObj.source_product_id = params.id;
      } else if (action === "update") {
        if (externalType === "restaurant") {
          // SiteCreatorFly resolve o restaurante pela própria API key da
          // requisição — não existe (nem faz sentido existir) um ID de
          // recurso na URL para "atualizar meus próprios dados".
          url = `${base}/${resourcePath}`;
        } else {
          if (!restId) {
            console.error("[SyncExternal] REST update requer externalId.");
            return { success: false, error: "missing_external_id" };
          }
          url = `${base}/${resourcePath}/${encodeURIComponent(restId)}`;
        }
        method = "PUT";
        bodyObj = prepareDataForExternal(externalType, data);
      } else if (action === "status") {
        if (!restId) {
          console.error("[SyncExternal] REST status requer externalId.");
          return { success: false, error: "missing_external_id" };
        }
        url = `${base}/${resourcePath}/${encodeURIComponent(restId)}`;
        method = "PATCH";
        // Combo é o caso à parte: a rota dele grava o nome recebido direto na
        // coluna, e lá a coluna se chama is_active. Nas outras rotas quem
        // traduz é o SiteCreatorFly, então "active" continua certo.
        bodyObj = externalType === "combo" ? { is_active: data?.value } : { active: data?.value };
      } else {
        // delete
        if (!restId) {
          console.error("[SyncExternal] REST delete requer externalId.");
          return { success: false, error: "missing_external_id" };
        }
        url = `${base}/${resourcePath}/${encodeURIComponent(restId)}`;
        method = "DELETE";
        bodyObj = undefined;
      }

      // Safety net: never write to a public read-only path.
      if (/\/api\/public\/menu-sync\//i.test(url)) {
        console.error("[SyncExternal] Refusing to write to public read-only endpoint:", url);
        return { success: false, error: "invalid_write_endpoint" };
      }
    } else {
      // ============ LEGACY (unchanged behavior) ============
      url = rawEndpoint;
      method = "POST";
      const legacyBody: any = {
        action,
        type: externalType,
        slug: pizzeriaSlug,
      };
      if (externalId) legacyBody.id = externalId;
      if (action === "status") {
        legacyBody.active = data?.value;
      } else if (action === "create" || action === "update") {
        legacyBody.data = prepareDataForExternal(externalType, data);
      }
      bodyObj = legacyBody;
    }

    log("URL final:", url);
    log("Método HTTP:", method);
    log("Payload enviado:", bodyObj ? JSON.stringify(bodyObj, null, 2) : "<no body>");

    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(20_000) };
    if (bodyObj !== undefined) init.body = JSON.stringify(bodyObj);

    const response =
      params.repetirEmFalhaDeRede === false
        ? await fetch(url, init)
        : await fetchComRetry(url, init);
    log("Status HTTP recebido:", response.status);

    if (response.status === 404) {
      // O site usa 404 para duas coisas: endereço errado e item que não
      // existe lá. Só o segundo volta em JSON com "Record not found".
      let registroAusente = false;
      try {
        const corpo = (await response.clone().json()) as { error?: unknown } | null;
        registroAusente = typeof corpo?.error === "string" && /record not found/i.test(corpo.error);
      } catch {
        /* resposta sem JSON: endereço errado */
      }
      console.error(
        registroAusente
          ? "[SyncExternal] 404 - Item não existe no site"
          : "[SyncExternal] 404 - Endpoint não encontrado",
      );
      return { success: false, error: "404", ...(registroAusente ? { registroAusente } : {}) };
    }
    if (response.status === 401 || response.status === 403) {
      console.error("[SyncExternal] 401/403 - Autorização negada");
      return { success: false, error: "auth_error" };
    }

    // 204 No Content — common for DELETE/PATCH in REST.
    if (response.status === 204) {
      log("Resposta: 204 No Content");
      return { success: true, externalId };
    }

    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    log("Resposta bruta recebida:", text);

    // Any successful 2xx response is considered a sync success.
    if (response.ok) {
      let parsed: any = null;
      if (contentType.includes("application/json") && text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          // Not JSON despite content-type — still treat 2xx as success.
          parsed = null;
        }
      }

      if (protocol === "legacy") {
        // Legacy contract historically returns { success, data:{ id } }.
        // Preserve old semantics when explicit success:false is returned.
        if (parsed && parsed.success === false) {
          const errorMsg = parsed.message || parsed.error || "Erro desconhecido na API externa";
          console.error("[SyncExternal] Erro retornado pela API legacy:", errorMsg);
          return { success: false, error: `api_error:${errorMsg}` };
        }
        const newId = parsed?.data?.id ?? parsed?.id ?? externalId;
        return { success: true, externalId: newId };
      }

      // REST: um 2xx com corpo dizendo explicitamente success:false não é
      // sucesso — o SiteCreatorFly usa 200 em alguns retornos de validação,
      // então confiar só no status HTTP escondia o erro de verdade atrás de
      // um "deu certo" falso.
      if (parsed && parsed.success === false) {
        const errorMsg = parsed.message || parsed.error || "Erro desconhecido na API externa";
        console.error("[SyncExternal] Erro retornado pela API REST:", errorMsg);
        return { success: false, error: `api_error:${errorMsg}` };
      }
      const newId = parsed?.id ?? parsed?.data?.id ?? parsed?.[externalType]?.id ?? externalId;
      // `dados`: o que o site diz ter gravado (a ficha da loja, no caso do
      // restaurante). Serve para conferir a gravação sem outra viagem.
      return { success: true, externalId: newId, dados: parsed?.data ?? undefined };
    }

    // Non-2xx that isn't 401/403/404 — try to surface API error message.
    if (contentType.includes("application/json") && text) {
      try {
        const parsed = JSON.parse(text);
        const errorMsg = parsed.message || parsed.error || `HTTP ${response.status}`;
        console.error("[SyncExternal] Erro HTTP:", errorMsg);
        return { success: false, error: `api_error:${errorMsg}` };
      } catch {
        // fallthrough
      }
    }
    if (!contentType.includes("application/json")) {
      console.error("[SyncExternal] Resposta não é JSON");
      return { success: false, error: "html_response" };
    }
    return { success: false, error: `api_error:HTTP ${response.status}` };
  } catch (error: any) {
    console.error("[SyncExternal] Erro na chamada:", error);
    if (error?.name === "TimeoutError") return { success: false, error: "timeout" };
    if (error instanceof TypeError && error.message.includes("fetch")) {
      return { success: false, error: "cors_error" };
    }
    return { success: false, error: error.message || "network_error" };
  } finally {
    log(`--- [SyncExternal] Fim da Ação: ${action} ---`);
  }
}

/**
 * O site guarda os itens do combo como uma lista de frases prontas
 * ("2x Pizza Grande"), não como fichas com nome e quantidade em campos
 * separados, que é como o painel trabalha. Sem essa tradução o site recebe as
 * fichas onde espera texto e recusa o combo inteiro.
 */
function formatComboItems(items: unknown): string[] {
  if (!Array.isArray(items)) return [];

  return items
    .map((item) => {
      if (typeof item === "string") return item.trim();

      const name = String(item?.product_name ?? "").trim();
      if (!name) return "";

      const quantity = Number(item?.quantity);
      return Number.isFinite(quantity) && quantity > 1 ? `${quantity}x ${name}` : name;
    })
    .filter((label) => label !== "");
}

function prepareDataForExternal(type: MenuType, data: any) {
  if (type === "category") {
    // A descrição e a foto viajam junto com o nome.
    //
    // Antes só o nome atravessava, e por isso o lojista escrevia "Cervejas
    // geladas para todos os gostos" na categoria e o cardápio do cliente
    // continuava mostrando a categoria pelada. Era como escrever a placa da
    // prateleira e deixar a placa na gaveta.
    //
    // `undefined` some do pacote e o site mantém o que já tinha; `null`
    // (foto removida de propósito) viaja e apaga lá também.
    return {
      name: data.name,
      description: data.description ?? null,
      image_url: paraEnderecoComCache(data.image_url ?? null),
      active: data.active !== undefined ? data.active : true,
      sort_order: data.order_index, // FlyControl uses order_index, SiteCreatorFly expects sort_order
    };
  }

  if (type === "product") {
    const normalizedCategoryId = normalizeExternalId(data.external_category_id);
    return {
      name: data.name,
      description: data.description,
      price: data.price,
      image_url: paraEnderecoComCache(data.image_url),
      active: data.active !== undefined ? data.active : true,
      category_id: normalizedCategoryId,
      max_extras: data.max_extras ?? null,
      // Campos da Pizzaria Premium. Só viajam quando a aba "Pizzaria" manda
      // (`null`/ausente vira `undefined` e some do pacote). Assim o salvar de
      // sempre — e a sincronização em massa — não depende de o banco do site
      // já ter estas colunas.
      pizza_size_prices_cents: data.pizza_size_prices_cents ?? undefined,
      ingredients: data.ingredients ?? undefined,
    };
  }

  if (type === "beverage") {
    return {
      name: data.name,
      price: data.price,
      image_url: paraEnderecoComCache(data.image_url),
      active: data.active !== undefined ? data.active : true,
    };
  }

  if (type === "border" || type === "additional") {
    return {
      name: data.name,
      price: data.price,
      active: data.active !== undefined ? data.active : true,
      // Em quais categorias este complemento aparece, pelos códigos que o
      // SITE usa (cada lado guarda a mesma categoria com um número diferente).
      //
      // Vai SEMPRE que a tela informar, inclusive vazio: lista vazia é o que
      // manda o site liberar o complemento para o cardápio inteiro de novo.
      // `undefined` (nenhuma informação) some do pacote e o site mantém o que
      // já tinha — que é o certo para quem chama isto sem mexer em vínculo,
      // como a sincronização em massa do cardápio.
      category_ids: Array.isArray(data.category_ids)
        ? data.category_ids.map(normalizeExternalId)
        : undefined,
      // Pizzaria Premium — mesmo cuidado dos produtos: só quando informados.
      pizza_size_prices_cents: data.pizza_size_prices_cents ?? undefined,
      max_quantity: data.max_quantity ?? undefined,
      // Foto do complemento (issue 67). Só viaja quando quem chama informou:
      // `undefined` some do pacote e o site mantém a foto que já tinha;
      // `null` (foto removida de propósito) viaja e apaga lá também.
      image_url: data.image_url === undefined ? undefined : paraEnderecoComCache(data.image_url),
    };
  }

  if (type === "combo") {
    // ATENÇÃO: a rota de combo do SiteCreatorFly é diferente das rotas de
    // produto e categoria. Aquelas recebem os nomes daqui e traduzem sozinhas;
    // a de combo grava o que recebe direto na tabela dela. Por isso este bloco
    // (e só este) usa os nomes das colunas do site.
    //
    // Foi assim que o cadastro quebrava: "combo_price" chegava inteiro no
    // banco do site, que só conhece "price", e o combo voltava recusado.
    return {
      name: data.name,
      description: data.description,
      original_price: data.original_price,
      price: data.combo_price,
      image_url: paraEnderecoComCache(data.image_url),
      is_active: data.active !== undefined ? data.active : true,
      is_highlighted: data.highlight ?? false,
      available_days: data.available_days,
      start_time: data.start_time,
      end_time: data.end_time,
      items: formatComboItems(data.items),
    };
  }

  if (type === "pizza_size") {
    return {
      name: data.name,
      price: data.price,
      max_flavors: data.max_flavors,
      slices: data.slices,
      active: data.active !== undefined ? data.active : true,
      sort_order: data.sort_order,
    };
  }

  if (type === "delivery_zone") {
    // Os três campos viajam com o MESMO nome dos dois lados. O SiteCreatorFly
    // grava só o que reconhece pelo nome exato, então renomear qualquer um
    // aqui faria a taxa chegar lá em branco — e o cliente veria "a combinar"
    // no lugar do preço da entrega dele.
    return {
      neighborhood: data.neighborhood,
      fee: data.fee,
      sort_order: data.sort_order,
    };
  }

  if (type === "restaurant") {
    // SiteCreatorFly recebe o corpo bruto (sem remapear chaves) e só grava
    // os campos que reconhece pelo nome exato — por isso `opening_hours` do
    // FlyControl precisa virar `hours`, `phone` precisa virar
    // `whatsapp_number`, e os demais precisam ir com os mesmos nomes usados
    // na tabela `restaurants` do SiteCreatorFly.
    return {
      name: data.name,
      is_open: data.is_open,
      status: data.status,
      opening_hours: data.opening_hours,
      hours: data.opening_hours,
      description: data.description,
      logo_url: paraEnderecoComCache(data.logo_url),
      hero_image_url: paraEnderecoComCache(data.hero_image_url),
      hero_media_type: data.hero_media_type,
      hero_video_url: paraEnderecoComCache(data.hero_video_url),
      business_type: data.business_type,
      tagline: data.tagline,
      city: data.city,
      address: data.address,
      whatsapp_number: data.phone,
      whatsapp_display: data.whatsapp_display,
      delivery_enabled: data.delivery_enabled,
      pickup_enabled: data.pickup_enabled,
      table_enabled: data.table_enabled,
      primary_color: data.primary_color,
      secondary_color: data.secondary_color,
      selected_template: data.selected_template,
      show_item_images: data.show_item_images,
      // O SiteCreatorFly mescla isto com o que já tem salvo (não substitui
      // a coluna inteira) — ver mergeJsonbSettings no repositório dele.
      // Rascunho do layout e estado da publicação ficam só no painel.
      site_settings:
        data.site_settings === undefined ? undefined : settingsParaOSite(data.site_settings),
    };
  }

  return data;
}
