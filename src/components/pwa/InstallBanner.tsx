import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Download, X, Share } from "lucide-react";
import {
  ambienteDoAparelho as detect,
  pedirInstalacao,
  podeInstalarAgora,
} from "@/lib/pwa/instalacao";

export function InstallBanner() {
  const [mounted, setMounted] = useState(false);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [env, setEnv] = useState({ isStandalone: false, isMobile: false, isIOS: false });
  const caminho = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    setMounted(true);
    setEnv(detect());
    try {
      setDismissed(sessionStorage.getItem("pwa_install_dismissed") === "1");
      setHasPrompt(podeInstalarAgora());
    } catch {
      // Navegador sem armazenamento: segue sem guardar.
    }

    const onInstallable = () => setHasPrompt(true);
    const onResize = () => setEnv(detect());
    window.addEventListener("pwa-installable", onInstallable);
    window.addEventListener("resize", onResize);

    const { isStandalone, isMobile, isIOS } = detect();
    console.log(
      "[PWA] standalone:",
      isStandalone,
      "mobile:",
      isMobile,
      "ios:",
      isIOS,
      "prompt:",
      podeInstalarAgora(),
    );

    return () => {
      window.removeEventListener("pwa-installable", onInstallable);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  if (!mounted || dismissed) return null;
  // Na área do consultor quem oferece a instalação é o cartão do próprio
  // portal (app "FlyDelivery Consultor"); este aviso cobriria o menu de baixo.
  if (caminho.startsWith("/affiliates")) return null;
  const { isStandalone, isMobile, isIOS } = env;
  if (isStandalone || !isMobile) return null;

  const showAndroid = hasPrompt && !isIOS;
  const showIOS = isIOS;
  if (!showAndroid && !showIOS) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem("pwa_install_dismissed", "1");
    } catch {
      // Navegador sem armazenamento: segue sem guardar.
    }
  };

  const install = async () => {
    if (await pedirInstalacao()) {
      setHasPrompt(false);
      setDismissed(true);
    }
  };

  return (
    <div
      // Acima da barra inferior mas abaixo de drawers e modais, e sem
      // `backdrop-blur` — o banner fica sobre conteúdo rolante, que é o pior
      // caso para o filtro.
      className="fixed left-3 right-3 z-[var(--z-dropdown)] flex items-center gap-3 rounded-2xl border border-primary/30 bg-card p-3 shadow-lg md:hidden"
      style={{ bottom: "calc(var(--bottom-nav-offset) + 0.75rem)" }}
      role="dialog"
      aria-label="Instalar FlyDelivery"
    >
      <div className="h-11 w-11 rounded-xl bg-primary/15 grid place-items-center shrink-0">
        {showIOS ? (
          <Share className="h-5 w-5 text-primary" />
        ) : (
          <Download className="h-5 w-5 text-primary" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold leading-tight">Instalar o FlyDelivery</div>
        <div className="text-xs text-muted-foreground leading-tight mt-0.5">
          {showIOS
            ? "Toque em Compartilhar → Adicionar à Tela de Início"
            : "Acesso rápido direto da tela inicial"}
        </div>
      </div>
      {showAndroid && (
        <button
          onClick={install}
          className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold active:scale-95"
        >
          Instalar
        </button>
      )}
      <button
        onClick={dismiss}
        aria-label="Fechar"
        className="h-9 w-9 grid place-items-center rounded-lg hover:bg-muted shrink-0"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
