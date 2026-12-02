/**
 * A conversa direta entre o FlyControl e a UAZAPI.
 *
 * POR QUE O FLYCONTROL PASSOU A FALAR DIRETO COM A UAZAPI
 *
 * Quem entrega e recebe as mensagens continua sendo o n8n. Isso não mudou.
 *
 * O que mudou foi o LIGAR o aparelho. Um QR Code do WhatsApp vive poucos
 * segundos e precisa ser trocado na cara do lojista enquanto ele aponta o
 * celular. Passar essa figurinha por um intermediário a cada renovação seria
 * como pedir a senha do cofre por carta: quando a carta chega, a senha já
 * mudou.
 *
 * Então a divisão é esta, e vale a pena decorar:
 *
 *   LIGAR O APARELHO (QR Code, status, desligar)  →  FlyControl ↔ UAZAPI
 *   AS MENSAGENS DO DIA A DIA (entra e sai)       →  UAZAPI ↔ n8n ↔ FlyControl
 *
 * O ENDEREÇO E A CHAVE DE ADMINISTRADOR vêm SEMPRE do ambiente do servidor —
 * nunca do banco, nunca do navegador. Chave no navegador é chave de casa
 * pendurada do lado de fora da porta.
 *
 * Referência do contrato da UAZAPI usada aqui (v2):
 *   POST /instance/create      (cabeçalho `admintoken`)
 *   POST /instance/connect     (cabeçalho `token`)  → devolve qrcode/paircode
 *   GET  /instance/status      (cabeçalho `token`)
 *   POST /instance/disconnect  (cabeçalho `token`)
 *   POST /webhook              (cabeçalho `token`)
 *   POST /send/text            (cabeçalho `token`)
 *   POST /message/download     (cabeçalho `token`)  → endereço do arquivo
 */

/** Quanto tempo esperar a UAZAPI antes de desistir de uma chamada. */
const TEMPO_LIMITE_MS = 15_000;

export type ConfigUazapi = { baseUrl: string; adminToken: string };

/**
 * Lê a configuração do ambiente.
 *
 * Devolve `null` em vez de explodir quando falta configuração: a tela precisa
 * dizer "a integração ainda não foi configurada" em português, e não mostrar
 * um erro de programador para o dono do restaurante.
 */
export function configUazapi(): ConfigUazapi | null {
  const baseUrl = (process.env.UAZAPI_BASE_URL || "").trim().replace(/\/+$/, "");
  const adminToken = (process.env.UAZAPI_ADMIN_TOKEN || "").trim();
  if (!baseUrl || !adminToken) return null;
  return { baseUrl, adminToken };
}

export type RespostaUazapi<T> =
  { ok: true; dados: T } | { ok: false; erro: string; status?: number; podeTentarDeNovo: boolean };

async function chamar<T>(
  caminho: string,
  opcoes: {
    metodo?: "GET" | "POST" | "DELETE";
    token?: string;
    adminToken?: string;
    corpo?: Record<string, unknown>;
    /** Converter um áudio longo para MP3 demora mais que um pedido comum. */
    tempoLimiteMs?: number;
  } = {},
): Promise<RespostaUazapi<T>> {
  const cfg = configUazapi();
  if (!cfg) {
    return {
      ok: false,
      erro: "A integração com o WhatsApp ainda não foi configurada neste ambiente.",
      podeTentarDeNovo: false,
    };
  }

  const cabecalhos: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  // A UAZAPI usa DOIS cabeçalhos diferentes: `admintoken` para criar aparelho
  // (coisa de dono da conta) e `token` para mexer num aparelho específico.
  // Mandar o de administrador onde bastava o do aparelho é dar a chave mestra
  // do prédio para quem só precisava entrar na própria sala.
  if (opcoes.adminToken) cabecalhos.admintoken = opcoes.adminToken;
  if (opcoes.token) cabecalhos.token = opcoes.token;

  // Sem um limite de tempo, uma UAZAPI lenta prenderia o pedido do lojista até
  // a tela dele desistir sozinha, sem explicação nenhuma.
  const cancelar = AbortSignal.timeout(opcoes.tempoLimiteMs ?? TEMPO_LIMITE_MS);

  try {
    const r = await fetch(`${cfg.baseUrl}${caminho}`, {
      method: opcoes.metodo ?? "POST",
      headers: cabecalhos,
      body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined,
      signal: cancelar,
    });

    const texto = await r.text();
    let json: unknown = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = null;
    }

    if (!r.ok) {
      // 4xx é problema do pedido (aparelho errado, token vencido) e repetir
      // não adianta. 5xx e 429 merecem nova tentativa.
      return {
        ok: false,
        erro: mensagemDeErro(json, r.status),
        status: r.status,
        podeTentarDeNovo: r.status >= 500 || r.status === 429,
      };
    }

    return { ok: true, dados: (json ?? {}) as T };
  } catch (e) {
    const abortou = e instanceof Error && e.name === "TimeoutError";
    return {
      ok: false,
      erro: abortou
        ? "O WhatsApp demorou demais para responder. Tente de novo."
        : "Não conseguimos falar com o WhatsApp agora.",
      podeTentarDeNovo: true,
    };
  }
}

