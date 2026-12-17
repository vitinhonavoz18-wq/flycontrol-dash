import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CHAVE_DESTINO_DO_LINK, destinoDepoisDoLink } from "@/lib/afiliados/entrarSemSenha";

/**
 * Quem entrou pelo link do e-mail ("entrar sem senha") vai para o portal do
 * consultor, mesmo se o link o deixou na página inicial do site.
 */
export function DestinoDoLinkDeEntrada() {
  const navigate = useNavigate();
  const caminho = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    function conferir() {
      let guardado: string | null = null;
      try {
        guardado = localStorage.getItem(CHAVE_DESTINO_DO_LINK);
      } catch {
        return;
      }
      if (!guardado) return;
      const destino = destinoDepoisDoLink(guardado, window.location.pathname);
      if (!destino) return;
      try {
        localStorage.removeItem(CHAVE_DESTINO_DO_LINK);
      } catch {
        // Sem armazenamento: o bilhete vence sozinho em uma hora.
      }
      void navigate({ to: destino });
    }
    const { data } = supabase.auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_IN") conferir();
    });
    return () => data.subscription.unsubscribe();
  }, [navigate, caminho]);

  return null;
}
