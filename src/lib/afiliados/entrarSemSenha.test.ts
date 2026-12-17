import { describe, expect, it } from "vitest";
import {
  DESTINO_DO_CONSULTOR,
  VALIDADE_DO_BILHETE_MS,
  bilheteDoLink,
  destinoDepoisDoLink,
} from "./entrarSemSenha";

describe("entrar sem senha", () => {
  const agora = 1_800_000_000_000;
  const bilhete = bilheteDoLink(agora);

  it("leva ao portal quem caiu fora dele depois de tocar no link", () => {
    expect(destinoDepoisDoLink(bilhete, "/", agora + 60_000)).toBe(DESTINO_DO_CONSULTOR);
    expect(destinoDepoisDoLink(bilhete, "/dashboard", agora + 60_000)).toBe(DESTINO_DO_CONSULTOR);
  });

  it("não faz nada para quem já está na área do consultor", () => {
    expect(destinoDepoisDoLink(bilhete, "/affiliates/dashboard", agora)).toBeNull();
  });

  it("bilhete vencido, estragado ou ausente é ignorado", () => {
    expect(destinoDepoisDoLink(bilhete, "/", agora + VALIDADE_DO_BILHETE_MS + 1)).toBeNull();
    expect(destinoDepoisDoLink("{lixo", "/", agora)).toBeNull();
    expect(
      destinoDepoisDoLink(JSON.stringify({ destino: "/admin", em: agora }), "/", agora),
    ).toBeNull();
    expect(destinoDepoisDoLink(null, "/", agora)).toBeNull();
  });
});