function mensagemDeErro(json: unknown, status: number): string {
  const c = (json ?? {}) as Record<string, unknown>;
  const bruto = [c.error, c.message, c.response].find((v) => typeof v === "string" && v.trim());
  if (typeof bruto === "string") return bruto.slice(0, 200);
  if (status === 401 || status === 403) return "O WhatsApp recusou a autorização.";
  if (status === 404) return "Aparelho não encontrado no WhatsApp.";
  return `O WhatsApp respondeu ${status}.`;
}

// ---------------------------------------------------------------------------
// O que a UAZAPI devolve, nas partes que usamos
// ---------------------------------------------------------------------------

export type InstanciaUazapi = {
  id?: string;
  token?: string;
  status?: string;
  /** A figurinha do QR Code, já em base64 pronta para virar imagem na tela. */
  qrcode?: string;
  /** O código de 8 letras, alternativa a apontar a câmera. */
  paircode?: string;
  name?: string;
  profileName?: string;
  owner?: string;
  lastDisconnect?: string;
  lastDisconnectReason?: string;
};

/**
 * Quantos aparelhos a assinatura da UAZAPI comporta.
 *
 * Vem do ambiente (`UAZAPI_MAX_INSTANCES`) porque muda quando o plano muda;
 * sem ele, vale o plano contratado em dezembro de 2026: 100 aparelhos.
 */
