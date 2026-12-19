/**
 * Ajustes da forma de pedido — "o modelo é o ponto de partida, não uma
 * camisa de força". O lojista liga/desliga etapas, muda mínimo e máximo,
 * diz o que é obrigatório, dá preço às opções fixas (ex.: leite vegetal +R$ 3)
 * e, na pizzaria, quantos sabores e como cobra (maior sabor ou média).
 *
 * Tudo é conferido pelo mesmo `conferirFormaDePedido` que confere a
 * integração antes de gravar; e dá para ver a prévia com os ajustes antes de
 * salvar.
 */
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Loader2, Plus, Trash2, Eye, EyeOff } from "lucide-react";
import { formatarCentavos, reaisParaCentavos } from "@/lib/pizza/motorDePreco";
import {
  conferirFormaDePedido,
  MODELOS,
  type AjusteDeEtapa,
  type CatalogoDaLoja,
  type FormaDePedido,
  type Nicho,
  type OpcaoFixa,
} from "@/lib/site/formaDePedido";
import { PreviaDoCardapio } from "./PreviaDoCardapio";

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function AjustesDaForma({
  aberto,
  onFechar,
  forma,
  catalogo,
  onSalvar,
  agora,
}: {
  aberto: boolean;
  onFechar: () => void;
  forma: FormaDePedido;
  catalogo: CatalogoDaLoja;
  onSalvar: (forma: FormaDePedido) => Promise<boolean>;
  agora?: Date;
}) {
  const [rascunho, setRascunho] = useState<FormaDePedido>(() => clone(forma));
  const [salvando, setSalvando] = useState(false);
  const [verPrevia, setVerPrevia] = useState(false);

  useEffect(() => {
    if (aberto) {
      setRascunho(clone(forma));
      setVerPrevia(false);
    }
  }, [aberto, forma]);

  const nichosEmUso = useMemo(() => {
    const s = new Set<Nicho>([rascunho.nicho, ...Object.values(rascunho.categorias)]);
    if (s.size > 1) s.delete("generico");
    return [...s];
  }, [rascunho]);

  const { problemas } = useMemo(() => conferirFormaDePedido(rascunho), [rascunho]);

  const ajuste = (n: Nicho, etapa: string): AjusteDeEtapa => rascunho.ajustes[n]?.[etapa] ?? {};
  const mudar = (n: Nicho, etapa: string, patch: Partial<AjusteDeEtapa>) =>
    setRascunho((r) => {
      const novo = clone(r);
      const atual = { ...(novo.ajustes[n]?.[etapa] ?? {}), ...patch };
      for (const k of Object.keys(atual) as (keyof AjusteDeEtapa)[])
        if (atual[k] === undefined) delete atual[k];
      novo.ajustes[n] = { ...(novo.ajustes[n] ?? {}), [etapa]: atual };
      return novo;
    });
  const mudarRegras = (patch: Partial<FormaDePedido["regras"]>) =>
    setRascunho((r) => {
      const regras = { ...r.regras, ...patch };
      for (const k of Object.keys(regras) as (keyof typeof regras)[])
        if (regras[k] === undefined) delete regras[k];
      return { ...r, regras };
    });

  const temPizza = nichosEmUso.includes("pizzaria");
  const temPeso = nichosEmUso.some((n) => MODELOS[n].etapas.some((e) => e.tipo === "peso"));

  const salvar = async () => {
    if (problemas.length) return;
    setSalvando(true);
    await onSalvar(rascunho);
    setSalvando(false);
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && !salvando && onFechar()}>
      <DialogContent className="max-h-[95vh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto p-3 sm:p-6">
        <DialogHeader>
          <DialogTitle>Ajustar regras da forma de pedido</DialogTitle>
          <DialogDescription>
            O modelo é só o ponto de partida. Mude o que precisar; nada muda no cardápio até você
            salvar.
          </DialogDescription>
        </DialogHeader>

        {temPizza && (
          <section className="space-y-2 rounded-md border border-border p-3">
            <p className="text-sm font-semibold">Pizza</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label className="text-xs">Máximo de sabores (frações)</Label>
                <select
                  className="mt-1 h-11 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={rascunho.regras.max_fracoes ?? MODELOS.pizzaria.regras.sabores!.maxFracoes}
                  onChange={(e) => mudarRegras({ max_fracoes: Number(e.target.value) })}
                  aria-label="Máximo de sabores"
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? "1 (inteira)" : `${n} sabores`}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  O limite de cada tamanho (Cardápio → Tamanhos) também vale: o menor manda.
                </p>
              </div>
              <div>
                <Label className="text-xs">Preço com mais de um sabor</Label>
                <select
                  className="mt-1 h-11 w-full rounded-md border border-input bg-background px-2 text-sm"
                  value={rascunho.regras.regra_preco_sabores ?? "maior_preco"}
                  onChange={(e) =>
                    mudarRegras({
                      regra_preco_sabores: e.target.value as "maior_preco" | "media_ponderada",
                    })
                  }
                  aria-label="Regra de preço dos sabores"
                >
                  <option value="maior_preco">Pelo sabor mais caro</option>
                  <option value="media_ponderada">Pela média dos sabores</option>
                </select>
              </div>
            </div>
          </section>
        )}

        {temPeso && (
          <section className="space-y-2 rounded-md border border-border p-3">
            <p className="text-sm font-semibold">Venda por peso</p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["peso_minimo_g", "Mínimo (g)"],
                  ["peso_maximo_g", "Máximo (g)"],
                  ["peso_passo_g", "De quanto em quanto (g)"],
                ] as const
              ).map(([k, rotulo]) => (
                <div key={k}>
                  <Label className="text-[11px]">{rotulo}</Label>
                  <Input
                    type="number"
                    inputMode="numeric"
                    className="mt-1 h-11"
                    value={rascunho.regras[k] ?? ""}
                    placeholder="padrão"
                    onChange={(e) =>
                      mudarRegras({
                        [k]: e.target.value === "" ? undefined : Number(e.target.value),
                      })
                    }
                  />
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Produtos vendidos por peso (o preço cadastrado vira o preço do quilo):
            </p>
            <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-border p-2">
              {catalogo.produtos
                .filter((p) => p.tipo !== "beverage")
                .map((p) => {
                  const marcado = (rascunho.regras.produtos_por_peso ?? []).includes(p.id);
                  return (
                    <label key={p.id} className="flex min-h-[36px] items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={marcado}
                        onChange={() => {
                          const lista = new Set(rascunho.regras.produtos_por_peso ?? []);
                          if (marcado) lista.delete(p.id);
                          else lista.add(p.id);
                          mudarRegras({ produtos_por_peso: [...lista] });
                        }}
                      />
                      <span className="break-words">{p.nome}</span>
                    </label>
                  );
                })}
            </div>
          </section>
        )}

        {nichosEmUso.map((n) => (
          <section key={n} className="space-y-2">
            <p className="text-sm font-semibold">{MODELOS[n].nome}</p>
            {MODELOS[n].etapas.map((base) => {
              const a = ajuste(n, base.id);
              const ativa = a.ativa !== false;
              const grupo =
                base.tipo === "escolha" || base.tipo === "sabores" || base.tipo === "remover";
              const lista = base.tipo === "tamanho" || base.tipo === "escolha";
              return (
                <div key={base.id} className="space-y-2 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="break-words text-sm font-medium">{base.titulo}</p>
                    <label className="flex items-center gap-2 text-xs">
                      Usar esta etapa
                      <Switch
                        checked={ativa}
                        onCheckedChange={(v) => mudar(n, base.id, { ativa: v ? undefined : false })}
                        aria-label={`Usar a etapa ${base.titulo}`}
                      />
                    </label>
                  </div>
                  {ativa && (
                    <>
                      {base.tipo !== "anexo" && base.tipo !== "observacao" && (
                        <label className="flex items-center gap-2 text-xs">
                          <Switch
                            checked={a.obrigatoria ?? base.obrigatoria}
                            onCheckedChange={(v) => mudar(n, base.id, { obrigatoria: v })}
                            aria-label={`${base.titulo} obrigatória`}
                          />
                          Obrigatória
                        </label>
                      )}
                      {grupo && base.tipo !== "sabores" && (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <Label className="text-[11px]">Mínimo de escolhas</Label>
                            <Input
                              type="number"
                              inputMode="numeric"
                              className="mt-1 h-11"
                              value={a.min ?? base.min}
                              onChange={(e) => mudar(n, base.id, { min: Number(e.target.value) })}
                            />
                          </div>
                          <div>
                            <Label className="text-[11px]">Máximo (vazio = sem limite)</Label>
                            <Input
                              type="number"
                              inputMode="numeric"
                              className="mt-1 h-11"
                              value={(a.max !== undefined ? a.max : base.max) ?? ""}
                              onChange={(e) =>
                                mudar(n, base.id, {
                                  max: e.target.value === "" ? null : Number(e.target.value),
                                })
                              }
                            />
                          </div>
                        </div>
                      )}
                      {base.tipo === "texto" && (
                        <div>
                          <Label className="text-[11px]">Máximo de letras</Label>
                          <Input
                            type="number"
                            className="mt-1 h-11"
                            value={a.maxCaracteres ?? base.maxCaracteres ?? ""}
                            onChange={(e) =>
                              mudar(n, base.id, { maxCaracteres: Number(e.target.value) })
                            }
                          />
                        </div>
                      )}
                      {base.tipo === "agendamento" && (
                        <div>
                          <Label className="text-[11px]">Antecedência mínima (horas)</Label>
                          <Input
                            type="number"
                            className="mt-1 h-11"
                            value={a.antecedenciaHoras ?? base.antecedenciaHoras ?? 0}
                            onChange={(e) =>
                              mudar(n, base.id, { antecedenciaHoras: Number(e.target.value) })
                            }
                          />
                        </div>
                      )}
                      {lista && (
                        <ListaDeOpcoes
                          fonte={base.fonte}
                          opcoes={a.opcoes}
                          sugeridas={base.opcoes ?? []}
                          onMudar={(opcoes) => mudar(n, base.id, { opcoes })}
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </section>
        ))}

        {problemas.length > 0 && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            <p className="font-semibold">Corrija antes de salvar:</p>
            {problemas.map((p, i) => (
              <p key={i}>• {p.mensagem}</p>
            ))}
          </div>
        )}

        <Button
          type="button"
          variant="outline"
          className="min-h-[44px]"
          onClick={() => setVerPrevia((v) => !v)}
        >
          {verPrevia ? <EyeOff className="mr-1.5 h-4 w-4" /> : <Eye className="mr-1.5 h-4 w-4" />}
          {verPrevia ? "Esconder prévia" : "Ver prévia com estes ajustes"}
        </Button>
        {verPrevia && !problemas.length && (
          <PreviaDoCardapio
            catalogo={catalogo}
            forma={rascunho}
            usaExemplos={false}
            agora={agora}
          />
        )}

        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="ghost"
            className="min-h-[44px]"
            onClick={onFechar}
            disabled={salvando}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            className="min-h-[44px]"
            onClick={salvar}
            disabled={salvando || problemas.length > 0}
          >
            {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Salvar ajustes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FONTES: Record<string, string> = {
  tamanhos: "Cardápio → Tamanhos",
  variacoes: "Cardápio → Adicionais (tipo borda/variação)",
  adicionais: "Cardápio → Adicionais",
  adicionais_gratis: "Cardápio → Adicionais com preço zero",
  adicionais_pagos: "Cardápio → Adicionais com preço",
  bebidas: "as bebidas do cardápio",
};

/**
 * Lista própria de opções. Quando a etapa lê do cadastro da loja (tamanhos,
 * adicionais...), a lista própria só é usada se o lojista quiser substituir.
 */
function ListaDeOpcoes({
  fonte,
  opcoes,
  sugeridas,
  onMudar,
}: {
  fonte?: string;
  opcoes: OpcaoFixa[] | undefined;
  sugeridas: OpcaoFixa[];
  onMudar: (o: OpcaoFixa[] | undefined) => void;
}) {
  const daLoja = fonte && fonte !== "fixas" ? FONTES[fonte] : null;
  const usando = opcoes ?? null;
  if (!usando) {
    return (
      <div className="text-[11px] text-muted-foreground">
        {daLoja ? (
          <>
            Opções vêm de {daLoja}
            {sugeridas.length
              ? ` (se estiver vazio, usa: ${sugeridas.map((o) => o.nome).join(", ")})`
              : ""}
            .
          </>
        ) : (
          <>
            Opções: {sugeridas.length ? sugeridas.map((o) => o.nome).join(", ") : "nenhuma ainda"}.
          </>
        )}{" "}
        <button
          type="button"
          className="font-medium text-primary underline-offset-2 hover:underline"
          onClick={() =>
            onMudar(sugeridas.length ? sugeridas : [{ nome: "Nova opção", precoCentavos: 0 }])
          }
        >
          {daLoja ? "Usar uma lista própria" : "Editar opções e preços"}
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {usando.map((o, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            className="h-10 min-w-0 flex-1"
            value={o.nome}
            aria-label="Nome da opção"
            onChange={(e) =>
              onMudar(usando.map((x, k) => (k === i ? { ...x, nome: e.target.value } : x)))
            }
          />
          <Input
            className="h-10 w-24"
            inputMode="decimal"
            aria-label={`Preço de ${o.nome}`}
            defaultValue={
              o.precoCentavos ? formatarCentavos(o.precoCentavos).replace("R$ ", "") : ""
            }
            placeholder="0,00"
            onBlur={(e) =>
              onMudar(
                usando.map((x, k) =>
                  k === i
                    ? {
                        ...x,
                        precoCentavos: e.target.value.trim()
                          ? reaisParaCentavos(e.target.value.replace(/\./g, "").replace(",", "."))
                          : 0,
                      }
                    : x,
                ),
              )
            }
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-10 w-10 shrink-0"
            aria-label={`Remover ${o.nome}`}
            onClick={() => onMudar(usando.filter((_, k) => k !== i))}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-[36px]"
          onClick={() =>
            onMudar([...usando, { nome: `Opção ${usando.length + 1}`, precoCentavos: 0 }])
          }
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Opção
        </Button>
        {daLoja && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-[36px]"
            onClick={() => onMudar(undefined)}
          >
            Voltar a usar {daLoja}
          </Button>
        )}
      </div>
    </div>
  );
}
