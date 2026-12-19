/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Capa do cardápio pela integração Muse — a parte que fala com o armazém de
 * arquivos e com a internet.
 *
 * O arquivo vai para o MESMO lugar que o painel usa (gaveta `menu-images`,
 * pasta `hero`), com o mesmo tipo de endereço (link assinado de longa
 * duração) e o mesmo tempo de cache. Nenhum armazém novo.
 */
import {
  caminhoDaMidia,
  conferirArquivo,
  nomeDaMidia,
  PADRAO_MIDIA_ID,
  tipoDoMidiaId,
  LIMITE_VIDEO_BYTES,
  mb,
  type ArquivoConferido,
  type TipoDeMidia,
} from "./capa";

const GAVETA = "menu-images";
/** Mesma validade dos links gerados pelo painel (VideoUpload/ImageUpload). */
const VALIDADE_DO_LINK = 60 * 60 * 24 * 365 * 50;
const CACHE_UM_ANO = String(60 * 60 * 24 * 365);

/** O armazém de arquivos, do jeito que a capa precisa. Nos testes é falso. */
export type ArmazemDeMidia = {
  /** Guarda o arquivo. Se já existe (mesmo conteúdo, mesmo nome), tudo bem. */
  guardar: (caminho: string, bytes: Uint8Array, tipoConteudo: string) => Promise<void>;
  /** Endereço assinado do arquivo, ou null se ele não existe. */
  endereco: (caminho: string) => Promise<string | null>;
};

export function armazemDoSupabase(cliente: any): ArmazemDeMidia {
  const gaveta = () => cliente.storage.from(GAVETA);
  return {
    guardar: async (caminho, bytes, tipoConteudo) => {
      const { error } = await gaveta().upload(caminho, bytes, {
        contentType: tipoConteudo,
        upsert: false,
        cacheControl: CACHE_UM_ANO,
      });
      if (error && !/exist|duplicate/i.test(String(error.message ?? ""))) {
        throw new Error(`armazem: ${error.message}`);
      }
    },
    endereco: async (caminho) => {
      const { data, error } = await gaveta().createSignedUrl(caminho, VALIDADE_DO_LINK);
      if (error || !data?.signedUrl) return null;
      return data.signedUrl as string;
    },
  };
}

export async function resumoDosBytes(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Baixar de um endereço público
// ---------------------------------------------------------------------------

export type Baixado =
  { ok: true; bytes: Uint8Array } | { ok: false; codigo: string; mensagem: string };

/**
 * Só endereços https de domínios públicos. Bloqueia "localhost", números de
 * IP e nomes internos: o servidor não pode virar um entregador que busca
 * qualquer coisa a pedido de qualquer um.
 */
export function enderecoPermitido(texto: string): URL | null {
  let u: URL;
  try {
    u = new URL(texto);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".")) return null;
  if (/^\d+(\.\d+){3}$/.test(h) || h.startsWith("[") || h.includes(":")) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|intranet)$/.test(h)) return null;
  return u;
}

export async function baixarArquivo(
  texto: string,
  baixar: typeof fetch,
  limite = LIMITE_VIDEO_BYTES,
): Promise<Baixado> {
  const url = enderecoPermitido(texto);
  if (!url)
    return {
      ok: false,
      codigo: "url_invalida",
      mensagem: "Use um endereço https público (sem IP, localhost ou rede interna).",
    };
  let r: Response;
  try {
    r = await baixar(url.toString(), {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(25_000),
      headers: { Accept: "video/*,image/*" },
    });
  } catch {
    return {
      ok: false,
      codigo: "url_inacessivel",
      mensagem: "Não consegui baixar o arquivo desse endereço (sem resposta em 25 s).",
    };
  }
  if (r.url && !enderecoPermitido(r.url))
    return {
      ok: false,
      codigo: "url_invalida",
      mensagem: "O endereço redirecionou para um lugar não permitido.",
    };
  if (!r.ok)
    return {
      ok: false,
      codigo: "url_inacessivel",
      mensagem: `O endereço respondeu ${r.status} ao baixar o arquivo. Ele precisa ser público.`,
    };
  const declarado = Number(r.headers.get("content-length") ?? "");
  if (Number.isFinite(declarado) && declarado > limite)
    return {
      ok: false,
      codigo: "arquivo_grande_demais",
      mensagem: `Arquivo com ${mb(declarado)}; o limite é ${mb(limite)}.`,
    };
  // Lê aos pedaços e para assim que passar do limite — sem confiar no
  // tamanho declarado.
  const leitor = r.body?.getReader();
  if (!leitor)
    return { ok: false, codigo: "arquivo_vazio", mensagem: "O endereço não devolveu arquivo." };
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await leitor.cancel().catch(() => {});
      return {
        ok: false,
        codigo: "arquivo_grande_demais",
        mensagem: `Arquivo acima de ${mb(limite)}.`,
      };
    }
    partes.push(value);
  }
  const bytes = new Uint8Array(total);
  let p = 0;
  for (const parte of partes) {
    bytes.set(parte, p);
    p += parte.byteLength;
  }
  return { ok: true, bytes };
}

