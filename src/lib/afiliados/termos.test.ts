import { describe, expect, it } from "vitest";
import { regrasDoPrograma } from "./termos";
import { TERMOS_DO_AFILIADO_VERSAO, type RegrasPublicas } from "./validacao";

const producao: RegrasPublicas = {
  programa_ativo: true,
  comissao_bps: 3000,
  comissao_tipo: "recurring",
  comissao_meses: null,
  dias_para_liberar: 0,
  saque_minimo_cents: 10000,
  dias_do_link: null,
  aprovacao_manual: true,
  dias_de_repasse: [10, 20],
  comissao_base: "recurring",
  desconto_ligado: true,
  desconto_bps: 3000,
  desconto_cobrancas: null,
};

const texto = (r: RegrasPublicas | null) => regrasDoPrograma(r).join("\n");

describe("regras do programa de consultores", () => {
  it("cobre tudo o que o dono pediu: 30%, recorrência, suspensão, estorno, mínimo e dias", () => {
    const t = texto(producao);
    expect(t).toContain("A comissão é de 30% sobre a mensalidade e a cobrança por pedido");
    expect(t).toContain("primeiro pagamento adiantado do Premium");
    expect(t).toContain("recorrente");
    expect(t).toContain("enquanto a loja estiver ativa e pagando, sem prazo para acabar");
    expect(t).toContain("suspenso ou bloqueado não gera comissão nem recebe repasse");
    expect(t).toContain("estorno");
    expect(t).toContain("descontado dos próximos repasses");
    expect(t).toContain("Nada é apagado");
    expect(t).toContain("nos dias 10 e 20 de cada mês");
    expect(t).toContain("faz o Pix");
    expect(t).toContain("Saldo abaixo de R$ 100,00 fica guardado");
    expect(t).toContain("primeiro link válido");
    expect(t).toContain("sem prazo para expirar");
    expect(t).toContain("análise da equipe");
    expect(t).toContain("ganha 30% de desconto na mensalidade");
    expect(t).toContain("em todas as renovações, enquanto a assinatura estiver ativa");
    expect(t).toContain("não vale no Premium Anual nem acumula com outra promoção");
    expect(t).toContain("comissão sai sobre o valor que a loja de fato pagou, já com o desconto");
  });

  it("promoção desligada não promete desconto; duração limitada é dita", () => {
    expect(texto({ ...producao, desconto_ligado: false })).not.toContain("de desconto na mensalidade");
    const tres = texto({ ...producao, desconto_cobrancas: 3 });
    expect(tres).toContain("nas primeiras 3 cobranças");
    const uma = texto({ ...producao, desconto_cobrancas: 1 });
    expect(uma).toContain("na primeira cobrança");
  });

  it("não promete ganho fixo", () => {
    const t = texto(producao);
    expect(t).toContain("Não existe ganho fixo nem garantido");
    expect(t).toContain("Só conta o que a loja de fato pagou");
  });

  it("diz a verdade sobre a base configurada", () => {
    const so = texto({ ...producao, comissao_base: "cents_usage" });
    expect(so).toContain("30% sobre a cobrança por pedido");
    expect(so).toContain("A mensalidade dos planos de valor fixo e a taxa de adesão não entram");
    const tudo = texto({ ...producao, comissao_base: "invoice_total" });
    expect(tudo).toContain("mensalidade, cobrança por pedido e taxa de adesão");
  });

  it("acompanha os números configurados", () => {
    const t = texto({
      ...producao,
      comissao_bps: 1250,
      comissao_meses: 12,
      dias_para_liberar: 7,
      saque_minimo_cents: 5000,
      dias_do_link: 30,
      aprovacao_manual: false,
      dias_de_repasse: [5],
    });
    expect(t).toContain("12,5%");
    expect(t).toContain("por até 12 meses contados do cadastro da loja");
    expect(t).toContain("7 dias depois do pagamento da loja");
    expect(t).toContain("R$ 50,00");
    expect(t).toContain("em até 30 dias depois do clique");
    expect(t).toContain("no dia 5 de cada mês");
    expect(t).not.toContain("análise da equipe");
  });

  it("enquanto carrega, mostra as regras sem inventar número", () => {
    const t = texto(null);
    expect(t).not.toMatch(/\d+%/);
    expect(t).not.toContain("R$");
    expect(t).toContain("análise da equipe");
  });

  it("banco antigo, sem a base, não quebra e não afirma a base", () => {
    const { comissao_base: _sem, ...antigo } = producao;
    const t = texto(antigo);
    expect(t).toContain("30% sobre o que a loja indicada paga ao FlyDelivery");
  });

  it("a versão das regras foi atualizada", () => {
    expect(TERMOS_DO_AFILIADO_VERSAO).toBe("afiliados-2026-12-20");
  });
});
