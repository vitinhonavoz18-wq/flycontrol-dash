/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Operações do ADMINISTRADOR sobre as chaves do Muse.
 *
 * Quem chama estas funções já foi conferido como administrador global (ver
 * `admin.functions.ts`). Nenhuma delas é alcançável com a chave do Muse: uma
 * chave não emite chave, não aumenta as próprias permissões e não se
 * autoriza em loja nenhuma.
 */
import { chaveMascarada, gerarChave, resumoDaChave } from "./chave";
import { escoposValidos, type Escopo } from "./escopos";
import { ou, type Db } from "./db";

export type ConfigDaChave = {
  nome: string;
  escopos: Escopo[];
  todasAsLojas: boolean;
  incluirLojasCriadas: boolean;
  expiraEm: string | null;
  limitePorMinuto: number;
  lojas: string[];
};

export function conferirConfig(raw: any): ConfigDaChave {
  const nome = String(raw?.nome ?? "").trim();
  if (!nome || nome.length > 80) throw new Error("Dê um nome à chave (até 80 caracteres).");
  const escopos = escoposValidos(raw?.escopos);
  if (!escopos.length) throw new Error("Marque pelo menos uma permissão.");
  let expiraEm: string | null = null;
  if (raw?.expiraEm) {
    const d = new Date(raw.expiraEm);
    if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now())
      throw new Error("A validade precisa ser uma data futura.");
    expiraEm = d.toISOString();
  }
  const limite = Number(raw?.limitePorMinuto ?? 60);
  if (!Number.isInteger(limite) || limite < 1 || limite > 600)
    throw new Error("Limite por minuto: de 1 a 600.");
  const lojas = Array.isArray(raw?.lojas)
    ? raw.lojas.filter((x: unknown) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x))
    : [];
  return {
    nome,
    escopos,
    todasAsLojas: raw?.todasAsLojas === true,
    incluirLojasCriadas: raw?.incluirLojasCriadas !== false,
    expiraEm,
    limitePorMinuto: limite,
    lojas,
  };
}

/** Emite uma chave. A chave completa sai SÓ aqui — o banco fica com o resumo. */
export async function emitirChave(
  db: Db,
  adminId: string | null,
  cfg: ConfigDaChave,
  substitui?: string,
) {
  const { chave, keyId } = gerarChave();
  const linha = ou<any>(
    await db
      .from("integration_keys")
      .insert({
        integration: "muse",
        label: cfg.nome,
        key_id: keyId,
        key_hash: await resumoDaChave(chave),
        scopes: cfg.escopos,
        all_stores: cfg.todasAsLojas,
        include_created_stores: cfg.incluirLojasCriadas,
        expires_at: cfg.expiraEm,
        rate_limit_per_minute: cfg.limitePorMinuto,
        created_by: adminId,
        status: "active",
      })
      .select("id")
      .single(),
    "emitirChave",
  );
  if (cfg.lojas.length) {
    ou(
      await db.from("integration_key_stores").insert(
        cfg.lojas.map((pizzeria_id) => ({
          key_id: linha.id,
          pizzeria_id,
          origin: "admin",
          added_by: adminId,
        })),
      ),
      "emitirChave.lojas",
    );
  }
  if (substitui) {
    await db
      .from("integration_keys")
      .update({
        status: "revoked",
        revoked_at: new Date().toISOString(),
        revoked_by: adminId,
        replaced_by: linha.id,
      })
      .eq("id", substitui);
  }
  return { id: String(linha.id), chave, identificador: chaveMascarada(keyId) };
}

