import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOME_DO_EVENTO, TIPO_DE_ALERTA, resumoDoEvento } from "./adminRotulos";
import { LOJA_TRANSFERIDA } from "./situacoes";

const migracao = readFileSync("supabase/migrations/20261219120000_consultores_onda3.sql", "utf8");

describe("antifraude e troca de consultor", () => {
  it("a troca aparece na auditoria com sentido e motivo", () => {
    expect(NOME_DO_EVENTO.REFERRAL_TRANSFERRED).toBe("Loja trocada de consultor");
    expect(
      resumoDoEvento("REFERRAL_TRANSFERRED", { direction: "out", reason: "Dono pediu a troca" }),
    ).toBe("loja passada para outro consultor · motivo: Dono pediu a troca");
    expect(resumoDoEvento("REFERRAL_TRANSFERRED", { direction: "in" })).toBe("loja recebida");
  });

  it("todo alerta que o banco devolve tem nome para a equipe", () => {
    for (const tipo of migracao.matchAll(/'(autoindicacao|loja_duplicada|cliente_antigo)'/g)) {
      expect(TIPO_DE_ALERTA[tipo[1]]?.rotulo).toBeTruthy();
    }
    expect(Object.keys(TIPO_DE_ALERTA).sort()).toEqual(
      ["autoindicacao", "cliente_antigo", "loja_duplicada"].sort(),
    );
  });

  it("a trava do banco só abre pela função de troca do admin", () => {
    expect(migracao).toContain("current_setting('afiliado.troca_autorizada', true)");
    const aberturas = migracao.match(/set_config\('afiliado\.troca_autorizada', 'sim', true\)/g);
    expect(aberturas).toHaveLength(1);
    expect(migracao).toMatch(
      /afiliado_admin_trocar_consultor[\s\S]*afiliado_exigir_admin\(\)[\s\S]*troca_autorizada', 'sim'/,
    );
  });

  it("nenhuma função nova fica aberta para quem não entrou", () => {
    expect(migracao).toContain(
      "revoke all on function public.afiliado_admin_alertas_de_fraude() from public, anon;",
    );
    expect(migracao).toContain(
      "revoke all on function public.afiliado_admin_trocar_consultor(uuid, uuid, text) from public, anon;",
    );
    expect(migracao).toContain(
      "revoke all on function public.afiliado_eh_autoindicacao(uuid, uuid) from public, anon, authenticated;",
    );
  });

  it("o consultor anterior entende que a loja foi transferida", () => {
    expect(LOJA_TRANSFERIDA.rotulo).toBe("Transferida");
    expect(LOJA_TRANSFERIDA.explica).toMatch(/continua seu/);
    expect(migracao).toContain("then 'TRANSFERIDA'");
  });
});

describe("nome do programa nas mensagens do banco", () => {
  it("frase antiga com 'afiliado' chega na tela como 'consultor'", async () => {
    const { mensagemDeErro } = await import("./validacao");
    expect(mensagemDeErro(new Error("Sua conta de afiliado não está ativa."))).toBe(
      "Sua conta de consultor não está ativa.",
    );
    expect(mensagemDeErro(new Error("Afiliado não encontrado."))).toBe("Consultor não encontrado.");
  });
});
