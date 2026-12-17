import { createFileRoute, Outlet } from "@tanstack/react-router";
import { CascaDoPortal } from "@/components/afiliados/portal/Casca";

/**
 * Tudo que fica em /affiliates: a apresentação do programa, entrar,
 * cadastrar e o painel do consultor. Fica FORA do painel do restaurante
 * (`_app`) de propósito — o consultor não tem loja, e as travas do painel
 * ("sem loja? vá se cadastrar") não servem para ele.
 */
export const Route = createFileRoute("/affiliates")({
  head: () => ({
    meta: [
      { title: "Consultor FlyDelivery — comissão recorrente por indicação" },
      {
        name: "description",
        content:
          "Programa de consultores FlyDelivery: indique restaurantes e receba comissão sobre a mensalidade que eles pagam, enquanto continuarem ativos. Sem ganho fixo ou garantido.",
      },
    ],
  }),
  component: () => (
    <CascaDoPortal>
      <Outlet />
    </CascaDoPortal>
  ),
});
