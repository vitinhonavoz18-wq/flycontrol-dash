import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

// A tela não pode falar com o banco por conta própria: tudo que ela grava
// passa por `onSalvar`. O dublê do Supabase explode se alguém tentar.
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      throw new Error("a tela tentou acessar o banco diretamente");
    },
  },
}));

import { FormaDePedidoSection } from "./FormaDePedidoSection";
import { catalogoDasLinhas, type CatalogoDaLoja } from "@/lib/site/formaDePedido";

// Fixture (nenhuma loja real).
const catalogo: CatalogoDaLoja = catalogoDasLinhas({
  categorias: [
    { id: "c-acai", name: "Açaí" },
    { id: "c-beb", name: "Bebidas" },
  ],
  produtos: [
    {
      id: "p-acai",
      name: "Açaí tradicional da casa com nome bem comprido",
      category_id: "c-acai",
      price: 15,
    },
    {
      id: "p-coca",
      name: "Coca-Cola lata",
      category_id: "c-beb",
      price: 6,
      product_type: "beverage",
    },
  ],
  tamanhos: [],
  complementos: [{ id: "e-nut", name: "Nutella", extra_type: "adicional", price: 6 }],
});

const AGORA = new Date(Date.UTC(2026, 11, 19, 12));

function montar(siteSettings: Record<string, unknown> = {}) {
  const onSalvar = vi.fn().mockResolvedValue(true);
  render(
    <FormaDePedidoSection
      pizzeriaId="loja-teste"
      siteSettings={siteSettings}
      onSalvar={onSalvar}
      carregarCatalogo={() => Promise.resolve(catalogo)}
      agora={AGORA}
    />,
  );
  return { onSalvar };
}

async function abrirNicho(nicho: string) {
  const lista = await screen.findByRole("list", { name: "Nichos" });
  const botao = lista.querySelector(`[data-nicho="${nicho}"]`) as HTMLButtonElement;
  await waitFor(() => expect(botao).not.toBeDisabled());
  await userEvent.click(botao);
}

describe("Tipo de estabelecimento e forma de pedido", () => {
  it("loja que nunca escolheu mostra o genérico e os 12 nichos", async () => {
    montar();
    expect(screen.getByText(/o cardápio segue exatamente como está hoje/)).toBeTruthy();
    const lista = await screen.findByRole("list", { name: "Nichos" });
    expect(within(lista).getAllByRole("listitem")).toHaveLength(12);
  });

  it("prévia com simulação de pedido inteiro NÃO grava nada; cancelar não muda nada", async () => {
    const { onSalvar } = montar();
    await abrirNicho("acai");
    const previa = await screen.findByTestId("previa-do-cardapio");
    expect(within(previa).getByText(/Simulação/)).toBeTruthy();

    // Monta um açaí: copo → base → ... → adicionar.
    await userEvent.click(within(previa).getByRole("button", { name: /Açaí tradicional/ }));
    // Tenta avançar sem o tamanho obrigatório: mostra o que falta.
    await userEvent.click(within(previa).getByRole("button", { name: /Próximo/ }));
    expect(within(previa).getByText(/Escolha tamanho do copo/i)).toBeTruthy();
    await userEvent.click(within(previa).getByRole("button", { name: /500 ml/ }));
    await userEvent.click(within(previa).getByRole("button", { name: /Próximo/ }));
    await userEvent.click(within(previa).getByRole("button", { name: /Açaí puro/ }));
    await userEvent.click(within(previa).getByRole("tab", { name: "Resumo" }));
    await userEvent.click(within(previa).getByRole("button", { name: /Adicionar/ }));
    await userEvent.click(within(previa).getByRole("button", { name: /Carrinho \(1\)/ }));
    await userEvent.click(within(previa).getByRole("button", { name: /Finalizar \(simulação\)/ }));
    expect(within(previa).getByText(/Nenhum pedido foi criado/)).toBeTruthy();
    expect(within(previa).getByText(/Tamanho do copo: 500 ml/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onSalvar).not.toHaveBeenCalled();
  });

  it("revisão mostra o mapeamento e só 'Aplicar' grava, sem perder produto", async () => {
    const { onSalvar } = montar();
    await abrirNicho("acai");
    await userEvent.click(await screen.findByRole("button", { name: /ver o que será ajustado/ }));
    expect(screen.getByText(/Nenhum produto é apagado/)).toBeTruthy();
    expect(
      (screen.getByRole("combobox", { name: "Fluxo da categoria Bebidas" }) as HTMLSelectElement)
        .value,
    ).toBe("generico");
    expect(onSalvar).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Aplicar esta forma de pedido" }));
    await waitFor(() => expect(onSalvar).toHaveBeenCalledTimes(1));
    const mudanca = onSalvar.mock.calls[0][0];
    expect(mudanca.order_flow).toMatchObject({
      nicho: "acai",
      categorias: { "c-acai": "acai" },
      origem: "painel",
    });
    expect(mudanca.menu_layout).toBe("acai"); // loja sem layout escolhido: sugerido marcado
  });

  it("voltar ao genérico pede confirmação e apaga a escolha", async () => {
    const { onSalvar } = montar({
      order_flow: {
        versao: 1,
        nicho: "acai",
        aplicado_em: AGORA.toISOString(),
        categorias: { "c-acai": "acai" },
      },
      menu_layout: "acai",
    });
    expect(await screen.findByRole("button", { name: "Ajustar regras" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Voltar ao genérico" }));
    expect(onSalvar).not.toHaveBeenCalled();
    const dialogo = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialogo).getByRole("button", { name: "Voltar ao genérico" }));
    await waitFor(() => expect(onSalvar).toHaveBeenCalledWith({ order_flow: null }));
  });
});
