/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Capa do cardápio (o "hero": a imagem ou o vídeo atrás do nome da loja)
 * pela integração Muse — a parte que não depende de banco nem de rede.
 *
 * É a MESMA capa da aba "Capa do Cardápio" de Minha Loja: as colunas
 * `hero_media_type`, `hero_video_url` e `hero_image_url` da tabela
 * `pizzerias`, os arquivos na gaveta `menu-images/hero` e a mesma ficha da
 * loja enviada ao SiteCreatorFly. Aqui ficam só as regras: que arquivo
 * serve, como ler o estado atual e como conferir o que o site gravou.
 */
import { paraEnderecoComCache } from "@/lib/midia/enderecoComCache";

/** Mesmos limites do painel (VideoUpload e ImageUpload). */
export const LIMITE_VIDEO_BYTES = 25 * 1024 * 1024;
export const LIMITE_IMAGEM_BYTES = 10 * 1024 * 1024;
/**
 * Vídeo de capa roda em repetição atrás do nome da loja. Acima de um minuto
 * só pesa no celular do cliente; quando a duração dá para ler no arquivo
 * (MP4), passa disso é recusado.
 */
export const LIMITE_VIDEO_SEGUNDOS = 60;

export type TipoDeMidia = "video" | "imagem";

export const FORMATOS: Record<string, { tipo: TipoDeMidia; extensao: string }> = {
  "video/mp4": { tipo: "video", extensao: "mp4" },
  "video/webm": { tipo: "video", extensao: "webm" },
  "image/jpeg": { tipo: "imagem", extensao: "jpg" },
  "image/png": { tipo: "imagem", extensao: "png" },
  "image/webp": { tipo: "imagem", extensao: "webp" },
};

export const LISTA_DE_FORMATOS = "MP4 ou WEBM (vídeo); JPEG, PNG ou WEBP (imagem)";

/**
 * O formato verdadeiro do arquivo, lido nos primeiros bytes — não no nome
 * nem no que o remetente declarou. É como conferir o rótulo E o conteúdo da
 * garrafa: um arquivo chamado ".mp4" que na verdade é uma página da internet
 * não passa.
 */
export function formatoPeloConteudo(b: Uint8Array): string | null {
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b.length >= 12 && ascii(4, 4) === "ftyp") {
    const marca = ascii(8, 4);
    // "qt  " é o formato da Apple (MOV): muitos navegadores não tocam.
    return marca === "qt  " ? "video/quicktime" : "video/mp4";
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return "video/webm";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(1, 3) === "PNG") return "image/png";
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

/**
 * Duração de um MP4, lida da "ficha técnica" interna do arquivo (a caixa
 * `mvhd`). Devolve null quando não dá para ler — aí a duração não é
 * conferida, e a resposta diz isso.
 */
export function duracaoDoMp4(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const procurar = (inicio: number, fim: number, nome: string): [number, number] | null => {
    let p = inicio;
    while (p + 8 <= fim) {
      let tam = dv.getUint32(p);
      let cab = 8;
      if (tam === 1) {
        if (p + 16 > fim) return null;
        tam = Number(dv.getBigUint64(p + 8));
        cab = 16;
      } else if (tam === 0) tam = fim - p;
      if (tam < cab) return null;
      const tipo = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      if (tipo === nome) return [p + cab, Math.min(p + tam, fim)];
      p += tam;
    }
    return null;
  };
  try {
    const moov = procurar(0, b.length, "moov");
    if (!moov) return null;
    const mvhd = procurar(moov[0], moov[1], "mvhd");
    if (!mvhd) return null;
    const p = mvhd[0];
    const versao = b[p];
    const escala = versao === 1 ? dv.getUint32(p + 20) : dv.getUint32(p + 12);
    const dur = versao === 1 ? Number(dv.getBigUint64(p + 24)) : dv.getUint32(p + 16);
    if (!escala) return null;
    return Math.round((dur / escala) * 10) / 10;
  } catch {
    return null;
  }
}

export type ArquivoConferido =
  | {
      ok: true;
      tipo: TipoDeMidia;
      tipoConteudo: string;
      extensao: string;
      bytes: number;
      duracaoSegundos: number | null;
    }
  | { ok: false; codigo: string; mensagem: string };

/**
 * Confere um arquivo de capa: formato real, tamanho e (no MP4) duração.
 * `esperado` amarra o arquivo ao lugar: o campo `video` só aceita vídeo.
 */
