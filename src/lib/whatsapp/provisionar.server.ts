import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  configurarWebhook,
  garantirInstanciaDaLoja,
  listarInstancias,
  limiteDeInstancias,
  statusInstancia,
  tokenNaoReconhecido,
  traduzirStatusInstancia,
  configUazapi,
} from "./uazapi";

/**
 * Preparar (ou re-preparar) o aparelho de WhatsApp de uma loja no servidor
 * ATUAL da UAZAPI.
 *
 * POR QUE EXISTE
 *
 * Em dezembro de 2026 a plataforma trocou de servidor da UAZAPI (nova
 * assinatura). Cada loja tinha guardado no banco o token do aparelho no
 * servidor antigo — e o servidor novo não reconhece esses tokens. É como
 * mudar o restaurante de endereço: as chaves velhas continuam no chaveiro,
 * mas não abrem a porta nova.
 *
 * Este módulo é o chaveiro novo: confere se o token guardado abre a porta do
 * servidor atual e, se não abrir, providencia a chave nova (aparelho novo,
 * aviso de mensagem apontado para o fluxo da loja), sem apagar histórico,
 * conversas, pedidos ou clientes. O que sobra para o lojista é só ler o QR
 * Code — isso ninguém pode fazer por ele.
 *
 * Serve à tela do lojista (um aparelho por vez) e à migração em lote do
 * suporte (todos de uma vez). Rodar de novo não cria duplicata: o aparelho é
 * procurado pela identificação da loja antes de ser criado.
 */

const PROVEDOR = "uazapi";

/* As tabelas envolvidas ainda não constam do arquivo de tipos gerado. */
/* eslint-disable @typescript-eslint/no-explicit-any */
const db = (tabela: string): any => (supabaseAdmin as any).from(tabela);

async function enderecoDoFluxo(tenantId: string): Promise<string | null> {
  const { data } = await db("crm_n8n_links")
    .select("inbound_webhook_url")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const url = (data?.inbound_webhook_url as string | undefined)?.trim();
  return url || null;
}

async function gravarFicha(tenantId: string, campos: Record<string, unknown>) {
  await db("marketing_whatsapp_instances").upsert(
    { tenant_id: tenantId, provider: PROVEDOR, ...campos, updated_at: new Date().toISOString() },
    { onConflict: "tenant_id,provider" },
  );
}

export type ResultadoPreparo =
  | {
      ok: true;
      token: string;
      /** true quando o aparelho foi criado/reaproveitado agora no servidor atual. */
      trocouDeServidor: boolean;
      reaproveitada: boolean;
      avisoConfigurado: boolean;
      semFluxo: boolean;
    }
  | { ok: false; erro: string };

/**
 * Garante o aparelho da loja no servidor atual e devolve o token válido.
 *
 * `tokenAtual` é o que está no cofre (pode ser de outro servidor, ou nada).
 */
export async function prepararAparelhoDaLoja(
  tenantId: string,
  tokenAtual: string | null,
): Promise<ResultadoPreparo> {
  if (!configUazapi()) {
    return {
      ok: false,
      erro: "A integração com o WhatsApp ainda não foi configurada neste ambiente.",
    };
  }

  // O token guardado ainda vale neste servidor? Então não há nada a trocar.
  if (tokenAtual) {
    const s = await statusInstancia(tokenAtual);
    if (s.ok) {
      return {
        ok: true,
        token: tokenAtual,
        trocouDeServidor: false,
        reaproveitada: true,
        avisoConfigurado: false,
        semFluxo: false,
      };
    }
    // Qualquer erro que NÃO seja "não conheço este token" (servidor fora do
    // ar, lentidão) não pode disparar a criação de um aparelho novo: seria
    // trocar a fechadura porque a campainha não tocou.
    if (!tokenNaoReconhecido(s)) return { ok: false, erro: s.erro };
  }

  const { data: loja } = await db("pizzerias").select("slug").eq("id", tenantId).maybeSingle();
  const nome = `flycontrol-${(loja?.slug || tenantId).toString().slice(0, 40)}`;

  const g = await garantirInstanciaDaLoja(nome, tenantId);
  if (!g.ok) return { ok: false, erro: g.erro };

  const agora = new Date().toISOString();
  const { error: erroCofre } = await db("whatsapp_instance_secrets").upsert(
    { tenant_id: tenantId, provider: PROVEDOR, instance_token: g.dados.token, updated_at: agora },
    { onConflict: "tenant_id,provider" },
  );
  if (erroCofre) return { ok: false, erro: "Não conseguimos guardar a credencial do aparelho." };

  await gravarFicha(tenantId, {
    external_instance_id: g.dados.id,
    instance_name: g.dados.nome,
    status: "disconnected",
    // O aviso apontado no servidor antigo não vale no novo: precisa refazer.
    webhook_configured_at: null,
    disconnected_at: agora,
    status_message: "Aguardando leitura do QR Code no novo servidor.",
  });

  // Aponta o aviso de "chegou mensagem" ANTES do QR Code, para nenhuma
  // mensagem chegar num aparelho sem destino.
  const url = await enderecoDoFluxo(tenantId);
  let avisoConfigurado = false;
  if (url) {
    const w = await configurarWebhook(g.dados.token, url);
    if (w.ok) {
      await gravarFicha(tenantId, { webhook_configured_at: new Date().toISOString() });
      avisoConfigurado = true;
    }
  }

  return {
    ok: true,
    token: g.dados.token,
    trocouDeServidor: true,
    reaproveitada: g.dados.reaproveitada,
    avisoConfigurado,
    semFluxo: !url,
  };
}

