/**
 * A PRÉVIA do cardápio com a forma de pedido proposta — numa moldura de
 * celular. O lojista toca nos produtos, monta, põe no carrinho (itens de
 * fluxos diferentes juntos) e "finaliza": vê a comanda como a cozinha veria.
 *
 * NADA AQUI GRAVA. Não há chamada ao banco, ao site ou à API de pedidos:
 * é tudo memória da tela. Fechar a prévia joga tudo fora.
 */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ShoppingCart, Trash2, FlaskConical, ArrowLeft } from "lucide-react";
import { formatarCentavos } from "@/lib/pizza/motorDePreco";
import {
  fichaDoItem,
  MODELOS,
  nichoDaCategoria,
  type CatalogoDaLoja,
  type FormaDePedido,
  type ProdutoDoCatalogo,
  type ResultadoDaMontagem,
} from "@/lib/site/formaDePedido";
import { ehExemplo } from "@/lib/site/exemplosDeFormaDePedido";
import { MontadorDeItem } from "./MontadorDeItem";

type ItemDoCarrinho = { chave: number; nome: string; resultado: ResultadoDaMontagem };

export function PreviaDoCardapio({
  catalogo,
  forma,
  usaExemplos,
  agora,
}: {
  catalogo: CatalogoDaLoja;
  forma: FormaDePedido | null;
  usaExemplos: boolean;
  agora?: Date;
}) {
  const [produto, setProduto] = useState<ProdutoDoCatalogo | null>(null);
  const [carrinho, setCarrinho] = useState<ItemDoCarrinho[]>([]);
  const [verCarrinho, setVerCarrinho] = useState(false);
  const [comanda, setComanda] = useState<string | null>(null);

  // Pizzaria: os sabores aparecem como "monte sua pizza" — um cartão por
  // sabor, que abre o montador com o sabor tocado já escolhido.
  const secoes = useMemo(() => {
    return catalogo.categorias
      .filter((c) => c.ativa)
      .map((c) => ({
        categoria: c,
        nicho: nichoDaCategoria(forma, c.id),
        produtos: catalogo.produtos.filter((p) => p.categoriaId === c.id),
      }))
      .filter((s) => s.produtos.length > 0)
      .sort((a, b) => {
        const ex = (x: typeof a) => (ehExemplo(x.categoria.id) ? 0 : 1);
        const fl = (x: typeof a) => (x.nicho === "generico" ? 1 : 0);
        return ex(a) - ex(b) || fl(a) - fl(b);
      });
  }, [catalogo, forma]);

  const ficha = useMemo(
    () =>
      produto
        ? fichaDoItem(forma, nichoDaCategoria(forma, produto.categoriaId), produto, catalogo)
        : null,
    [produto, forma, catalogo],
  );

  const total = carrinho.reduce((s, i) => s + i.resultado.totalCentavos, 0);

  return (
    <div
      className="mx-auto flex h-[560px] w-full max-w-[380px] flex-col overflow-hidden rounded-[22px] border-4 border-foreground/80 bg-background shadow-lg"
      data-testid="previa-do-cardapio"
    >
      <div className="flex items-center gap-1.5 bg-amber-100 px-3 py-1.5 text-[11px] font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
        <FlaskConical className="h-3.5 w-3.5 shrink-0" />
        Simulação — nenhum pedido de verdade é criado.
      </div>

      {ficha ? (
        <div className="min-h-0 flex-1">
          <MontadorDeItem
            key={ficha.produto.id}
            ficha={ficha}
            agora={agora}
            saborInicial={
              ficha.etapas.some((e) => e.tipo === "sabores") ? ficha.produto.id : undefined
            }
            onCancelar={() => setProduto(null)}
            onAdicionar={(resultado) => {
              setCarrinho((c) => [
                ...c,
                { chave: Date.now() + c.length, nome: ficha.produto.nome, resultado },
              ]);
              setProduto(null);
            }}
          />
        </div>
      ) : verCarrinho ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-9 w-9"
              aria-label="Voltar ao cardápio"
              onClick={() => {
                setVerCarrinho(false);
                setComanda(null);
              }}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <p className="text-sm font-bold">Carrinho (simulação)</p>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {comanda ? (
              <>
                <p className="text-xs font-semibold text-muted-foreground">
                  Assim a cozinha veria este pedido (no painel, na impressão e na notificação):
                </p>
                <pre className="whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-sans text-xs">
                  {comanda}
                </pre>
                <p className="text-[11px] text-muted-foreground">
                  Nenhum pedido foi criado. Isto é só a prévia.
                </p>
              </>
            ) : carrinho.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">Carrinho vazio.</p>
            ) : (
              carrinho.map((i) => (
                <div key={i.chave} className="rounded-md border border-border p-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="break-words text-sm font-semibold">
                      {i.resultado.quantidade}x {i.nome}
                    </p>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 shrink-0"
                      aria-label={`Remover ${i.nome}`}
                      onClick={() => setCarrinho((c) => c.filter((x) => x.chave !== i.chave))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {i.resultado.linhas.map((l, k) => (
                    <p key={k} className="break-words text-[11px] text-muted-foreground">
                      {l.titulo}: {l.texto}
                    </p>
                  ))}
                  <p className="mt-1 text-right text-xs font-bold">
                    {formatarCentavos(i.resultado.totalCentavos)}
                  </p>
                </div>
              ))
            )}
          </div>
          <div className="space-y-2 border-t border-border p-3">
            <div className="flex justify-between text-sm">
              <span>Total</span>
              <span className="font-bold">{formatarCentavos(total)}</span>
            </div>
            {!comanda && (
              <Button
                type="button"
                className="min-h-[44px] w-full"
                disabled={!carrinho.length}
                onClick={() =>
                  setComanda(
                    carrinho
                      .map(
                        (i) =>
                          `${i.resultado.quantidade}x ${i.resultado.descricao}\n= ${formatarCentavos(i.resultado.totalCentavos)}`,
                      )
                      .join("\n\n") + `\n\nTOTAL: ${formatarCentavos(total)}`,
                  )
                }
              >
                Finalizar (simulação)
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {usaExemplos && (
              <p className="mb-2 rounded-md border border-dashed border-amber-500 p-2 text-[11px] text-amber-800 dark:text-amber-200">
                Sua loja ainda não tem produto que se encaixe neste nicho. Os itens marcados como{" "}
                <strong>Exemplo</strong> são só para você ver como fica — não vão para o cardápio.
              </p>
            )}
            {secoes.length === 0 && (
              <p className="py-8 text-center text-xs text-muted-foreground">
                Nenhum produto ativo no cardápio ainda.
              </p>
            )}
            {secoes.map((s) => (
              <section key={s.categoria.id} className="mb-4">
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  <h3 className="break-words text-sm font-bold">{s.categoria.nome}</h3>
                  <Badge
                    variant={s.nicho === "generico" ? "outline" : "default"}
                    className="text-[10px]"
                  >
                    {s.nicho === "generico"
                      ? "Fluxo simples"
                      : MODELOS[s.nicho].nome.split(" /")[0]}
                  </Badge>
                </div>
                <div className="grid gap-1.5">
                  {s.produtos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!p.disponivel}
                      onClick={() => setProduto(p)}
                      className="flex min-h-[48px] items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                    >
                      <span className="min-w-0 break-words">
                        {p.nome}
                        {ehExemplo(p.id) && (
                          <Badge
                            variant="outline"
                            className="ml-1.5 border-amber-500 text-[10px] text-amber-700"
                          >
                            Exemplo
                          </Badge>
                        )}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {!p.disponivel
                          ? "Indisponível"
                          : s.nicho === "pizzaria"
                            ? "Montar"
                            : p.precoCentavos > 0
                              ? formatarCentavos(p.precoCentavos) +
                                ((forma?.regras.produtos_por_peso ?? []).includes(p.id)
                                  ? "/kg"
                                  : "")
                              : "Montar"}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
          <div className="border-t border-border p-3">
            <Button
              type="button"
              variant={carrinho.length ? "default" : "outline"}
              className="min-h-[44px] w-full"
              onClick={() => setVerCarrinho(true)}
            >
              <ShoppingCart className="mr-1.5 h-4 w-4" />
              Carrinho ({carrinho.length}) · {formatarCentavos(total)}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
