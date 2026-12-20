/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * SiteCreatorFly falso: imita as rotas REST /api/menu-sync que o painel usa
 * (POST/PUT/PATCH por tipo e GET da leitura do cardápio), separado por chave
 * de loja. Serve para testar publicação, falha do site e retomada.
 */

type Item = Record<string, any>;
type Loja = {
  slug: string;
  categories: Item[];
  items: Item[];
  beverages: Item[];
  sizes: Item[];
  restaurant: Item;
};

export type SiteFalso = {
  lojas: Map<string, Loja>;
  /** Próximas N chamadas respondem 503 (site fora do ar). */
  fora: number;
  /** A próxima escrita é gravada, mas a resposta "se perde" (erro de rede). */
  perderProximaResposta: boolean;
  /**
   * A leitura (GET) traz `image_url` de categorias e adicionais, como a porta
   * pública do site faz. Desligado = como a /api/menu-sync de hoje, que não traz.
   */
  leituraComImagem: boolean;
  /**
   * A leitura por /api/menu-sync responde com este código (ex.: 403), como
   * quando a chave se perde num redirecionamento. As gravações continuam.
   */
  leituraPrincipalFalha: number;
  chamadas: { metodo: string; caminho: string }[];
  fetch: typeof fetch;
  loja: (apiKey: string) => Loja;
};

export const ENDPOINT_FALSO = "https://site.exemplo/api/menu-sync";

