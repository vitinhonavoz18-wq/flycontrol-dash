/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Banco falso, em memória, para os testes da integração Muse.
 *
 * Imita o que o Supabase faz e importa para os testes:
 *  - filtros eq/neq/in/is/gte/lte/ilike, order, limit, maybeSingle/single;
 *  - insert/update/delete com `.select()` devolvendo as linhas;
 *  - travas de "valor único" (erro 23505), como as do banco real;
 *  - o gatilho que carimba `updated_at` a cada alteração;
 *  - a função `integration_take_hit` (limite por minuto).
 */

type Row = Record<string, any>;

const UNICOS: Record<string, string[][]> = {
  integration_keys: [["key_id"]],
  integration_operations: [["key_id", "idempotency_key"]],
  integration_item_refs: [
    ["pizzeria_id", "entity", "ref"],
    ["pizzeria_id", "entity", "entity_id"],
  ],
  integration_key_stores: [["key_id", "pizzeria_id"]],
  integration_invites: [["token_hash"]],
  integration_store_drafts: [["key_id", "external_ref"], ["preview_token_hash"]],
  pizzerias: [["slug"]],
};

const COM_CARIMBO = new Set([
  "integration_keys",
  "integration_operations",
  "integration_sync_queue",
  "integration_store_drafts",
  "menu_categories",
  "menu_products",
  "menu_extras",
  "pizzeria_pizza_sizes",
  "pizzerias",
]);

export type FakeMuseDb = {
  tables: Record<string, Row[]>;
  from: (t: string) => any;
  rpc: (fn: string, args?: any) => Promise<any>;
  hits: Map<string, number>;
  /** Faz a próxima operação nesta tabela falhar. */
  failNext: Record<string, string>;
};

// Começa na hora real: prazos (validade, confirmação de 30 min) comparam com o relógio de verdade.
let relogio = Date.now();
export function carimbo(): string {
  relogio += 1000;
  return new Date(relogio).toISOString();
}

export function criarBancoMuse(seed: Record<string, Row[]> = {}): FakeMuseDb {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const db: FakeMuseDb = {
    tables,
    hits: new Map(),
    failNext: {},
    from: (t: string) => construtor(db, t),
    rpc: async (fn: string, args?: any) => {
      if (fn === "integration_take_hit") {
        const n = (db.hits.get(args.p_key_id) ?? 0) + 1;
        db.hits.set(args.p_key_id, n);
        return { data: n <= args.p_limit, error: null };
      }
      return { data: null, error: { message: `rpc ${fn} desconhecida` } };
    },
  };
  return db;
}

function violaUnico(db: FakeMuseDb, t: string, linha: Row, ignorar?: Row): boolean {
  for (const cols of UNICOS[t] ?? []) {
    if (cols.some((c) => linha[c] === null || linha[c] === undefined)) continue;
    const existe = (db.tables[t] ?? []).some(
      (r) => r !== ignorar && cols.every((c) => r[c] === linha[c]),
    );
    if (existe) return true;
  }
  return false;
}

function construtor(db: FakeMuseDb, t: string) {
  const filtros: ((r: Row) => boolean)[] = [];
  let op: "select" | "insert" | "update" | "delete" = "select";
  let payload: any = null;
  let devolve = false;
  let ordem: { col: string; asc: boolean } | null = null;
  let max: number | null = null;
  const linhas = () => (db.tables[t] ??= []);

  const rodar = (modo: "lista" | "maybe" | "single") => {
    if (db.failNext[t]) {
      const message = db.failNext[t];
      delete db.failNext[t];
      return { data: null, error: { message } };
    }
    if (op === "insert") {
      const lista = (Array.isArray(payload) ? payload : [payload]).map((r: Row) => ({
        id: r.id ?? crypto.randomUUID(),
        created_at: r.created_at ?? carimbo(),
        ...(COM_CARIMBO.has(t) ? { updated_at: carimbo() } : {}),
        ...r,
      }));
      for (const l of lista) {
        if (violaUnico(db, t, l))
          return { data: null, error: { message: "duplicate key", code: "23505" } };
      }
      linhas().push(...lista);
      const copia = lista.map((r: Row) => structuredClone(r));
      if (!devolve) return { data: null, error: null };
      return { data: modo === "lista" ? copia : copia[0], error: null };
    }
    let achadas = linhas().filter((r) => filtros.every((f) => f(r)));
    if (op === "delete") {
      db.tables[t] = linhas().filter((r) => !achadas.includes(r));
      return { data: devolve ? achadas : null, error: null };
    }
    if (op === "update") {
      for (const r of achadas) {
        const novo = { ...r, ...payload };
        if (violaUnico(db, t, novo, r))
          return { data: null, error: { message: "duplicate key", code: "23505" } };
      }
      for (const r of achadas) {
        Object.assign(r, payload);
        if (COM_CARIMBO.has(t)) r.updated_at = carimbo();
      }
      const copia = achadas.map((r) => structuredClone(r));
      if (!devolve) return { data: null, error: null };
      return { data: modo === "lista" ? copia : (copia[0] ?? null), error: null };
    }
    if (ordem) {
      const { col, asc } = ordem;
      achadas = [...achadas].sort((a, b) =>
        String(a[col] ?? "") < String(b[col] ?? "")
          ? asc
            ? -1
            : 1
          : String(a[col] ?? "") > String(b[col] ?? "")
            ? asc
              ? 1
              : -1
            : 0,
      );
    }
    if (max !== null) achadas = achadas.slice(0, max);
    const copia = achadas.map((r) => structuredClone(r));
    if (modo === "lista") return { data: copia, error: null };
    if (copia.length > 1)
      return { data: null, error: { message: "multiple rows", code: "PGRST116" } };
    if (modo === "single" && !copia.length)
      return { data: null, error: { message: "no rows", code: "PGRST116" } };
    return { data: copia[0] ?? null, error: null };
  };

  const b: any = {
    select() {
      if (op !== "select") devolve = true;
      return b;
    },
    insert(v: any) {
      op = "insert";
      payload = v;
      return b;
    },
    update(v: any) {
      op = "update";
      payload = v;
      return b;
    },
    delete() {
      op = "delete";
      return b;
    },
    eq(c: string, v: any) {
      filtros.push((r) => r[c] === v);
      return b;
    },
    neq(c: string, v: any) {
      filtros.push((r) => r[c] !== v);
      return b;
    },
    in(c: string, v: any[]) {
      filtros.push((r) => v.includes(r[c]));
      return b;
    },
    is(c: string, v: any) {
      filtros.push((r) => (r[c] ?? null) === v);
      return b;
    },
    gte(c: string, v: any) {
      filtros.push((r) => String(r[c]) >= String(v));
      return b;
    },
    lte(c: string, v: any) {
      filtros.push((r) => String(r[c]) <= String(v));
      return b;
    },
    ilike(c: string, padrao: string) {
      const texto = padrao.replace(/%/g, "").toLowerCase();
      filtros.push((r) =>
        String(r[c] ?? "")
          .toLowerCase()
          .includes(texto),
      );
      return b;
    },
    order(col: string, o?: { ascending?: boolean }) {
      ordem = { col, asc: o?.ascending ?? true };
      return b;
    },
    limit(n: number) {
      max = n;
      return b;
    },
    maybeSingle: () => Promise.resolve(rodar("maybe")),
    single: () => Promise.resolve(rodar("single")),
    then(ok: any, erro: any) {
      return Promise.resolve(rodar("lista")).then(ok, erro);
    },
  };
  return b;
}
