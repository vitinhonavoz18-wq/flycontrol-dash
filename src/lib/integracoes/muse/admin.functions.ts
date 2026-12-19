/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Portas da tela "Integrações → Muse" (só administrador global).
 *
 * Cada função confere no SERVIDOR se quem chamou é administrador da
 * plataforma (`is_admin`) antes de tocar em qualquer chave. Esconder o menu
 * é só a placa da porta; a fechadura é esta conferência.
 *
 * A chave completa só sai em `emitirChaveMuse` e `trocarChaveMuse`, uma vez.
 * Nenhuma função devolve o resumo (hash) da chave.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  atualizarPermissoes,
  autorizarLoja,
  conferirConfig,
  diagnosticoDaChave,
  emitirChave,
  historicoDaChave,
  listarChaves,
  mudarSituacao,
  trocarChave,
} from "./admin.server";
import { enderecoPublicoDoPainel } from "./enderecoPublico";
import { PREFIXO_DA_API } from "./api.server";
import type { Db } from "./db";

const db = () => supabaseAdmin as unknown as Db;

async function exigirAdmin(supabase: any) {
  const { data, error } = await supabase.rpc("is_admin");
  if (error) throw new Error("Não foi possível verificar suas permissões.");
  if (!data) throw new Error("Esta área é restrita ao administrador da plataforma.");
}

const uuid = (v: unknown, o = "id") => {
  const s = String(v ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Error(`${o} inválido.`);
  return s;
};

export const painelMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await exigirAdmin(context.supabase);
    const base = enderecoPublicoDoPainel();
    return {
      baseUrl: `${base}${PREFIXO_DA_API}`,
      openapiUrl: `${base}${PREFIXO_DA_API}/openapi.json`,
      chaves: await listarChaves(db()),
    };
  });

export const emitirChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => conferirConfig(d))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    return emitirChave(db(), context.userId, data);
  });

export const trocarChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => ({ id: uuid(d?.id) }))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    return trocarChave(db(), context.userId, data.id);
  });

export const situacaoDaChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; acao: string }) => {
    if (!["suspender", "reativar", "revogar"].includes(d?.acao)) throw new Error("Ação inválida.");
    return { id: uuid(d.id), acao: d.acao as "suspender" | "reativar" | "revogar" };
  })
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    await mudarSituacao(db(), context.userId, data.id, data.acao);
    return { ok: true };
  });

export const permissoesDaChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: any) => ({ id: uuid(d?.id), cfg: conferirConfig({ ...d, lojas: [] }) }))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    await atualizarPermissoes(db(), data.id, data.cfg);
    return { ok: true };
  });

export const lojaDaChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; lojaId: string; autorizar: boolean }) => ({
    id: uuid(d?.id),
    lojaId: uuid(d?.lojaId, "loja"),
    autorizar: d?.autorizar === true,
  }))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    await autorizarLoja(db(), context.userId, data.id, data.lojaId, data.autorizar);
    return { ok: true };
  });

export const historicoDaChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => ({ id: uuid(d?.id) }))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    return historicoDaChave(db(), data.id, 50);
  });

export const testarChaveMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => ({ id: uuid(d?.id) }))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    return diagnosticoDaChave(db(), data.id, enderecoPublicoDoPainel());
  });

/** Busca de lojas para autorizar (o administrador escolhe; nada é por coincidência). */
export const buscarLojasParaMuse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { busca: string }) => ({
    busca: String(d?.busca ?? "")
      .trim()
      .slice(0, 80),
  }))
  .handler(async ({ data, context }) => {
    await exigirAdmin(context.supabase);
    if (data.busca.length < 2) return [];
    const termo = data.busca.replace(/[%_,()]/g, "");
    const { data: lojas, error } = await (supabaseAdmin as any)
      .from("pizzerias")
      .select("id, name, slug, city, status")
      .neq("status", "deleted")
      .or(`name.ilike.%${termo}%,slug.ilike.%${termo}%`)
      .order("name")
      .limit(20);
    if (error) throw new Error("Não foi possível buscar as lojas.");
    return (lojas ?? []).map((l: any) => ({
      id: l.id,
      nome: l.name,
      slug: l.slug,
      cidade: l.city,
      situacao: l.status,
    }));
  });
