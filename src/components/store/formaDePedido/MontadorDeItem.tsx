/**
 * O montador de um item, etapa por etapa — como o cliente vai montar no
 * cardápio. No painel ele roda DENTRO DA PRÉVIA: nada é gravado e nenhum
 * pedido é criado. A conta é a do motor (`lib/site/formaDePedido.ts`), a
 * mesma que o site e o servidor usam.
 *
 * Regras de tela pedidas:
 * - uma decisão por vez, com o resumo e o preço atualizando a cada toque;
 * - etapa obrigatória vazia mostra o que falta, sem apagar o que já foi
 *   escolhido;
 * - opção indisponível aparece, mas não pode ser tocada.
 */
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Check,
  AlertCircle,
  Paperclip,
} from "lucide-react";
import { formatarCentavos } from "@/lib/pizza/motorDePreco";
import {
  LIMITES_DA_FORMA,
  MODELOS,
  montarItem,
  type EtapaResolvida,
  type Escolhas,
  type FichaDoItem,
  type ResultadoDaMontagem,
} from "@/lib/site/formaDePedido";

type Props = {
  ficha: FichaDoItem;
  /** Pizza: o sabor tocado no cardápio já entra escolhido. */
  saborInicial?: string;
  agora?: Date;
  onAdicionar: (r: ResultadoDaMontagem, escolhas: Escolhas) => void;
  onCancelar: () => void;
};

const RESUMO = "__resumo__";

