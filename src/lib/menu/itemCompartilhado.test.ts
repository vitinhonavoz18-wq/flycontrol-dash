import { describe, expect, it } from "vitest";
import { codigoDoItemDoSite, outraLinhaPrecisaDoItem } from "./itemCompartilhado";

const ID = "bfad81ec-b1f8-4b14-a4a4-72a03d2c90b1";

describe("codigoDoItemDoSite", () => {
  it("tira o prefixo que o painel guarda e ignora vazio", () => {
    expect(codigoDoItemDoSite(`sf_prod_${ID}`)).toBe(ID);
    expect(codigoDoItemDoSite(ID)).toBe(ID);
    expect(codigoDoItemDoSite("")).toBeNull();
    expect(codigoDoItemDoSite(null)).toBeNull();
  });
});

describe("outraLinhaPrecisaDoItem", () => {
  const copiaSobrando = { id: "a", external_id: `sf_prod_${ID}` };
  const original = { id: "b", external_id: ID, active: true, available: true };

  it("true quando a outra cópia ligada ao mesmo item do site segue no ar", () => {
    expect(outraLinhaPrecisaDoItem(copiaSobrando, [copiaSobrando, original])).toBe(true);
  });

  it("false quando a outra cópia também está desativada ou indisponível", () => {
    expect(
      outraLinhaPrecisaDoItem(copiaSobrando, [copiaSobrando, { ...original, active: false }]),
    ).toBe(false);
    expect(
      outraLinhaPrecisaDoItem(copiaSobrando, [copiaSobrando, { ...original, available: false }]),
    ).toBe(false);
  });

  it("false quando não há outra linha ligada ao item, ou o item não tem ligação", () => {
    expect(outraLinhaPrecisaDoItem(copiaSobrando, [copiaSobrando])).toBe(false);
    expect(outraLinhaPrecisaDoItem({ id: "x", external_id: null }, [original])).toBe(false);
    expect(
      outraLinhaPrecisaDoItem(copiaSobrando, [
        copiaSobrando,
        { id: "c", external_id: "outro", active: true },
      ]),
    ).toBe(false);
  });
});