// ---------------------------------------------------------------------------
// Visão geral (saúde) e migração em lote — usadas pela porta de suporte
// ---------------------------------------------------------------------------

export type SaudeWhatsApp = {
  configurado: boolean;
  servidor: string | null;
  servidorNoAr: boolean;
  chaveAdminValida: boolean;
  instancias: number;
  limite: number;
  pertoDoLimite: boolean;
  conectadas: number;
  desconectadas: number;
  lojasComAparelho: number;
  /** Lojas cujo token guardado não pertence ao servidor atual (precisam migrar). */
  lojasForaDoServidor: number;
  /** Aparelhos no servidor sem loja correspondente no banco (sobras). */
  aparelhosSemLoja: number;
  erro: string | null;
};

type LinhaCofre = { tenant_id: string; instance_token: string };

async function lerCofre(): Promise<LinhaCofre[]> {
  const { data } = await db("whatsapp_instance_secrets")
    .select("tenant_id, instance_token")
    .eq("provider", PROVEDOR);
  return (data as LinhaCofre[] | null) ?? [];
}

export async function saudeDoWhatsApp(): Promise<SaudeWhatsApp> {
  const cfg = configUazapi();
  const base: SaudeWhatsApp = {
    configurado: Boolean(cfg),
    servidor: cfg ? new URL(cfg.baseUrl).host : null,
    servidorNoAr: false,
    chaveAdminValida: false,
    instancias: 0,
    limite: limiteDeInstancias(),
    pertoDoLimite: false,
    conectadas: 0,
    desconectadas: 0,
    lojasComAparelho: 0,
    lojasForaDoServidor: 0,
    aparelhosSemLoja: 0,
    erro: null,
  };
  if (!cfg) return { ...base, erro: "nao_configurado" };

  const lista = await listarInstancias();
  if (!lista.ok) {
    // 401 = servidor respondeu, mas recusou a chave. Qualquer outra falha =
    // servidor fora do ar ou inalcançável.
    const recusou = lista.status === 401 || lista.status === 403;
    return {
      ...base,
      servidorNoAr: recusou,
      erro: recusou ? "chave_admin_recusada" : "servidor_indisponivel",
    };
  }

  const cofre = await lerCofre();
  const tokensDoServidor = new Set(lista.dados.map((i) => i.token).filter(Boolean));
  const lojas = new Set(cofre.map((c) => c.tenant_id));
  const conectadas = lista.dados.filter(
    (i) => traduzirStatusInstancia(i.status) === "connected",
  ).length;

  return {
    ...base,
    servidorNoAr: true,
    chaveAdminValida: true,
    instancias: lista.dados.length,
    pertoDoLimite: lista.dados.length >= Math.floor(base.limite * 0.9),
    conectadas,
    desconectadas: lista.dados.length - conectadas,
    lojasComAparelho: cofre.length,
    lojasForaDoServidor: cofre.filter((c) => !tokensDoServidor.has(c.instance_token)).length,
    aparelhosSemLoja: lista.dados.filter((i) => !i.adminField01 || !lojas.has(i.adminField01))
      .length,
  };
}

export type ItemMigracao = {
  tenantId: string;
  loja: string | null;
  situacao: "ja_no_servidor_atual" | "migrar" | "migrada" | "reaproveitada" | "falhou";
  avisoConfigurado?: boolean;
  semFluxo?: boolean;
  erro?: string;
};

/**
 * Passa todas as lojas para o servidor atual.
 *
 * Com `aplicar: false` só mostra o que faria (ensaio). Nunca devolve token.
 * Uma loja por vez, de propósito: a UAZAPI não precisa receber 50 criações no
 * mesmo segundo, e uma falha numa loja não derruba as outras.
 */
export async function migrarLojasParaServidorAtual(aplicar: boolean): Promise<{
  ok: boolean;
  erro?: string;
  itens: ItemMigracao[];
}> {
  const lista = await listarInstancias();
  if (!lista.ok) return { ok: false, erro: lista.erro, itens: [] };

  const tokensDoServidor = new Set(lista.dados.map((i) => i.token).filter(Boolean));
  const cofre = await lerCofre();

  const { data: nomes } = await db("pizzerias")
    .select("id, name")
    .in(
      "id",
      cofre.map((c) => c.tenant_id),
    );
  const nomePorId = new Map(
    ((nomes as { id: string; name: string }[] | null) ?? []).map((n) => [n.id, n.name]),
  );

  const itens: ItemMigracao[] = [];
  for (const c of cofre) {
    const loja = nomePorId.get(c.tenant_id) ?? null;
    if (tokensDoServidor.has(c.instance_token)) {
      itens.push({ tenantId: c.tenant_id, loja, situacao: "ja_no_servidor_atual" });
      continue;
    }
    if (!aplicar) {
      itens.push({ tenantId: c.tenant_id, loja, situacao: "migrar" });
      continue;
    }
    const r = await prepararAparelhoDaLoja(c.tenant_id, c.instance_token);
    if (!r.ok) {
      itens.push({ tenantId: c.tenant_id, loja, situacao: "falhou", erro: r.erro });
      continue;
    }
    itens.push({
      tenantId: c.tenant_id,
      loja,
      situacao: r.reaproveitada ? "reaproveitada" : "migrada",
      avisoConfigurado: r.avisoConfigurado,
      semFluxo: r.semFluxo,
    });
  }
  return { ok: true, itens };
}