export function MontadorDeItem({ ficha, saborInicial, agora, onAdicionar, onCancelar }: Props) {
  const [escolhas, setEscolhas] = useState<Escolhas>(() => ({
    selecoes: {},
    sabores: saborInicial ? [{ id: saborInicial }] : [],
    textos: {},
    quantidade: 1,
    pesoGramas: ficha.porPeso ? ficha.peso.minimoGramas : null,
  }));
  const passos = useMemo(() => [...ficha.etapas.map((e) => e.id), RESUMO], [ficha]);
  const [indice, setIndice] = useState(0);
  const [mostrarErros, setMostrarErros] = useState<Set<string>>(new Set());

  const resultado = useMemo(() => montarItem(ficha, escolhas, { agora }), [ficha, escolhas, agora]);
  const atual = passos[indice];
  const etapa = ficha.etapas.find((e) => e.id === atual) ?? null;
  const errosDa = (id: string) => resultado.erros.filter((e) => e.etapa === id);

  const avancar = () => {
    if (etapa && errosDa(etapa.id).length) {
      setMostrarErros((s) => new Set(s).add(etapa.id));
      return;
    }
    setIndice((i) => Math.min(i + 1, passos.length - 1));
  };

  const adicionar = () => {
    if (!resultado.ok) {
      setMostrarErros(new Set(resultado.erros.map((e) => e.etapa)));
      return;
    }
    onAdicionar(resultado, escolhas);
  };

  const sel = (id: string) => escolhas.selecoes?.[id] ?? [];
  const setSel = (id: string, v: { id: string; quantidade?: number }[]) =>
    setEscolhas((e) => ({ ...e, selecoes: { ...(e.selecoes ?? {}), [id]: v } }));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-border px-3 py-2">
        <p className="break-words text-sm font-bold leading-tight">{ficha.produto.nome}</p>
        <p className="text-[11px] text-muted-foreground">{MODELOS[ficha.nicho].nome}</p>
        <div className="mt-2 flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Etapas">
          {passos.map((p, i) => {
            const e = ficha.etapas.find((x) => x.id === p);
            const comErro = p !== RESUMO && errosDa(p).length > 0 && mostrarErros.has(p);
            return (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={i === indice}
                onClick={() => setIndice(i)}
                className={`min-h-[32px] shrink-0 rounded-full border px-2.5 text-[11px] font-medium ${
                  i === indice
                    ? "border-primary bg-primary text-primary-foreground"
                    : comErro
                      ? "border-destructive text-destructive"
                      : "border-border text-muted-foreground"
                }`}
              >
                {e ? e.titulo : "Resumo"}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {etapa ? (
          <EtapaNaTela
            etapa={etapa}
            ficha={ficha}
            escolhas={escolhas}
            setEscolhas={setEscolhas}
            sel={sel}
            setSel={setSel}
            erros={mostrarErros.has(etapa.id) ? errosDa(etapa.id).map((e) => e.mensagem) : []}
          />
        ) : (
          <div className="space-y-3">
            <p className="text-sm font-semibold">Resumo do item</p>
            <pre className="whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-sans text-xs">
              {resultado.descricao}
            </pre>
            <div className="flex items-center justify-between">
              <span className="text-sm">Quantidade</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="h-9 w-9"
                  aria-label="Diminuir"
                  onClick={() =>
                    setEscolhas((e) => ({ ...e, quantidade: Math.max(1, (e.quantidade ?? 1) - 1) }))
                  }
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="w-6 text-center text-sm font-bold">
                  {escolhas.quantidade ?? 1}
                </span>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="h-9 w-9"
                  aria-label="Aumentar"
                  onClick={() =>
                    setEscolhas((e) => ({
                      ...e,
                      quantidade: Math.min(LIMITES_DA_FORMA.quantidade, (e.quantidade ?? 1) + 1),
                    }))
                  }
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {resultado.erros.length > 0 && mostrarErros.size > 0 && (
              <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-2">
                <p className="text-xs font-semibold text-destructive">Falta resolver:</p>
                {resultado.erros.map((e, i) => (
                  <button
                    key={i}
                    type="button"
                    className="block text-left text-xs text-destructive underline-offset-2 hover:underline"
                    onClick={() => {
                      const pos = passos.indexOf(e.etapa);
                      if (pos >= 0) setIndice(pos);
                    }}
                  >
                    • {e.mensagem}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-border px-3 py-2">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {resultado.pesoAproximado ? "Total aproximado" : "Total do item"}
          </span>
          <span className="font-bold">{formatarCentavos(resultado.totalCentavos)}</span>
        </div>
        <div className="flex gap-2">
          {indice === 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="min-h-[44px] flex-1"
              onClick={onCancelar}
            >
              Cancelar
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="min-h-[44px] flex-1"
              onClick={() => setIndice((i) => Math.max(0, i - 1))}
            >
              <ChevronLeft className="mr-1 h-4 w-4" /> Voltar
            </Button>
          )}
          {atual === RESUMO ? (
            <Button type="button" className="min-h-[44px] flex-1" onClick={adicionar}>
              <Check className="mr-1 h-4 w-4" /> Adicionar
            </Button>
          ) : (
            <Button type="button" className="min-h-[44px] flex-1" onClick={avancar}>
              Próximo <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Erros({ lista }: { lista: string[] }) {
  if (!lista.length) return null;
  return (
    <div className="mb-2 flex items-start gap-1.5 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div>
        {lista.map((m, i) => (
          <p key={i}>{m}</p>
        ))}
      </div>
    </div>
  );
}

function rotuloDoLimite(etapa: EtapaResolvida, escolhidos: number) {
  if (etapa.max === 1) return etapa.obrigatoria ? "Obrigatório · escolha 1" : "Opcional · até 1";
  const max = etapa.max ?? null;
  const partes = [etapa.obrigatoria ? "Obrigatório" : "Opcional"];
  if (etapa.min > 0) partes.push(`mín. ${etapa.min}`);
  if (max) partes.push(`${escolhidos} de ${max}`);
  return partes.join(" · ");
}

function EtapaNaTela({
  etapa,
  ficha,
  escolhas,
  setEscolhas,
  sel,
  setSel,
  erros,
}: {
  etapa: EtapaResolvida;
  ficha: FichaDoItem;
  escolhas: Escolhas;
  setEscolhas: React.Dispatch<React.SetStateAction<Escolhas>>;
  sel: (id: string) => { id: string; quantidade?: number }[];
  setSel: (id: string, v: { id: string; quantidade?: number }[]) => void;
  erros: string[];
}) {
  const cabecalho = (extra?: string) => (
    <div className="mb-2">
      <p className="text-sm font-semibold">{etapa.titulo}</p>
      <p className="text-xs text-muted-foreground">{etapa.ajuda}</p>
      {extra && <p className="mt-0.5 text-[11px] font-medium text-primary">{extra}</p>}
    </div>
  );

  if (etapa.tipo === "sabores") {
    const etapaTamanho = ficha.etapas.find((e) => e.tipo === "tamanho");
    const tamanhoId = etapaTamanho ? escolhas.selecoes?.[etapaTamanho.id]?.[0]?.id : undefined;
    const tamanho = etapaTamanho?.opcoes_resolvidas.find((o) => o.id === tamanhoId);
    const max = Math.min(etapa.max ?? 1, tamanho?.maxSabores ?? etapa.max ?? 1);
    const escolhidos = escolhas.sabores ?? [];
    return (
      <div>
        {cabecalho(
          tamanho
            ? `${escolhidos.length} de ${max} sabor${max > 1 ? "es" : ""}`
            : "Escolha o tamanho primeiro para saber quantos sabores cabem.",
        )}
        <Erros lista={erros} />
        <div className="grid gap-1.5">
          {ficha.sabores.map((s) => {
            const marcado = escolhidos.some((x) => x.id === s.id);
            return (
              <button
                key={s.id}
                type="button"
                disabled={!s.disponivel}
                aria-pressed={marcado}
                onClick={() =>
                  setEscolhas((e) => {
                    const atual = e.sabores ?? [];
                    return {
                      ...e,
                      sabores: marcado
                        ? atual.filter((x) => x.id !== s.id)
                        : [...atual, { id: s.id }],
                    };
                  })
                }
                className={`flex min-h-[44px] items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm ${
                  marcado ? "border-primary bg-primary/10" : "border-border"
                } disabled:opacity-50`}
              >
                <span className="break-words">{s.nome}</span>
                {!s.disponivel ? (
                  <Badge variant="outline">Indisponível</Badge>
                ) : (
                  marcado && <Check className="h-4 w-4 shrink-0 text-primary" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (etapa.tipo === "tamanho" || etapa.tipo === "escolha" || etapa.tipo === "remover") {
    const escolhidos = sel(etapa.id);
    const total = escolhidos.reduce((s, x) => s + (x.quantidade ?? 1), 0);
    const unico = etapa.max === 1;
    return (
      <div>
        {cabecalho(etapa.tipo === "remover" ? "Toque para retirar" : rotuloDoLimite(etapa, total))}
        <Erros lista={erros} />
        <div className="grid gap-1.5">
          {etapa.opcoes_resolvidas.map((o) => {
            const atual = escolhidos.find((x) => x.id === o.id);
            const qtd = atual?.quantidade ?? (atual ? 1 : 0);
            const preco =
              etapa.cobranca === "pago" && etapa.tipo !== "remover" && o.precoCentavos > 0
                ? `+${formatarCentavos(o.precoCentavos)}`
                : etapa.tipo === "tamanho" && o.origem === "loja" && o.precoCentavos > 0
                  ? formatarCentavos(o.precoCentavos)
                  : "";
            const alternar = () => {
              if (!o.disponivel) return;
              if (unico) setSel(etapa.id, atual ? [] : [{ id: o.id }]);
              else
                setSel(
                  etapa.id,
                  atual ? escolhidos.filter((x) => x.id !== o.id) : [...escolhidos, { id: o.id }],
                );
            };
            const repetir = etapa.permiteRepetir && o.maxQuantidade > 1 && qtd > 0;
            return (
              <div
                key={o.id}
                className={`flex min-h-[44px] items-center gap-2 rounded-md border px-3 py-1.5 text-sm ${
                  qtd > 0 ? "border-primary bg-primary/10" : "border-border"
                } ${!o.disponivel ? "opacity-50" : ""}`}
              >
                <button
                  type="button"
                  disabled={!o.disponivel}
                  aria-pressed={qtd > 0}
                  onClick={alternar}
                  className="flex min-h-[40px] flex-1 items-center justify-between gap-2 text-left disabled:cursor-not-allowed"
                >
                  <span
                    className={`break-words ${etapa.tipo === "remover" && qtd ? "line-through" : ""}`}
                  >
                    {etapa.tipo === "remover" && qtd ? `sem ${o.nome}` : o.nome}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {!o.disponivel ? "Indisponível" : preco}
                  </span>
                </button>
                {repetir && (
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      aria-label={`Menos ${o.nome}`}
                      onClick={() =>
                        setSel(
                          etapa.id,
                          qtd <= 1
                            ? escolhidos.filter((x) => x.id !== o.id)
                            : escolhidos.map((x) =>
                                x.id === o.id ? { ...x, quantidade: qtd - 1 } : x,
                              ),
                        )
                      }
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </Button>
                    <span className="w-4 text-center text-xs font-bold">{qtd}</span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      aria-label={`Mais ${o.nome}`}
                      disabled={qtd >= o.maxQuantidade}
                      onClick={() =>
                        setSel(
                          etapa.id,
                          escolhidos.map((x) =>
                            x.id === o.id ? { ...x, quantidade: qtd + 1 } : x,
                          ),
                        )
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (etapa.tipo === "peso") {
    const { minimoGramas, maximoGramas, passoGramas } = ficha.peso;
    const opcoes: number[] = [];
    for (let g = minimoGramas; g <= maximoGramas && opcoes.length < 200; g += passoGramas)
      opcoes.push(g);
    return (
      <div>
        {cabecalho(`${formatarCentavos(ficha.produto.precoCentavos)} o quilo`)}
        <Erros lista={erros} />
        <select
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={escolhas.pesoGramas ?? ""}
          onChange={(ev) => setEscolhas((e) => ({ ...e, pesoGramas: Number(ev.target.value) }))}
          aria-label="Peso"
        >
          {opcoes.map((g) => (
            <option key={g} value={g}>
              {g >= 1000 ? `${(g / 1000).toLocaleString("pt-BR")} kg` : `${g} g`}
            </option>
          ))}
        </select>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Peso aproximado: o valor final pode variar um pouco na pesagem.
        </p>
      </div>
    );
  }

  if (etapa.tipo === "texto") {
    const max = etapa.maxCaracteres ?? LIMITES_DA_FORMA.textoLivre;
    const v = escolhas.textos?.[etapa.id] ?? "";
    return (
      <div>
        {cabecalho(`${v.length}/${max} letras`)}
        <Erros lista={erros} />
        <Input
          value={v}
          maxLength={max + 20}
          onChange={(ev) =>
            setEscolhas((e) => ({
              ...e,
              textos: { ...(e.textos ?? {}), [etapa.id]: ev.target.value },
            }))
          }
          placeholder="Ex.: Feliz aniversário!"
          className="h-11"
        />
      </div>
    );
  }

  if (etapa.tipo === "agendamento") {
    return (
      <div>
        {cabecalho(
          etapa.antecedenciaHoras
            ? `Com pelo menos ${etapa.antecedenciaHoras} h de antecedência`
            : undefined,
        )}
        <Erros lista={erros} />
        <Input
          type="datetime-local"
          className="h-11"
          value={escolhas.agendamento ?? ""}
          onChange={(ev) => setEscolhas((e) => ({ ...e, agendamento: ev.target.value || null }))}
        />
      </div>
    );
  }

  if (etapa.tipo === "anexo") {
    const anexos = escolhas.anexos ?? [];
    return (
      <div>
        {cabecalho("Opcional — não trava o pedido")}
        <Erros lista={erros} />
        <Button
          type="button"
          variant="outline"
          className="min-h-[44px] w-full"
          disabled={anexos.length >= LIMITES_DA_FORMA.anexos}
          onClick={() =>
            setEscolhas((e) => ({
              ...e,
              anexos: [
                ...(e.anexos ?? []),
                `https://exemplo.invalid/receita-${(e.anexos ?? []).length + 1}.jpg`,
              ],
            }))
          }
        >
          <Paperclip className="mr-1 h-4 w-4" /> Simular envio de foto ({anexos.length}/
          {LIMITES_DA_FORMA.anexos})
        </Button>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Na prévia nenhum arquivo é enviado. No cardápio, o cliente tira a foto pelo celular.
        </p>
      </div>
    );
  }

  // Observação
  const v = escolhas.observacao ?? "";
  return (
    <div>
      {cabecalho(`${v.length}/${LIMITES_DA_FORMA.observacao}`)}
      <Erros lista={erros} />
      <Textarea
        value={v}
        rows={3}
        onChange={(ev) => setEscolhas((e) => ({ ...e, observacao: ev.target.value }))}
        placeholder="Ex.: sem cebola, bem passado..."
      />
    </div>
  );
}