// ---------------------------------------------------------------------------
// Resolver o que o Muse mandou (midia_id ou url) num arquivo da loja
// ---------------------------------------------------------------------------

export type ErroDeCampo = { campo: string; codigo: string; mensagem: string };

export type MidiaPreparada = {
  campo: "video" | "imagem";
  tipo: TipoDeMidia;
  origem: "midia_id" | "url";
  caminho: string;
  midiaId: string;
  bytes?: Uint8Array;
  tipoConteudo?: string;
  tamanho?: number;
  duracaoSegundos?: number | null;
  /** Endereço assinado, quando o arquivo já está no armazém. */
  endereco: string | null;
};

/**
 * Confere uma mídia SEM gravar nada: a do `midia_id` precisa existir na
 * pasta DESTA loja; a da `url` é baixada e conferida aqui mesmo.
 */
export async function prepararMidia(
  campo: "video" | "imagem",
  entrada: any,
  lojaId: string,
  armazem: ArmazemDeMidia,
  baixar: typeof fetch,
): Promise<{ ok: true; midia: MidiaPreparada } | { ok: false; erro: ErroDeCampo }> {
  const esperado: TipoDeMidia = campo;
  const erro = (codigo: string, mensagem: string, sub = "") => ({
    ok: false as const,
    erro: { campo: sub ? `${campo}.${sub}` : campo, codigo, mensagem },
  });
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada))
    return erro("formato_invalido", "Envie um objeto com `midia_id` ou `url`.");
  const chaves = Object.keys(entrada);
  const estranhas = chaves.filter((k) => k !== "midia_id" && k !== "url");
  if (estranhas.length)
    return erro("campo_desconhecido", `Campo não aceito: ${estranhas.join(", ")}.`);
  const temId = typeof entrada.midia_id === "string";
  const temUrl = typeof entrada.url === "string";
  if (temId === temUrl)
    return erro("formato_invalido", "Envie exatamente um: `midia_id` (arquivo enviado) ou `url`.");

  if (temId) {
    const midiaId = entrada.midia_id.trim();
    if (!PADRAO_MIDIA_ID.test(midiaId))
      return erro(
        "midia_id_invalido",
        "`midia_id` inválido. Use o valor devolvido por enviarMidiaDaCapa.",
        "midia_id",
      );
    if (tipoDoMidiaId(midiaId) !== esperado)
      return erro(
        "tipo_trocado",
        esperado === "video"
          ? "Este campo espera um vídeo, e o `midia_id` é de imagem."
          : "Este campo espera uma imagem, e o `midia_id` é de vídeo.",
        "midia_id",
      );
    const caminho = caminhoDaMidia(lojaId, midiaId);
    const endereco = await armazem.endereco(caminho);
    if (!endereco)
      return erro(
        "midia_nao_encontrada",
        "Esse arquivo não foi enviado para esta loja. Envie com enviarMidiaDaCapa desta mesma loja.",
        "midia_id",
      );
    return {
      ok: true,
      midia: { campo, tipo: esperado, origem: "midia_id", caminho, midiaId, endereco },
    };
  }

  const baixado = await baixarArquivo(entrada.url.trim(), baixar);
  if (!baixado.ok) return erro(baixado.codigo, baixado.mensagem, "url");
  const conf: ArquivoConferido = conferirArquivo(baixado.bytes, esperado);
  if (!conf.ok) return erro(conf.codigo, conf.mensagem, "url");
  const midiaId = nomeDaMidia(await resumoDosBytes(baixado.bytes), conf.extensao);
  return {
    ok: true,
    midia: {
      campo,
      tipo: conf.tipo,
      origem: "url",
      caminho: caminhoDaMidia(lojaId, midiaId),
      midiaId,
      bytes: baixado.bytes,
      tipoConteudo: conf.tipoConteudo,
      tamanho: conf.bytes,
      duracaoSegundos: conf.duracaoSegundos,
      endereco: null,
    },
  };
}

/** Guarda (se veio de url) e devolve o endereço definitivo. */
export async function gravarMidia(m: MidiaPreparada, armazem: ArmazemDeMidia): Promise<string> {
  if (m.endereco) return m.endereco;
  await armazem.guardar(m.caminho, m.bytes!, m.tipoConteudo!);
  const endereco = await armazem.endereco(m.caminho);
  if (!endereco) throw new Error("armazem: arquivo gravado sem endereço");
  return endereco;
}
