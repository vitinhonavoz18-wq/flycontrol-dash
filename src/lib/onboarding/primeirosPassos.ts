/**
 * "Prepare sua loja" — a lista de primeiros passos do painel.
 *
 * A REGRA QUE MANDA AQUI: NADA É INVENTADO
 *
 * Cada item desta lista é marcado a partir de um dado REAL do sistema. Não
 * existe passo que se marca sozinho, nem passo bonito que não corresponde a
 * nada — seria o boletim que dá nota para matéria que ninguém deu.
 *
 * A lista some quando tudo estiver feito. Ela é um andaime, não um móvel.
 */

export type SinaisDaLoja = {
  /** Lido por outras telas; não vira passo (o questionário foi aposentado). */
  onboardingConcluido: boolean;
  produtos: number;
  /** Nome, telefone e endereço preenchidos. */
  lojaIdentificada: boolean;
  /** Alguma forma de pagamento escolhida. */
  temPagamento: boolean;
  /** O cardápio público existe e está no ar. */
  cardapioPublicado: boolean;
  pedidos: number;
  temLogo: boolean;
  temHorario: boolean;
  /** Entrega ou retirada ligada. */
  temEntregaOuRetirada: boolean;
  /** Atende só na mesa: o passo de entrega/retirada não se aplica. */
  soAtendeNaMesa: boolean;
  /** Mudou cor, modelo ou capa em relação ao padrão de fábrica. */
  cardapioPersonalizado: boolean;
  /** Copiou ou compartilhou o link do cardápio. */
  linkCompartilhado: boolean;
  /** Fez o pedido de treino do guia. */
  pedidoSimulado: boolean;
};

/** A ficha da loja como o banco devolve. Serve ao painel e ao SuperAdmin. */
export type FichaDaLoja = {
  name?: string | null;
  phone?: string | null;
  address?: string | null;
  logo_url?: string | null;
  opening_hours?: unknown;
  payment_methods?: unknown;
  delivery_enabled?: boolean | null;
  pickup_enabled?: boolean | null;
  table_enabled?: boolean | null;
  primary_color?: string | null;
  secondary_color?: string | null;
  selected_template?: string | null;
  hero_image_url?: string | null;
  hero_video_url?: string | null;
};

const texto = (v: unknown) => typeof v === "string" && v.trim().length > 0;

function temConteudo(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return texto(v);
}

/** Os valores com que toda loja nasce no banco: iguais a eles = não mexeu. */
const COR_DE_FABRICA = "#ff7a00";
const MODELO_DE_FABRICA = "black";

export function sinaisDaFicha(
  ficha: FichaDaLoja,
  resto: {
    produtos: number;
    pedidos: number;
    cardapioPublicado: boolean;
    linkCompartilhado: boolean;
    pedidoSimulado: boolean;
    onboardingConcluido?: boolean;
  },
): SinaisDaLoja {
  const entregaOuRetirada = !!ficha.delivery_enabled || !!ficha.pickup_enabled;
  const cor = ficha.primary_color?.trim().toLowerCase();
  const modelo = ficha.selected_template?.trim().toLowerCase();
  return {
    onboardingConcluido: resto.onboardingConcluido ?? false,
    produtos: resto.produtos,
    pedidos: resto.pedidos,
    cardapioPublicado: resto.cardapioPublicado,
    pedidoSimulado: resto.pedidoSimulado,
    // Chegou pedido? Então o link já circulou.
    linkCompartilhado: resto.linkCompartilhado || resto.pedidos > 0,
    lojaIdentificada: texto(ficha.name) && texto(ficha.phone) && texto(ficha.address),
    temPagamento: Array.isArray(ficha.payment_methods) && ficha.payment_methods.length > 0,
    temLogo: texto(ficha.logo_url),
    temHorario: temConteudo(ficha.opening_hours),
    temEntregaOuRetirada: entregaOuRetirada,
    soAtendeNaMesa: !!ficha.table_enabled && !entregaOuRetirada,
    cardapioPersonalizado:
      (!!cor && cor !== COR_DE_FABRICA) ||
      (!!modelo && modelo !== MODELO_DE_FABRICA) ||
      texto(ficha.secondary_color) ||
      texto(ficha.hero_image_url) ||
      texto(ficha.hero_video_url),
  };
}

export type Passo = {
  id: string;
  rotulo: string;
  feito: boolean;
  /** Para onde levar quem clicar. */
  para?: "/menu" | "/my-store";
  /** Aba de "Minha Loja" que resolve o passo. */
  aba?: string;
};

export function primeirosPassos(s: SinaisDaLoja): Passo[] {
  const passos: Array<Passo | null> = [
    {
      id: "loja",
      rotulo: "Configure seu estabelecimento",
      feito: s.lojaIdentificada,
      para: "/my-store",
      aba: "identity",
    },
    {
      id: "logo",
      rotulo: "Adicione sua logomarca",
      feito: s.temLogo,
      para: "/my-store",
      aba: "identity",
    },
    {
      id: "horarios",
      rotulo: "Defina os horários de funcionamento",
      feito: s.temHorario,
      para: "/my-store",
      aba: "service",
    },
    {
      id: "produtos",
      rotulo: "Cadastre seu primeiro produto",
      feito: s.produtos > 0,
      para: "/menu",
    },
    {
      id: "pagamentos",
      rotulo: "Configure as formas de pagamento",
      feito: s.temPagamento,
      para: "/my-store",
      aba: "delivery",
    },
    s.soAtendeNaMesa
      ? null
      : {
          id: "entrega",
          rotulo: "Configure entrega ou retirada",
          feito: s.temEntregaOuRetirada,
          para: "/my-store",
          aba: "service",
        },
    {
      id: "personalizar",
      rotulo: "Personalize seu cardápio digital",
      feito: s.cardapioPersonalizado,
      para: "/my-store",
      aba: "appearance",
    },
    {
      id: "compartilhar",
      rotulo: "Compartilhe o link do cardápio",
      feito: s.cardapioPublicado && s.linkCompartilhado,
      para: "/my-store",
      aba: "identity",
    },
    {
      id: "primeiro_pedido",
      rotulo: "Receba ou simule o primeiro pedido",
      feito: s.pedidos > 0 || s.pedidoSimulado,
    },
  ];
  return passos.filter((p): p is Passo => p !== null);
}

export function tudoFeito(s: SinaisDaLoja): boolean {
  return primeirosPassos(s).every((p) => p.feito);
}

/**
 * O mínimo para estar vendendo. É o gatilho que inicia a contagem do CENTS, e
 * por isso NÃO acompanha a lista acima: faltar logomarca não adia cobrança.
 */
export function lojaPronta(s: SinaisDaLoja): boolean {
  return (
    s.produtos > 0 && s.lojaIdentificada && s.temPagamento && s.cardapioPublicado && s.pedidos > 0
  );
}

export function progressoDaLoja(s: SinaisDaLoja): {
  feitos: number;
  total: number;
  percent: number;
} {
  const passos = primeirosPassos(s);
  const feitos = passos.filter((p) => p.feito).length;
  return { feitos, total: passos.length, percent: Math.round((feitos / passos.length) * 100) };
}