export function criarSiteFalso(): SiteFalso {
  const lojas = new Map<string, Loja>();
  const site: SiteFalso = {
    lojas,
    fora: 0,
    perderProximaResposta: false,
    leituraComImagem: false,
    leituraPrincipalFalha: 0,
    chamadas: [],
    loja: (k) => lojas.get(k)!,
    fetch: (async (input: any, init?: any) => {
      const url = new URL(String(input));
      const metodo = String(init?.method ?? "GET").toUpperCase();
      site.chamadas.push({ metodo, caminho: url.pathname });
      // Porta reserva: /api/public/menu-sync/<loja>/<token>, senha no endereço
      // (token = "tok-<loja>"). Formato da resposta igual ao do site real.
      const porToken = url.pathname.match(/^\/api\/public\/menu-sync\/([^/]+)\/([^/]+)$/);
      if (url.origin === new URL(ENDPOINT_FALSO).origin && porToken && metodo === "GET") {
        const [, slug, token] = porToken;
        const l = [...lojas.values()].find((x) => x.slug === slug);
        const resp = (st: number, b: unknown) =>
          new Response(JSON.stringify(b), {
            status: st,
            headers: { "content-type": "application/json" },
          });
        if (!l) return resp(404, { success: false, error: "restaurant_not_found" });
        if (token !== `tok-${slug}`)
          return resp(403, { success: false, error: "invalid_sync_token" });
        const cat = (cid: string) => l.categories.find((c) => c.id === cid);
        const ehExtra = (i: Item, nome: string) =>
          (cat(i.category_id)?.name ?? "").toLowerCase().includes(nome);
        return resp(200, {
          success: true,
          restaurant: { slug },
          menu: {
            categories: l.categories.map((c) => ({
              id: c.id,
              name: c.name,
              image_url: c.image_url || "",
              active: c.is_active,
            })),
            products: l.items.map((i) => ({
              id: i.id,
              category_id: i.category_id,
              name: i.name,
              price: i.price,
              active: i.is_active,
            })),
            drinks: l.beverages.map((b) => ({
              id: b.id,
              name: b.name,
              price: b.price,
              active: b.is_active,
            })),
            borders: l.items
              .filter((i) => ehExtra(i, "borda"))
              .map((i) => ({ id: i.id, name: i.name, price: i.price, active: i.is_active })),
            addons: l.items
              .filter((i) => ehExtra(i, "adiciona"))
              .map((i) => ({
                id: i.id,
                name: i.name,
                price: i.price,
                active: i.is_active,
                image_url: i.image_url ?? null,
              })),
          },
        });
      }
      if (!url.href.startsWith(ENDPOINT_FALSO)) return new Response("not found", { status: 404 });
      if (site.fora > 0) {
        site.fora -= 1;
        return new Response("<html>503</html>", {
          status: 503,
          headers: { "content-type": "text/html" },
        });
      }
      const chave = new Headers(init?.headers).get("x-api-key") ?? "";
      const loja = lojas.get(chave);
      const json = (s: number, b: unknown) =>
        new Response(JSON.stringify(b), {
          status: s,
          headers: { "content-type": "application/json" },
        });
      if (!loja) return json(401, { success: false, error: "Unauthorized" });

      const partes = url.pathname
        .slice(new URL(ENDPOINT_FALSO).pathname.length)
        .split("/")
        .filter(Boolean);
      const [tipo, id] = partes;
      if (metodo === "GET" && !tipo && site.leituraPrincipalFalha) {
        return json(site.leituraPrincipalFalha, { success: false, error: "Invalid API Key" });
      }
      if (metodo === "GET" && !tipo) {
        const cat = (cid: string) => loja.categories.find((c) => c.id === cid);
        const ehExtra = (i: Item, nome: string) =>
          (cat(i.category_id)?.name ?? "").toLowerCase().includes(nome);
        const img = (x: Item) => (site.leituraComImagem ? { image_url: x.image_url ?? "" } : {});
        return json(200, {
          success: true,
          categories: loja.categories.map((c) => ({
            id: c.id,
            name: c.name,
            active: c.is_active,
            ...img(c),
          })),
          products: loja.items
            .filter((i) => !ehExtra(i, "borda") && !ehExtra(i, "adiciona"))
            .map((i) => ({
              id: i.id,
              category_id: i.category_id,
              name: i.name,
              price: i.price,
              active: i.is_active,
            })),
          beverages: loja.beverages.map((b) => ({
            id: b.id,
            name: b.name,
            price: b.price,
            active: b.is_active,
          })),
          borders: loja.items
            .filter((i) => ehExtra(i, "borda"))
            .map((i) => ({ id: i.id, name: i.name, price: i.price, active: i.is_active })),
          additionals: loja.items
            .filter((i) => ehExtra(i, "adiciona"))
            .map((i) => ({
              id: i.id,
              name: i.name,
              price: i.price,
              active: i.is_active,
              ...img(i),
            })),
          combos: [],
        });
      }
      const corpo = init?.body ? JSON.parse(String(init.body)) : {};
      const mapear = (b: any) => {
        const d = { ...b };
        if ("active" in d) {
          d.is_active = d.active;
          delete d.active;
        }
        return d;
      };
      const tabela = (t: string): Item[] =>
        t === "category"
          ? loja.categories
          : t === "beverage"
            ? loja.beverages
            : t === "pizza-size"
              ? loja.sizes
              : loja.items;
      const extraCat = (t: string) => {
        const nome = t === "border" ? "Bordas" : "Adicionais";
        let c = loja.categories.find((x) => x.name === nome);
        if (!c) {
          c = { id: crypto.randomUUID(), name: nome, is_active: true };
          loja.categories.push(c);
        }
        return c.id;
      };

      let resposta: Response;
      if (metodo === "POST") {
        const d = mapear(corpo);
        if (tipo === "beverage" && d.source_product_id) {
          const existe = loja.beverages.find((b) => b.id === d.source_product_id);
          if (existe) {
            Object.assign(existe, d);
            resposta = json(200, { success: true, data: { id: existe.id } });
          } else {
            const novo = { ...d, id: d.source_product_id };
            delete novo.source_product_id;
            loja.beverages.push(novo);
            resposta = json(201, { success: true, data: { id: novo.id } });
          }
        } else {
          const novo = { ...d, id: crypto.randomUUID() };
          if (tipo === "border" || tipo === "additional") novo.category_id = extraCat(tipo);
          tabela(tipo).push(novo);
          resposta = json(201, { success: true, data: { id: novo.id } });
        }
      } else if (metodo === "PUT" && tipo === "restaurant") {
        // Como o SiteCreatorFly de verdade: grava só os campos conhecidos e
        // devolve a ficha da loja inteira depois de gravar.
        // `site_settings` é MESCLADO (mergeJsonbSettings), não substituído.
        const { site_settings, ...resto } = (corpo ?? {}) as Item;
        Object.assign(loja.restaurant, resto);
        if (site_settings && typeof site_settings === "object")
          loja.restaurant.site_settings = {
            ...(loja.restaurant.site_settings ?? {}),
            ...site_settings,
          };
        resposta = json(200, { success: true, data: { ...loja.restaurant } });
      } else if (metodo === "PUT" || metodo === "PATCH") {
        const alvo = tabela(tipo).find((x) => x.id === id);
        if (!alvo) return json(404, { success: false, error: "Record not found or unauthorized" });
        const d = mapear(corpo);
        if (tipo === "border" || tipo === "additional") delete d.category_id;
        Object.assign(alvo, d);
        resposta = json(200, { success: true, data: { id } });
      } else {
        return json(405, { success: false });
      }
      if (site.perderProximaResposta) {
        site.perderProximaResposta = false;
        throw new TypeError("fetch failed");
      }
      return resposta;
    }) as typeof fetch,
  };
  return site;
}

export function novaLojaNoSite(site: SiteFalso, apiKey: string, slug: string): Loja {
  const l: Loja = { slug, categories: [], items: [], beverages: [], sizes: [], restaurant: {} };
  site.lojas.set(apiKey, l);
  return l;
}
