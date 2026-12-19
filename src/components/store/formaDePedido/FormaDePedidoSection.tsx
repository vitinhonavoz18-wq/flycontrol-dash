/**
 * Minha Loja → Comportamento → "Tipo de estabelecimento e forma de pedido".
 *
 * O caminho do lojista, sempre com consentimento:
 *   1. escolhe o nicho numa lista com ícone e como o cliente vai pedir;
 *   2. vê a PRÉVIA do cardápio dele com o fluxo do nicho e simula um pedido
 *      inteiro (nada é gravado);
 *   3. revisa o que será ajustado (categoria por categoria) — pode trocar;
 *   4. confirma em "Aplicar esta forma de pedido". Sem esse clique, nada muda.
 *
 * Depois pode ajustar as regras, revisar as categorias ou voltar ao genérico.
 * Esta tela não grava sozinha: quem grava é `onSalvar`, o mesmo caminho das
 * outras configurações da loja (banco do painel + ficha enviada ao site).
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Beef,
  CakeSlice,
  Coffee,
  Fish,
  IceCreamCone,
  Loader2,
  Pill,
  Pizza,
  Sandwich,
  ShoppingBasket,
  Store,
  UtensilsCrossed,
  Wine,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import {
  CHAVE_DA_FORMA,
  catalogoDasLinhas,
  lerFormaDePedido,
  MODELOS,
  NICHOS,
  type CatalogoDaLoja,
  type FormaDePedido,
  type Nicho,
} from "@/lib/site/formaDePedido";
import { formaParaGravar, prepararPrevia } from "@/lib/site/exemplosDeFormaDePedido";
import { layoutPorId } from "@/lib/menu/layouts";
import { PreviaDoCardapio } from "./PreviaDoCardapio";
import { AjustesDaForma } from "./AjustesDaForma";

export const ICONES_DOS_NICHOS: Record<string, LucideIcon> = {
  Pizza,
  IceCreamCone,
  Beef,
  Fish,
  UtensilsCrossed,
  Sandwich,
  CakeSlice,
  Wine,
  ShoppingBasket,
  Pill,
  Coffee,
  Store,
};

export type MudancaDaForma = {
  /** `null` = voltar ao genérico (apaga a escolha, inclusive no site). */
  [CHAVE_DA_FORMA]: FormaDePedido | null;
  menu_layout?: string;
};

export async function carregarCatalogoDoPainel(pizzeriaId: string): Promise<CatalogoDaLoja> {
  const [c, p, t, e] = await Promise.all([
    supabase.from("menu_categories").select("*").eq("pizzeria_id", pizzeriaId),
    supabase.from("menu_products").select("*").eq("pizzeria_id", pizzeriaId),
    supabase.from("pizzeria_pizza_sizes").select("*").eq("pizzeria_id", pizzeriaId),
    supabase.from("menu_extras").select("*").eq("pizzeria_id", pizzeriaId),
  ]);
  const erro = c.error || p.error || t.error || e.error;
  if (erro) throw new Error(erro.message);
  return catalogoDasLinhas({
    categorias: c.data ?? [],
    produtos: p.data ?? [],
    tamanhos: t.data ?? [],
    complementos: e.data ?? [],
  });
}

function dataCurta(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) || d.getTime() === 0 ? "" : d.toLocaleDateString("pt-BR");
}