/** Troca a chave mantendo permissões e lojas; a antiga para de funcionar na hora. */
export async function trocarChave(db: Db, adminId: string | null, id: string) {
  const antiga = ou<any>(
    await db.from("integration_keys").select("*").eq("id", id).maybeSingle(),
    "trocarChave",
  );
  if (!antiga) throw new Error("Chave não encontrada.");
  if (antiga.status === "revoked") throw new Error("Chave já revogada; emita uma nova.");
  const lojas = ou<any[]>(
    await db.from("integration_key_stores").select("pizzeria_id, origin").eq("key_id", id),
    "trocarChave",
  );
  const nova = await emitirChave(
    db,
    adminId,
    {
      nome: antiga.label,
      escopos: escoposValidos(antiga.scopes),
      todasAsLojas: antiga.all_stores,
      incluirLojasCriadas: antiga.include_created_stores,
      expiraEm: antiga.expires_at,
      limitePorMinuto: antiga.rate_limit_per_minute,
      lojas: [],
    },
    id,
  );
  if (lojas?.length) {
    ou(
      await db.from("integration_key_stores").insert(
        lojas.map((l) => ({
          key_id: nova.id,
          pizzeria_id: l.pizzeria_id,
          origin: l.origin,
          added_by: adminId,
        })),
      ),
      "trocarChave.lojas",
    );
  }
  // Demonstrações e convites seguem a chave nova.
  await db.from("integration_store_drafts").update({ key_id: nova.id }).eq("key_id", id);
  await db.from("integration_invites").update({ key_id: nova.id }).eq("key_id", id);
  return nova;
}

export async function mudarSituacao(
  db: Db,
  adminId: string | null,
  id: string,
  acao: "suspender" | "reativar" | "revogar",
) {
  const atual = ou<any>(
    await db.from("integration_keys").select("id, status").eq("id", id).maybeSingle(),
    "situacao",
  );
  if (!atual) throw new Error("Chave não encontrada.");
  if (atual.status === "revoked") throw new Error("Chave revogada não volta. Emita uma nova.");
  const agora = new Date().toISOString();
  const campos =
    acao === "suspender"
      ? { status: "suspended", suspended_at: agora }
      : acao === "reativar"
        ? { status: "active", suspended_at: null }
        : { status: "revoked", revoked_at: agora, revoked_by: adminId };
  ou(await db.from("integration_keys").update(campos).eq("id", id), "situacao");
}

export async function atualizarPermissoes(
  db: Db,
  id: string,
  cfg: Omit<ConfigDaChave, "lojas" | "nome"> & { nome?: string },
) {
  const campos: Record<string, unknown> = {
    scopes: cfg.escopos,
    all_stores: cfg.todasAsLojas,
    include_created_stores: cfg.incluirLojasCriadas,
    expires_at: cfg.expiraEm,
    rate_limit_per_minute: cfg.limitePorMinuto,
  };
  if (cfg.nome) campos.label = cfg.nome;
  ou(
    await db.from("integration_keys").update(campos).eq("id", id).neq("status", "revoked"),
    "permissoes",
  );
}

export async function autorizarLoja(
  db: Db,
  adminId: string | null,
  keyId: string,
  lojaId: string,
  autorizar: boolean,
) {
  if (!autorizar) {
    ou(
      await db
        .from("integration_key_stores")
        .delete()
        .eq("key_id", keyId)
        .eq("pizzeria_id", lojaId),
      "autorizarLoja",
    );
    return;
  }
  const loja = ou<any>(
    await db.from("pizzerias").select("id").eq("id", lojaId).maybeSingle(),
    "autorizarLoja",
  );
  if (!loja) throw new Error("Loja não encontrada.");
  const { error } = await db
    .from("integration_key_stores")
    .insert({ key_id: keyId, pizzeria_id: lojaId, origin: "admin", added_by: adminId });
  if (error && error.code !== "23505") throw new Error(error.message);
}

/** Tudo que a tela mostra. Nunca o hash. */
export async function listarChaves(db: Db) {
  const chaves = ou<any[]>(
    await db
      .from("integration_keys")
      .select(
        "id, label, key_id, scopes, all_stores, include_created_stores, status, expires_at, rate_limit_per_minute, last_used_at, created_at, revoked_at, suspended_at, replaced_by",
      )
      .order("created_at", { ascending: false }),
    "listarChaves",
  );
  const vinculos = ou<any[]>(
    await db.from("integration_key_stores").select("key_id, pizzeria_id, origin"),
    "listarChaves",
  );
  const ids = Array.from(new Set((vinculos ?? []).map((v) => v.pizzeria_id)));
  const lojas = ids.length
    ? ou<any[]>(await db.from("pizzerias").select("id, name, slug").in("id", ids), "listarChaves")
    : [];
  const nomeDa = new Map((lojas ?? []).map((l) => [l.id, l]));
  return (chaves ?? []).map((c) => ({
    id: c.id,
    nome: c.label,
    identificador: chaveMascarada(c.key_id),
    escopos: c.scopes,
    todasAsLojas: c.all_stores,
    incluirLojasCriadas: c.include_created_stores,
    situacao: c.status,
    expiraEm: c.expires_at,
    limitePorMinuto: c.rate_limit_per_minute,
    ultimoUso: c.last_used_at,
    criadaEm: c.created_at,
    revogadaEm: c.revoked_at,
    lojas: (vinculos ?? [])
      .filter((v) => v.key_id === c.id)
      .map((v) => ({
        id: v.pizzeria_id,
        origem: v.origin,
        nome: nomeDa.get(v.pizzeria_id)?.name ?? "(loja removida)",
        slug: nomeDa.get(v.pizzeria_id)?.slug ?? null,
      })),
  }));
}

