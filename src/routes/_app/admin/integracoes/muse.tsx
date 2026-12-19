import { createFileRoute } from "@tanstack/react-router";
import { MuseIntegracaoAdmin } from "@/components/admin/integracoes/MuseIntegracaoAdmin";

/**
 * Integrações → Muse. Fica dentro de /admin (que já barra quem não é
 * administrador da plataforma) e cada ação confere de novo no servidor.
 */
export const Route = createFileRoute("/_app/admin/integracoes/muse")({
  component: MuseIntegracaoAdmin,
});
