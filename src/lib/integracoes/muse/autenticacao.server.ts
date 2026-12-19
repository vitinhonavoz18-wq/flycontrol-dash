/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Conferência da chave do Muse em TODA chamada.
 *
 * Ordem das conferências — a mesma do porteiro de prédio:
 *  1. tem crachá no formato certo?          (senão 401)
 *  2. o crachá existe e a foto bate?        (hash; senão 401)
 *  3. não foi cancelado, suspenso, vencido? (401/403)
 *  4. não está entrando rápido demais?      (429)
 *
 * A resposta para "chave não existe" e "chave errada" é a MESMA: quem tenta
 * adivinhar não descobre qual identificador é válido.
 */
import { chaveDoCabecalho, iguaisSemVazar, lerChave, resumoDaChave } from "./chave";
import { escoposValidos, type Escopo } from "./escopos";
import { ou, type Db } from "./db";

export type ChaveAutenticada = {
  id: string;
  keyId: string;
  label: string;
  escopos: Escopo[];
  todasAsLojas: boolean;
  incluirLojasCriadas: boolean;
  limitePorMinuto: number;
};

export type Recusa = { ok: false; status: number; codigo: string; mensagem: string };

const negada: Recusa = {
  ok: false,
  status: 401,
  codigo: "chave_invalida",
  mensagem: "Chave ausente ou inválida. Envie Authorization: Bearer <FLYDELIVERY_API_KEY>.",
};

export async function autenticar(
  db: Db,
  authorization: string | null,
  agora: Date = new Date(),
): Promise<{ ok: true; chave: ChaveAutenticada } | Recusa> {
  const lida = lerChave(chaveDoCabecalho(authorization));
  if (!lida) return negada;

  const linha = ou<Record<string, any> | null>(
    await db
      .from("integration_keys")
      .select(
        "id, key_id, key_hash, label, scopes, all_stores, include_created_stores, status, expires_at, rate_limit_per_minute",
      )
      .eq("key_id", lida.keyId)
      .maybeSingle(),
    "autenticar",
  );
  const hash = await resumoDaChave(lida.chave);
  // Compara mesmo quando a chave não existe, para o tempo de resposta não
  // denunciar quais identificadores são válidos.
  const confere = iguaisSemVazar(hash, String(linha?.key_hash ?? "0".repeat(64)));
  if (!linha || !confere) return negada;

  if (linha.status === "revoked") {
    return {
      ok: false,
      status: 401,
      codigo: "chave_revogada",
      mensagem: "Esta chave foi revogada. Peça uma nova ao administrador.",
    };
  }
  if (linha.status === "suspended") {
    return {
      ok: false,
      status: 403,
      codigo: "chave_suspensa",
      mensagem: "Esta chave está suspensa pelo administrador.",
    };
  }
  if (linha.expires_at && new Date(linha.expires_at).getTime() <= agora.getTime()) {
    return {
      ok: false,
      status: 401,
      codigo: "chave_expirada",
      mensagem: "Esta chave venceu. Peça uma nova ao administrador.",
    };
  }

  const { data: cabe, error } = await db.rpc("integration_take_hit", {
    p_key_id: linha.id,
    p_limit: Number(linha.rate_limit_per_minute) || 60,
  });
  if (error) throw new Error(`[autenticar] limite: ${error.message}`);
  if (cabe === false) {
    return {
      ok: false,
      status: 429,
      codigo: "limite_excedido",
      mensagem: `Limite de ${linha.rate_limit_per_minute} chamadas por minuto atingido. Aguarde e tente de novo.`,
    };
  }

  // Registro de último uso (falha aqui não derruba a chamada).
  await db
    .from("integration_keys")
    .update({ last_used_at: agora.toISOString() })
    .eq("id", linha.id);

  return {
    ok: true,
    chave: {
      id: String(linha.id),
      keyId: String(linha.key_id),
      label: String(linha.label ?? ""),
      escopos: escoposValidos(linha.scopes),
      todasAsLojas: linha.all_stores === true,
      incluirLojasCriadas: linha.include_created_stores !== false,
      limitePorMinuto: Number(linha.rate_limit_per_minute) || 60,
    },
  };
}

export type LojaAutorizada = Record<string, any> & {
  id: string;
  name: string;
  slug: string;
};

const COLUNAS_DA_LOJA =
  "id, name, slug, status, owner_id, public_url, sync_endpoint, api_key, provision_status, subscription_status, phone, address, city, neighborhood, description, logo_url, hero_image_url, hero_media_type, hero_video_url, primary_color, secondary_color, opening_hours, delivery_enabled, pickup_enabled, min_order_value, average_delivery_time, instagram_url, business_type, updated_at, site_settings";

/**
 * A loja existe E esta chave pode mexer nela? Senão, `null` — e a API
 * responde "não encontrada", igual para loja inexistente e loja de outro.
 */
export async function lojaAutorizada(
  db: Db,
  chave: ChaveAutenticada,
  lojaId: string,
): Promise<LojaAutorizada | null> {
  if (!/^[0-9a-f-]{36}$/i.test(String(lojaId ?? ""))) return null;
  if (!chave.todasAsLojas) {
    const vinculo = ou<unknown>(
      await db
        .from("integration_key_stores")
        .select("pizzeria_id")
        .eq("key_id", chave.id)
        .eq("pizzeria_id", lojaId)
        .maybeSingle(),
      "lojaAutorizada",
    );
    if (!vinculo) return null;
  }
  const loja = ou<LojaAutorizada | null>(
    await db.from("pizzerias").select(COLUNAS_DA_LOJA).eq("id", lojaId).maybeSingle(),
    "lojaAutorizada",
  );
  if (!loja || loja.status === "deleted") return null;
  return loja;
}

/** Ids das lojas autorizadas (quando a chave não vale para todas). */
export async function idsAutorizados(db: Db, chave: ChaveAutenticada): Promise<string[]> {
  const linhas = ou<{ pizzeria_id: string }[]>(
    await db.from("integration_key_stores").select("pizzeria_id").eq("key_id", chave.id),
    "idsAutorizados",
  );
  return (linhas ?? []).map((l) => l.pizzeria_id);
}

export { COLUNAS_DA_LOJA };