export async function historicoDaChave(db: Db, keyId: string, limite = 50) {
  const ops = ou<any[]>(
    await db
      .from("integration_operations")
      .select("id, operation, status, http_status, pizzeria_id, created_at")
      .eq("key_id", keyId)
      .order("created_at", { ascending: false })
      .limit(limite),
    "historico",
  );
  return (ops ?? []).map((o) => ({
    id: o.id,
    operacao: o.operation,
    situacao: o.status,
    http: o.http_status,
    lojaId: o.pizzeria_id,
    em: o.created_at,
  }));
}

/**
 * Teste de conexão SEM a chave em mãos (ela nunca volta para o navegador):
 * confere situação, validade, permissões e se a porta da API responde.
 */
export async function diagnosticoDaChave(
  db: Db,
  id: string,
  baseUrl: string,
  fetcher: typeof fetch = fetch,
) {
  const c = ou<any>(
    await db
      .from("integration_keys")
      .select("id, status, expires_at, scopes, all_stores, last_used_at")
      .eq("id", id)
      .maybeSingle(),
    "diagnostico",
  );
  if (!c) throw new Error("Chave não encontrada.");
  const lojas = ou<any[]>(
    await db.from("integration_key_stores").select("pizzeria_id").eq("key_id", id),
    "diagnostico",
  );
  const itens: { ok: boolean; texto: string }[] = [];
  itens.push({
    ok: c.status === "active",
    texto:
      c.status === "active"
        ? "Chave ativa."
        : `Chave ${c.status === "suspended" ? "suspensa" : "revogada"}.`,
  });
  const vencida = c.expires_at && new Date(c.expires_at).getTime() <= Date.now();
  itens.push({
    ok: !vencida,
    texto: c.expires_at
      ? vencida
        ? "Validade vencida."
        : `Válida até ${new Date(c.expires_at).toLocaleDateString("pt-BR")}.`
      : "Sem data de validade.",
  });
  itens.push({
    ok: (c.scopes ?? []).length > 0,
    texto: `${(c.scopes ?? []).length} permissão(ões).`,
  });
  itens.push({
    ok: c.all_stores || (lojas ?? []).length > 0 || (c.scopes ?? []).includes("accounts:create"),
    texto: c.all_stores
      ? "Vale para todas as lojas."
      : `${(lojas ?? []).length} loja(s) autorizada(s).`,
  });
  try {
    const r = await fetcher(`${baseUrl.replace(/\/+$/, "")}/api/integrations/muse/v1/ping`, {
      signal: AbortSignal.timeout(8000),
    });
    const j = (await r.json().catch(() => null)) as any;
    const ok = r.status === 401 && j?.erro?.codigo === "chave_invalida";
    itens.push({
      ok,
      texto: ok
        ? "A API do Muse está no ar e recusa quem não tem chave (correto)."
        : `A API respondeu de forma inesperada (HTTP ${r.status}).`,
    });
  } catch {
    itens.push({ ok: false, texto: "Não consegui alcançar a API pelo endereço público." });
  }
  const ok = itens.every((i) => i.ok);
  // Último uso é informação, não defeito: a chave pode estar certa e o Muse
  // ainda não ter sido configurado. Mas só uma chamada REAL dele prova a ligação.
  itens.push({
    ok: !!c.last_used_at,
    texto: c.last_used_at
      ? `Último uso pelo Muse: ${new Date(c.last_used_at).toLocaleString("pt-BR")}.`
      : "O Muse ainda não fez nenhuma chamada com esta chave.",
  });
  return { ok, museJaChamou: !!c.last_used_at, itens };
}
