/**
 * O "aplicativo" do consultor FlyDelivery: o mesmo site, instalado com outro
 * nome, outro atalho e outra porta de entrada. O lojista instala o painel do
 * restaurante (/dashboard); o consultor instala o portal dele
 * (/affiliates/dashboard). São dois atalhos diferentes no celular, como o
 * cardápio do salão e o do delivery: a mesma cozinha, duas portas.
 */

export const MANIFESTO_DO_LOJISTA = "/manifest.webmanifest";
export const MANIFESTO_DO_CONSULTOR = "/consultor.webmanifest";
export const NOME_DO_APP_DO_CONSULTOR = "FlyDelivery Consultor";

/** A página faz parte da área do consultor (tudo em /affiliates). */
export function ehAreaDoConsultor(caminho: string | null | undefined): boolean {
  const c = (caminho ?? "").split(/[?#]/)[0];
  return c === "/affiliates" || c.startsWith("/affiliates/");
}

/** Qual atalho o celular deve oferecer nesta página. */
export function manifestoDaPagina(caminho: string | null | undefined): string {
  return ehAreaDoConsultor(caminho) ? MANIFESTO_DO_CONSULTOR : MANIFESTO_DO_LOJISTA;
}

export type JeitoDeInstalar = "botao" | "iphone" | "menu_do_navegador";

/** Como este aparelho instala o app: botão direto, passos do iPhone ou pelo menu. */
export function jeitoDeInstalar(a: { isIOS: boolean; podeInstalar: boolean }): JeitoDeInstalar {
  if (a.isIOS) return "iphone";
  return a.podeInstalar ? "botao" : "menu_do_navegador";
}

/** O passo a passo mostrado na tela, sem termos técnicos. */
export function passosDeInstalacao(jeito: JeitoDeInstalar): string[] {
  if (jeito === "iphone") {
    return [
      "Abra esta página no Safari.",
      "Toque no botão Compartilhar (o quadrado com a seta para cima).",
      'Escolha "Adicionar à Tela de Início" e toque em Adicionar.',
    ];
  }
  if (jeito === "menu_do_navegador") {
    return [
      "Abra esta página no Chrome.",
      "Toque nos três pontinhos no canto de cima.",
      'Escolha "Instalar app" ou "Adicionar à tela inicial".',
    ];
  }
  return ['Toque em "Instalar" e confirme.'];
}

/** Guardado no aparelho: a pessoa fechou o cartão de instalação. */
export const CHAVE_INSTALACAO_DISPENSADA = "fly-consultor-instalar-dispensado";