export function conferirArquivo(bytes: Uint8Array, esperado?: TipoDeMidia): ArquivoConferido {
  if (!bytes.length)
    return { ok: false, codigo: "arquivo_vazio", mensagem: "O arquivo veio vazio." };
  const real = formatoPeloConteudo(bytes);
  if (real === "video/quicktime")
    return {
      ok: false,
      codigo: "formato_invalido",
      mensagem:
        "Vídeo MOV (formato da Apple) não toca em todos os celulares. Converta para MP4 (H.264) ou WEBM.",
    };
  const fmt = real ? FORMATOS[real] : undefined;
  if (!real || !fmt)
    return {
      ok: false,
      codigo: "formato_invalido",
      mensagem: `Formato não reconhecido. Use ${LISTA_DE_FORMATOS}.`,
    };
  if (esperado && fmt.tipo !== esperado)
    return {
      ok: false,
      codigo: "tipo_trocado",
      mensagem:
        esperado === "video"
          ? "Este campo espera um vídeo (MP4 ou WEBM), mas o arquivo é uma imagem."
          : "Este campo espera uma imagem (JPEG, PNG ou WEBP), mas o arquivo é um vídeo.",
    };
  const limite = fmt.tipo === "video" ? LIMITE_VIDEO_BYTES : LIMITE_IMAGEM_BYTES;
  if (bytes.length > limite)
    return {
      ok: false,
      codigo: "arquivo_grande_demais",
      mensagem: `${fmt.tipo === "video" ? "Vídeo" : "Imagem"} com ${mb(bytes.length)}; o limite é ${mb(limite)}.`,
    };
  const duracao = real === "video/mp4" ? duracaoDoMp4(bytes) : null;
  if (duracao !== null && duracao > LIMITE_VIDEO_SEGUNDOS)
    return {
      ok: false,
      codigo: "video_longo_demais",
      mensagem: `Vídeo com ${duracao}s; o limite da capa é ${LIMITE_VIDEO_SEGUNDOS}s.`,
    };
  return {
    ok: true,
    tipo: fmt.tipo,
    tipoConteudo: real,
    extensao: fmt.extensao,
    bytes: bytes.length,
    duracaoSegundos: duracao,
  };
}

export function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/**
 * Nome do arquivo guardado. Sai do próprio conteúdo (o "resumo" SHA-256):
 * o mesmo vídeo enviado duas vezes cai no mesmo nome e não vira duas cópias.
 * Fica numa pasta da loja dentro da pasta `hero`, a mesma do painel.
 */
export function nomeDaMidia(resumoHex: string, extensao: string): string {
  return `muse-${resumoHex.slice(0, 32)}.${extensao}`;
}

/** `midia_id` aceito: só o formato que nós mesmos geramos. */
export const PADRAO_MIDIA_ID = /^muse-[0-9a-f]{32}\.(mp4|webm|jpg|png|webp)$/;

export function caminhoDaMidia(lojaId: string, midiaId: string): string {
  return `hero/${lojaId}/${midiaId}`;
}

export function tipoDoMidiaId(midiaId: string): TipoDeMidia {
  return /\.(mp4|webm)$/.test(midiaId) ? "video" : "imagem";
}

/** O estado da capa, como a integração mostra (sem chave nem segredo). */
export function capaParaApi(l: Record<string, any>) {
  const video = l.hero_media_type === "video";
  const tipo = video
    ? l.hero_video_url
      ? "video"
      : "nenhum"
    : l.hero_image_url
      ? "imagem"
      : "nenhum";
  // Programação por horário (aba Capa → "Programar capas"): quando ligada,
  // em certos horários o site mostra outra capa. A capa daqui continua sendo
  // a PADRÃO, usada fora desses horários.
  const prog = l.site_settings?.hero_schedule;
  const temProgramacao = !!prog && prog.modo === "programado" && prog.automacaoLigada === true;
  return {
    tipo,
    video_url: publico(l.hero_video_url),
    imagem_url: publico(l.hero_image_url),
    observacao_imagem: video
      ? "Com vídeo, a imagem aparece enquanto o vídeo carrega (e se o celular bloquear o vídeo)."
      : null,
    programacao_ativa: temProgramacao,
    versao: l.updated_at ?? null,
  };
}

/** O endereço que o cliente final recebe (o mesmo que vai para o site). */
export function publico(url: unknown): string | null {
  return typeof url === "string" && url ? paraEnderecoComCache(url) : null;
}

export type ConferenciaDaCapa = {
  nivel: "completa" | "indisponivel";
  divergencias: string[];
  observacao?: string;
};

/**
 * Confere a capa que o SiteCreatorFly DIZ ter gravado (ele devolve a ficha da
 * loja depois de gravar) contra a do painel.
 */
export function conferirCapaNoSite(
  painel: Record<string, any>,
  site: Record<string, any> | null | undefined,
): ConferenciaDaCapa {
  if (!site || typeof site !== "object" || !("hero_media_type" in site))
    return {
      nivel: "indisponivel",
      divergencias: [],
      observacao: "O site não devolveu a ficha da loja para conferir a capa.",
    };
  const divergencias: string[] = [];
  const esperadoTipo = painel.hero_media_type ?? "image";
  if ((site.hero_media_type ?? "image") !== esperadoTipo)
    divergencias.push(`No site o tipo da capa está "${site.hero_media_type}".`);
  const campos: [string, string][] = [
    ["hero_video_url", "vídeo"],
    ["hero_image_url", "imagem"],
  ];
  for (const [c, nome] of campos) {
    const noSite = typeof site[c] === "string" && site[c] ? site[c] : null;
    if (noSite !== publico(painel[c]))
      divergencias.push(`No site o endereço da ${nome} da capa é outro.`);
  }
  return { nivel: "completa", divergencias };
}