export function FormaDePedidoSection({
  pizzeriaId,
  siteSettings,
  onSalvar,
  carregarCatalogo = carregarCatalogoDoPainel,
  agora,
}: {
  pizzeriaId: string;
  siteSettings: Record<string, unknown> | null | undefined;
  onSalvar: (mudanca: MudancaDaForma) => Promise<boolean>;
  carregarCatalogo?: (pizzeriaId: string) => Promise<CatalogoDaLoja>;
  /** Para testes: relógio fixo. */
  agora?: Date;
}) {
  const atual = useMemo(() => lerFormaDePedido(siteSettings), [siteSettings]);
  const [catalogo, setCatalogo] = useState<CatalogoDaLoja | null>(null);
  const [erroDoCatalogo, setErroDoCatalogo] = useState<string | null>(null);

  const [escolhido, setEscolhido] = useState<Nicho | null>(null);
  const [passo, setPasso] = useState<"previa" | "revisao">("previa");
  const [trocas, setTrocas] = useState<Record<string, Nicho>>({});
  const [trocarLayout, setTrocarLayout] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [ajustando, setAjustando] = useState(false);
  const [confirmarGenerico, setConfirmarGenerico] = useState(false);

  useEffect(() => {
    let vivo = true;
    carregarCatalogo(pizzeriaId)
      .then((c) => vivo && setCatalogo(c))
      .catch((e) => vivo && setErroDoCatalogo(String(e?.message ?? e)));
    return () => {
      vivo = false;
    };
  }, [pizzeriaId, carregarCatalogo]);

  const previa = useMemo(
    () =>
      escolhido && catalogo
        ? prepararPrevia(escolhido, catalogo, {
            agora: agora ?? new Date(),
            trocas,
            anterior: atual,
          })
        : null,
    [escolhido, catalogo, trocas, atual, agora],
  );

  const layoutAtual = (siteSettings as Record<string, unknown> | null)?.menu_layout;

  const abrir = (n: Nicho, inicio: "previa" | "revisao" = "previa") => {
    setEscolhido(n);
    setPasso(inicio);
    // Revisar o nicho que já está em uso parte das escolhas gravadas.
    setTrocas(n === atual?.nicho && inicio === "revisao" ? revisaoDoAtual(atual, catalogo) : {});
    const sugerido = MODELOS[n].layoutSugerido;
    setTrocarLayout(!layoutPorId(layoutAtual) && sugerido !== "generic");
  };

  const fechar = () => {
    setEscolhido(null);
    setTrocas({});
  };

  const aplicar = async () => {
    if (!previa || !escolhido) return;
    setSalvando(true);
    const forma = formaParaGravar(previa);
    // Genérico sem nenhuma categoria em outro fluxo = não ter forma nenhuma:
    // a loja volta EXATAMENTE ao comportamento de antes.
    const semNada = escolhido === "generico" && !Object.keys(forma.categorias).length;
    const mudanca: MudancaDaForma = { [CHAVE_DA_FORMA]: semNada ? null : forma };
    if (trocarLayout) mudanca.menu_layout = MODELOS[escolhido].layoutSugerido;
    const ok = await onSalvar(mudanca);
    setSalvando(false);
    if (ok) fechar();
  };

  const voltarAoGenerico = async () => {
    setSalvando(true);
    await onSalvar({ [CHAVE_DA_FORMA]: null });
    setSalvando(false);
    setConfirmarGenerico(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Workflow className="h-4 w-4 text-primary" /> Tipo de estabelecimento e forma de pedido
        </CardTitle>
        <CardDescription>
          Escolha o tipo do seu negócio para o cliente montar o pedido do jeito típico dele (pizza
          por tamanho e sabores, açaí por copo e acompanhamentos...). Você vê a prévia e só muda
          quando confirmar.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm">
          <span className="text-muted-foreground">Em uso agora:</span>
          <Badge variant={atual ? "default" : "outline"}>
            {atual ? MODELOS[atual.nicho].nome : "Genérico (padrão atual)"}
          </Badge>
          {atual && dataCurta(atual.aplicado_em) && (
            <span className="text-xs text-muted-foreground">
              desde {dataCurta(atual.aplicado_em)}
            </span>
          )}
          {!atual && (
            <span className="w-full text-xs text-muted-foreground">
              Nenhuma forma escolhida: o cardápio segue exatamente como está hoje.
            </span>
          )}
        </div>

        {atual && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-[44px]"
              onClick={() => setAjustando(true)}
            >
              Ajustar regras
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-[44px]"
              disabled={!catalogo}
              onClick={() => abrir(atual.nicho, "revisao")}
            >
              Revisar categorias
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-[44px] text-destructive"
              onClick={() => setConfirmarGenerico(true)}
            >
              Voltar ao genérico
            </Button>
          </div>
        )}

        {erroDoCatalogo && (
          <p className="text-xs text-destructive">
            Não consegui carregar o cardápio para a prévia: {erroDoCatalogo}
          </p>
        )}

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="list" aria-label="Nichos">
          {NICHOS.map((n) => {
            const m = MODELOS[n];
            const Icone = ICONES_DOS_NICHOS[m.icone] ?? Store;
            const emUso = (atual?.nicho ?? "generico") === n && (!!atual || n === "generico");
            return (
              <button
                key={n}
                type="button"
                role="listitem"
                disabled={!catalogo}
                onClick={() => abrir(n)}
                className={`flex min-h-[88px] items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted disabled:opacity-60 ${
                  emUso ? "border-primary ring-1 ring-primary" : "border-border"
                }`}
                data-nicho={n}
              >
                <Icone className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                    <span className="break-words">{m.nome}</span>
                    {emUso && <Badge className="text-[10px]">Em uso</Badge>}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{m.resumo}</span>
                </span>
              </button>
            );
          })}
        </div>
        {!catalogo && !erroDoCatalogo && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando seu cardápio para a
            prévia...
          </p>
        )}
      </CardContent>

      <Dialog open={!!escolhido} onOpenChange={(v) => !v && !salvando && fechar()}>
        <DialogContent className="max-h-[95vh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto p-3 sm:p-6">
          {escolhido && previa && (
            <>
              <DialogHeader>
                <DialogTitle className="break-words pr-6">
                  {passo === "previa" ? "Prévia" : "O que será ajustado"}: {MODELOS[escolhido].nome}
                </DialogTitle>
                <DialogDescription>
                  {passo === "previa"
                    ? "Toque nos produtos e simule um pedido inteiro. Nada é gravado e nenhum pedido é criado."
                    : "Confira para qual fluxo vai cada categoria. Você pode trocar. Só muda quando você aplicar."}
                </DialogDescription>
              </DialogHeader>

              {passo === "previa" ? (
                <PreviaDoCardapio
                  key={`${escolhido}-${JSON.stringify(trocas)}`}
                  catalogo={previa.catalogo}
                  forma={previa.forma}
                  usaExemplos={previa.usaExemplos}
                  agora={agora}
                />
              ) : (
                <RevisaoDoMapeamento
                  nicho={escolhido}
                  plano={previa.plano}
                  trocas={trocas}
                  setTrocas={setTrocas}
                />
              )}

              {passo === "revisao" && (
                <div className="flex items-start gap-2 rounded-md border border-border p-3">
                  <Checkbox
                    id="trocar-layout"
                    checked={trocarLayout}
                    onCheckedChange={(v) => setTrocarLayout(v === true)}
                  />
                  <Label htmlFor="trocar-layout" className="text-xs font-normal leading-snug">
                    Usar também o layout de cardápio “
                    {layoutPorId(MODELOS[escolhido].layoutSugerido)?.nome ?? "Padrão"}”
                    {layoutPorId(layoutAtual) ? ` (hoje: ${layoutPorId(layoutAtual)!.nome})` : ""}.
                    Desmarcado, o layout atual continua.
                  </Label>
                </div>
              )}

              <DialogFooter className="flex-col gap-2 sm:flex-row">
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-[44px]"
                  onClick={fechar}
                  disabled={salvando}
                >
                  Cancelar
                </Button>
                {passo === "previa" ? (
                  <Button
                    type="button"
                    className="min-h-[44px]"
                    onClick={() => setPasso("revisao")}
                  >
                    Continuar: ver o que será ajustado
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-[44px]"
                      onClick={() => setPasso("previa")}
                      disabled={salvando}
                    >
                      Voltar à prévia
                    </Button>
                    <Button
                      type="button"
                      className="min-h-[44px]"
                      onClick={aplicar}
                      disabled={salvando}
                    >
                      {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                      Aplicar esta forma de pedido
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {atual && catalogo && (
        <AjustesDaForma
          aberto={ajustando}
          onFechar={() => setAjustando(false)}
          forma={atual}
          catalogo={catalogo}
          agora={agora}
          onSalvar={async (forma) => {
            const ok = await onSalvar({ [CHAVE_DA_FORMA]: forma });
            if (ok) setAjustando(false);
            return ok;
          }}
        />
      )}

      <AlertDialog open={confirmarGenerico} onOpenChange={setConfirmarGenerico}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Voltar ao fluxo genérico?</AlertDialogTitle>
            <AlertDialogDescription>
              O cardápio volta a funcionar como antes de escolher o nicho: produto → adicionais →
              observação. Nenhum produto é apagado. Você pode escolher um nicho de novo quando
              quiser.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={salvando}>Manter como está</AlertDialogCancel>
            <AlertDialogAction onClick={voltarAoGenerico} disabled={salvando}>
              Voltar ao genérico
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** Ao revisar o nicho em uso, parte das categorias como estão gravadas. */
function revisaoDoAtual(
  atual: FormaDePedido,
  catalogo: CatalogoDaLoja | null,
): Record<string, Nicho> {
  const trocas: Record<string, Nicho> = {};
  for (const c of catalogo?.categorias ?? []) trocas[c.id] = atual.categorias[c.id] ?? "generico";
  return trocas;
}

function RevisaoDoMapeamento({
  nicho,
  plano,
  trocas,
  setTrocas,
}: {
  nicho: Nicho;
  plano: ReturnType<typeof prepararPrevia>["plano"];
  trocas: Record<string, Nicho>;
  setTrocas: React.Dispatch<React.SetStateAction<Record<string, Nicho>>>;
}) {
  const opcoes: Nicho[] = [...new Set<Nicho>([nicho, ...NICHOS.filter((n) => n !== nicho)])];
  const noFluxo = plano.categorias
    .filter((c) => (trocas[c.categoriaId] ?? c.destino) !== "generico")
    .reduce((s, c) => s + c.produtos, 0);
  return (
    <div className="space-y-3">
      <ul className="space-y-1 rounded-md bg-muted/50 p-3 text-xs">
        {plano.explicacoes.map((e, i) => (
          <li key={i}>• {e}</li>
        ))}
      </ul>
      {plano.categorias.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Sua loja ainda não tem categorias. Quando você criar, elas usam o fluxo genérico até você
          revisar aqui.
        </p>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {plano.categorias.map((c) => {
            const destino = trocas[c.categoriaId] ?? c.destino;
            return (
              <div
                key={c.categoriaId}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold">
                    {c.nome}{" "}
                    <span className="font-normal text-muted-foreground">
                      ({c.produtos} produto{c.produtos === 1 ? "" : "s"})
                    </span>
                  </p>
                  {c.exemplos.length > 0 && (
                    <p className="break-words text-[11px] text-muted-foreground">
                      {c.exemplos.join(", ")}
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">{c.motivo}</p>
                </div>
                <select
                  aria-label={`Fluxo da categoria ${c.nome}`}
                  className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm sm:w-56"
                  value={destino}
                  onChange={(e) =>
                    setTrocas((t) => ({ ...t, [c.categoriaId]: e.target.value as Nicho }))
                  }
                >
                  {opcoes.map((n) => (
                    <option key={n} value={n}>
                      {n === "generico" ? "Fluxo genérico (como hoje)" : MODELOS[n].nome}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Resumo: {noFluxo} produto(s) com fluxo próprio, {plano.noFluxo + plano.noGenerico - noFluxo}{" "}
        no fluxo genérico, nenhum removido.
      </p>
    </div>
  );
}
