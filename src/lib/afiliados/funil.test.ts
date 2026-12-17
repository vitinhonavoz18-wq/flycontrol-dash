import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERIODOS_DO_FUNIL, etapasDoFunil, taxa } from "./funil";

describe("funil do programa", () => {
  it("passagem entre etapas em porcentagem, sem dividir por zero", () => {
    expect(taxa(3, 5)).toBe("60%");
    expect(taxa(1, 3)).toBe("33,3%");
    expect(taxa(0, 0)).toBe("—");
  });

  it("as quatro etapas, na ordem do funil", () => {
    const e = etapasDoFunil({ cliques: 5, cadastros: 3, pagantes: 2, recorrentes: 1 });
    expect(e.map((x) => x.chave)).toEqual(["cliques", "cadastros", "pagantes", "recorrentes"]);
    expect(e.map((x) => x.passagem)).toEqual([null, "60%", "66,7%", "50%"]);
  });

  it("todo período da tela é aceito pelo banco", () => {
    const sql = readFileSync("supabase/migrations/20261219140000_consultores_funil.sql", "utf8");
    expect(sql).toContain("p_dias not in (7, 30, 90, 180, 365)");
    for (const p of PERIODOS_DO_FUNIL) {
      if (p.dias !== null) expect([7, 30, 90, 180, 365]).toContain(p.dias);
    }
  });
});
