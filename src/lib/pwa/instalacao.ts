/**
 * O pedido de instalação do navegador (Android/Chrome). O navegador avisa
 * UMA vez que o site pode ser instalado; guardamos esse aviso para usar
 * quando a pessoa tocar em "Instalar". No iPhone não existe esse aviso: a
 * instalação é manual (Compartilhar → Adicionar à Tela de Início).
 */

type BIPEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let pedidoGuardado: BIPEvent | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    pedidoGuardado = e as BIPEvent;
    try {
      sessionStorage.setItem("pwa_install_available", "true");
    } catch {
      // Navegador sem armazenamento: segue sem guardar.
    }
    window.dispatchEvent(new Event("pwa-installable"));
  });
  window.addEventListener("appinstalled", () => {
    pedidoGuardado = null;
    try {
      sessionStorage.removeItem("pwa_install_available");
      localStorage.setItem("pwa_installed", "1");
    } catch {
      // Navegador sem armazenamento: segue sem guardar.
    }
  });
}

export function podeInstalarAgora(): boolean {
  if (pedidoGuardado) return true;
  try {
    return sessionStorage.getItem("pwa_install_available") === "true";
  } catch {
    return false;
  }
}

/** Abre a janela de instalação do navegador. `true` se a pessoa aceitou. */
export async function pedirInstalacao(): Promise<boolean> {
  if (!pedidoGuardado) return false;
  try {
    await pedidoGuardado.prompt();
    const escolha = await pedidoGuardado.userChoice;
    if (escolha?.outcome === "accepted") {
      pedidoGuardado = null;
      try {
        sessionStorage.removeItem("pwa_install_available");
      } catch {
        // Navegador sem armazenamento: segue sem guardar.
      }
      return true;
    }
  } catch (err) {
    console.warn("[PWA] install error", err);
  }
  return false;
}

export function ambienteDoAparelho() {
  if (typeof window === "undefined") {
    return { isStandalone: false, isMobile: false, isIOS: false };
  }
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const ua = navigator.userAgent || "";
  const isMobile = window.innerWidth < 768 || /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isIOS = /iPad|iPhone|iPod/.test(ua) && !("MSStream" in window);
  return { isStandalone, isMobile, isIOS };
}