export function limiteDeInstancias(): number {
  const n = Number.parseInt((process.env.UAZAPI_MAX_INSTANCES || "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 100;
}

/**
 * "Este token não é deste servidor."
 *
 * Acontece quando trocamos de servidor da UAZAPI: o token guardado no banco
 * foi emitido pelo servidor antigo, e o novo nunca ouviu falar dele. É a chave
 * do apartamento antigo — não está quebrada, só não abre a porta nova.
 */
export function tokenNaoReconhecido(r: RespostaUazapi<unknown>): boolean {
  return !r.ok && r.status === 401;
}

export type InstanciaDaConta = InstanciaUazapi & { adminField01?: string };

/** Todos os aparelhos da conta. Só o servidor chama: exige a chave de administrador. */
export async function listarInstancias(): Promise<RespostaUazapi<InstanciaDaConta[]>> {
  const cfg = configUazapi();
  if (!cfg) {
    return {
      ok: false,
      erro: "A integração com o WhatsApp ainda não foi configurada neste ambiente.",
      podeTentarDeNovo: false,
    };
  }
  const r = await chamar<unknown>("/instance/all", { metodo: "GET", adminToken: cfg.adminToken });
  if (!r.ok) return r;
  return { ok: true, dados: Array.isArray(r.dados) ? (r.dados as InstanciaDaConta[]) : [] };
}

/**
 * Garante que a loja tenha UM aparelho no servidor atual — e só um.
 *
 * Antes de criar, procura na conta um aparelho já marcado com a identificação
 * da loja (`adminField01`). Se achar, reaproveita. É o que impede duplicata
 * quando a criação é pedida duas vezes (clique duplo, migração rodada de
 * novo, ou a resposta da UAZAPI que se perdeu no caminho): é o caderno de
 * reservas que confere se o nome já está lá antes de escrever de novo.
 *
 * Também respeita o limite da assinatura, para a 101ª loja receber uma
 * mensagem clara em vez de um erro genérico do fornecedor.
 */
export async function garantirInstanciaDaLoja(
  nome: string,
  tenantId: string,
): Promise<
  RespostaUazapi<{ token: string; id: string | null; nome: string; reaproveitada: boolean }>
> {
  const lista = await listarInstancias();
  if (!lista.ok) return lista;

  const existente = lista.dados.find((i) => i.adminField01 === tenantId && i.token);
  if (existente?.token) {
    return {
      ok: true,
      dados: {
        token: existente.token,
        id: existente.id ?? null,
        nome: existente.name ?? nome,
        reaproveitada: true,
      },
    };
  }

  if (lista.dados.length >= limiteDeInstancias()) {
    return {
      ok: false,
      erro: "O limite de aparelhos de WhatsApp da plataforma foi atingido. Fale com o suporte.",
      podeTentarDeNovo: false,
    };
  }

  const criada = await criarInstancia(nome, tenantId);
  if (!criada.ok) return criada;
  const token = criada.dados.token ?? criada.dados.instance?.token;
  if (!token) {
    return {
      ok: false,
      erro: "O WhatsApp não devolveu a credencial do aparelho.",
      podeTentarDeNovo: true,
    };
  }
  return {
    ok: true,
    dados: { token, id: criada.dados.instance?.id ?? null, nome, reaproveitada: false },
  };
}

/** Cria o aparelho na UAZAPI. Só precisa acontecer UMA vez por restaurante. */
export async function criarInstancia(
  nome: string,
  identificacaoDaLoja: string,
): Promise<RespostaUazapi<{ token?: string; instance?: InstanciaUazapi }>> {
  const cfg = configUazapi();
  if (!cfg) {
    return {
      ok: false,
      erro: "A integração com o WhatsApp ainda não foi configurada neste ambiente.",
      podeTentarDeNovo: false,
    };
  }
  return chamar("/instance/create", {
    adminToken: cfg.adminToken,
    corpo: {
      name: nome,
      systemName: "flycontrol",
      // Guardamos a identificação da loja junto do aparelho lá na UAZAPI. É o
      // que permite descobrir de quem é um aparelho olhando só o painel deles.
      adminField01: identificacaoDaLoja,
    },
  });
}

/**
 * Pede o QR Code (ou o código de pareamento).
 *
 * Com `telefone`, a UAZAPI devolve um CÓDIGO de 8 letras para digitar no
 * aparelho. Sem ele, devolve o QR Code para apontar a câmera. Os dois
 * caminhos existem porque nem todo mundo consegue apontar a câmera de um
 * celular para a tela do próprio computador.
 */
export async function conectarInstancia(
  token: string,
  telefone?: string,
): Promise<
  RespostaUazapi<{ connected?: boolean; loggedIn?: boolean; instance?: InstanciaUazapi }>
> {
  return chamar("/instance/connect", {
    token,
    corpo: telefone ? { phone: telefone.replace(/\D/g, "") } : {},
  });
}

export async function statusInstancia(token: string): Promise<
  RespostaUazapi<{
    instance?: InstanciaUazapi;
    status?: { connected?: boolean; loggedIn?: boolean; jid?: unknown };
  }>
> {
  return chamar("/instance/status", { metodo: "GET", token });
}

export async function desconectarInstancia(
  token: string,
): Promise<RespostaUazapi<{ instance?: InstanciaUazapi; response?: string }>> {
  return chamar("/instance/disconnect", { token });
}

/**
 * Aponta o aviso de "chegou mensagem" para o fluxo daquela loja.
 *
 * É ISTO que faz o religamento ser mesmo sozinho: sempre que o lojista
 * reconecta, o aviso é reapontado para o lugar certo, sem ninguém precisar
 * abrir a UAZAPI.
 *
 * O FILTRO `excludeMessages`, E POR QUE ELE MUDOU
 *
 * Antes ele descartava TUDO que saía do lado do restaurante (`fromMeYes`).
 * Parecia certo — evita o eco da própria resposta voltando como pergunta —
 * mas jogava fora junto uma informação valiosa: quando o DONO responde pelo
 * celular dele, a atendente automática precisa saber, para calar a boca e
 * deixar o humano conduzir. Sem isso, os dois respondem ao mesmo tempo e o
 * cliente recebe duas versões da mesma conversa.
 *
 * Agora descarta `wasSentByApi`: o que o SISTEMA enviou (a resposta do painel
 * e a da IA) não volta, mas o que a pessoa digitou no celular chega. É a
 * diferença entre ignorar o próprio eco e ignorar o colega falando ao lado.
 *
 * Grupo continua de fora: CRM de atendimento não é grupo da família.
 */
export async function configurarWebhook(
  token: string,
  url: string,
): Promise<RespostaUazapi<unknown>> {
  return chamar("/webhook", {
    token,
    corpo: {
      enabled: true,
      url,
      events: ["messages", "connection"],
      excludeMessages: ["wasSentByApi", "isGroupYes"],
      addUrlEvents: false,
      addUrlTypesMessages: false,
    },
  });
}

/**
 * Traduz o vocabulário da UAZAPI para o nosso.
 *
 * Nenhuma regra daqui de dentro pode depender do nome que o fornecedor deu:
 * se amanhã a UAZAPI renomear um status, quebraria a tela inteira. O que não
 * for reconhecido vira "desconectado", que é o palpite seguro — faz a tela
 * oferecer o QR Code em vez de dizer "tudo certo" para um aparelho mudo.
 */
export function traduzirStatusInstancia(
  bruto: string | null | undefined,
): "connected" | "connecting" | "disconnected" | "error" {
  const v = (bruto ?? "").trim().toLowerCase();
  if (v === "connected" || v === "open") return "connected";
  if (v === "connecting" || v === "qrcode" || v === "pairing") return "connecting";
  if (v === "error" || v === "banned" || v === "removed") return "error";
  return "disconnected";
}

/**
 * Pede à UAZAPI o arquivo de uma mensagem (áudio, foto, vídeo, PDF).
 *
 * O WhatsApp não manda o arquivo junto do aviso de mensagem nova: manda um
 * bilhete dizendo "tem um áudio guardado ali", e o arquivo vem criptografado.
 * Este pedido faz a UAZAPI buscar, abrir e devolver um endereço de onde baixar
 * o arquivo já pronto. É a MESMA chamada que os fluxos do n8n já usam em
 * produção (`POST /message/download` com `{ id }`).
 *
 * ÁUDIO VEM EM MP3 (`generate_mp3`). O áudio de voz do WhatsApp é .ogg, e o
 * Safari do iPhone/Mac não toca .ogg em todas as versões. MP3 toca em
 * qualquer navegador — o lojista que atende pelo iPhone também ouve.
 */
export type MidiaDaMensagemUazapi = {
  /** Endereço temporário do arquivo pronto, no servidor da UAZAPI. */
  fileURL: string | null;
  mimetype: string | null;
  /** Algumas versões devolvem o arquivo direto, em base64. */
  base64: string | null;
};

export async function baixarMidiaDaMensagem(
  token: string,
  messageId: string,
  opcoes: { mp3?: boolean } = {},
): Promise<RespostaUazapi<MidiaDaMensagemUazapi>> {
  const corpo: Record<string, unknown> = { id: messageId };
  if (opcoes.mp3) corpo.generate_mp3 = true;

  const r = await chamar<Record<string, unknown>>("/message/download", {
    token,
    corpo,
    tempoLimiteMs: 30_000,
  });
  if (!r.ok) return r;

  const d = (r.dados ?? {}) as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return {
    ok: true,
    dados: {
      fileURL: texto(d.fileURL) ?? texto(d.fileUrl) ?? texto(d.url),
      mimetype: texto(d.mimetype) ?? texto(d.mimeType),
      base64: texto(d.base64Data) ?? texto(d.base64),
    },
  };
}

/**
 * A ficha do contato no WhatsApp: foto de perfil e o nome que ele usa.
 *
 * `preview: true` pede a foto pequena. A grande é a mesma imagem em tamanho de
 * pôster — pesa mais e não muda nada numa bolinha de 40 pixels na tela.
 *
 * O ENDEREÇO DA FOTO VENCE. O WhatsApp entrega um link temporário; por isso a
 * foto é guardada com a data em que foi buscada, e não tratada como definitiva.
 * É o cupom do estacionamento: vale hoje, amanhã não abre mais a cancela.
 */
export type DetalhesContatoUazapi = {
  foto: string | null;
  nome: string | null;
};

export async function detalhesDoContato(
  token: string,
  numero: string,
): Promise<RespostaUazapi<DetalhesContatoUazapi>> {
  const r = await chamar<Record<string, unknown>>("/chat/details", {
    metodo: "POST",
    token,
    corpo: { number: numero, preview: true },
  });

  if (!r.ok) return r;

  const d = (r.dados ?? {}) as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

  return {
    ok: true,
    dados: {
      foto: texto(d.imagePreview) ?? texto(d.image) ?? null,
      // A mesma ordem de confiança usada na porta de entrada das mensagens:
      // cadastro feito à mão primeiro, apelido do WhatsApp por último.
      nome:
        texto(d.lead_fullName) ??
        texto(d.lead_name) ??
        texto(d.name) ??
        texto(d.wa_name) ??
        texto(d.wa_contactName),
    },
  };
}
