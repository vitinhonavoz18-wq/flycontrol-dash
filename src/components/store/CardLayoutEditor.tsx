/**
 * Minha Loja → Comportamento → "Layout do Cardápio".
 *
 * O lojista escolhe como os produtos aparecem no cardápio online e vê o
 * resultado NA HORA, no próprio cardápio dele (com os produtos de verdade):
 * a prévia é o cardápio público aberto numa moldura, recebendo o rascunho por
 * mensagem. Nada do que é mexido aqui aparece para o cliente antes de
 * "Publicar".
 *
 *   - Salvar rascunho → guarda no painel (`card_layout_rascunho`), o cliente
 *     não vê;
 *   - Publicar → grava `card_layout`, envia ao site e só diz "publicado"
 *     depois que o site devolve a ficha com o layout gravado.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Monitor, Smartphone, RotateCcw, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  LAYOUT_PADRAO,
  MENSAGEM_DA_PREVIA,
  MENSAGEM_PREVIA_PRONTA,
  layoutParaEndereco,
  layoutsIguais,
  lerLayoutDoCard,
  type EstadoDaPublicacao,
  type LayoutDoCard,
} from "@/lib/site/layoutDoCard";
import { linkDoCardapio } from "@/lib/site/enderecoDaLoja";

/**
 * publicado = o site devolveu a ficha com este layout;
 * pendente  = gravado no painel, o site ainda não confirmou;
 * erro      = nada foi gravado.
 */
export type ResultadoDaPublicacao = { estado: "publicado" | "pendente" | "erro"; motivo?: string };

type Props = {
  siteSettings: Record<string, unknown> | null | undefined;
  publicUrl: string | null | undefined;
  slug: string | null | undefined;
  saving: boolean;
  onSalvarRascunho: (layout: LayoutDoCard | null) => Promise<boolean>;
  onPublicar: (layout: LayoutDoCard | null) => Promise<ResultadoDaPublicacao>;
};

type Opcao<T> = { valor: T; rotulo: string; dica?: string };

function Escolha<T extends string | number>({
  id,
  titulo,
  ajuda,
  opcoes,
  valor,
  onChange,
}: {
  id: string;
  titulo: string;
  ajuda?: string;
  opcoes: Opcao<T>[];
  valor: T;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="space-y-2" aria-describedby={ajuda ? `${id}-ajuda` : undefined}>
      <legend className="text-sm font-medium">{titulo}</legend>
      <div role="radiogroup" aria-label={titulo} className="flex flex-wrap gap-2">
        {opcoes.map((o) => {
          const ativo = o.valor === valor;
          return (
            <button
              key={String(o.valor)}
              type="button"
              role="radio"
              aria-checked={ativo}
              title={o.dica}
              onClick={() => onChange(o.valor)}
              className={`min-h-[40px] min-w-[44px] rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                ativo
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-background hover:bg-muted"
              }`}
            >
              {o.rotulo}
            </button>
          );
        })}
      </div>
      {ajuda && (
        <p id={`${id}-ajuda`} className="text-xs text-muted-foreground">
          {ajuda}
        </p>
      )}
    </fieldset>
  );
}

function Interruptor({
  id,
  titulo,
  ajuda,
  valor,
  onChange,
}: {
  id: string;
  titulo: string;
  ajuda: string;
  valor: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border p-3">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{titulo}</Label>
        <p className="text-xs text-muted-foreground">{ajuda}</p>
      </div>
      <Switch id={id} checked={valor} onCheckedChange={onChange} />
    </div>
  );
}

const LARGURAS = {
  pequeno: { rotulo: "Celular pequeno", px: 360 },
  grande: { rotulo: "Celular grande", px: 430 },
  computador: { rotulo: "Computador", px: 1280 },
} as const;
type Largura = keyof typeof LARGURAS;

export function CardLayoutEditor({
  siteSettings,
  publicUrl,
  slug,
  saving,
  onSalvarRascunho,
  onPublicar,
}: Props) {
  const publicado = useMemo(() => lerLayoutDoCard(siteSettings?.card_layout), [siteSettings]);
  const rascunhoSalvo = useMemo(
    () => lerLayoutDoCard(siteSettings?.card_layout_rascunho),
    [siteSettings],
  );
  const publicacao = siteSettings?.card_layout_publicacao as EstadoDaPublicacao | undefined;

  // `null` = sem configuração (o cardápio de sempre, já sem nome cortado).
  const [rascunho, setRascunho] = useState<LayoutDoCard | null>(rascunhoSalvo ?? publicado);
  const [largura, setLargura] = useState<Largura>("pequeno");
  const [ocupado, setOcupado] = useState<"salvar" | "publicar" | null>(null);
  const [aviso, setAviso] = useState<ResultadoDaPublicacao | null>(null);

  const l = rascunho ?? LAYOUT_PADRAO;
  const mudar = <K extends keyof LayoutDoCard>(campo: K, valor: LayoutDoCard[K]) => {
    setAviso(null);
    setRascunho({ ...l, [campo]: valor });
  };

  const diferenteDoPublicado = !layoutsIguais(rascunho, publicado);
  const diferenteDoSalvo = !layoutsIguais(rascunho, rascunhoSalvo ?? publicado);

  // ---- prévia -------------------------------------------------------------
  const link = linkDoCardapio(publicUrl, slug);
  const origemDoSite = useMemo(() => {
    try {
      return link ? new URL(link).origin : null;
    } catch {
      return null;
    }
  }, [link]);
  // O endereço só leva o rascunho inicial; depois as mudanças vão por mensagem
  // (sem recarregar a página a cada clique).
  const [enderecoDaPrevia] = useState(() => {
    if (!link) return null;
    const u = new URL(link);
    if (rascunhoSalvo ?? publicado) u.searchParams.set("previa_layout", layoutParaEndereco(l));
    return u.toString();
  });
  const moldura = useRef<HTMLIFrameElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const [larguraDaCaixa, setLarguraDaCaixa] = useState(0);

  const enviarPrevia = useCallback(() => {
    const w = moldura.current?.contentWindow;
    if (!w || !origemDoSite) return;
    w.postMessage({ tipo: MENSAGEM_DA_PREVIA, layout: rascunho }, origemDoSite);
  }, [rascunho, origemDoSite]);

  useEffect(() => {
    enviarPrevia();
  }, [enviarPrevia]);

  useEffect(() => {
    const ouvir = (e: MessageEvent) => {
      if (e.origin !== origemDoSite) return;
      if ((e.data as { tipo?: string } | null)?.tipo === MENSAGEM_PREVIA_PRONTA) enviarPrevia();
    };
    window.addEventListener("message", ouvir);
    return () => window.removeEventListener("message", ouvir);
  }, [origemDoSite, enviarPrevia]);

  useEffect(() => {
    if (!caixa.current) return;
    const obs = new ResizeObserver(([e]) => setLarguraDaCaixa(e.contentRect.width));
    obs.observe(caixa.current);
    return () => obs.disconnect();
  }, []);

  const px = LARGURAS[largura].px;
  const escala = larguraDaCaixa && px > larguraDaCaixa ? larguraDaCaixa / px : 1;
  const altura = 640;

  // ---- ações --------------------------------------------------------------
  async function salvar() {
    setOcupado("salvar");
    setAviso(null);
    await onSalvarRascunho(rascunho);
    setOcupado(null);
  }

  async function publicar(layout: LayoutDoCard | null) {
    setOcupado("publicar");
    setAviso(null);
    const r = await onPublicar(layout);
    setAviso(r);
    setOcupado(null);
  }

  const desabilitado = saving || ocupado !== null;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <div className="space-y-5">
        {publicacao?.estado === "pendente" && !aviso && (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
          >
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />A última
              publicação do layout ainda não foi confirmada pelo cardápio online.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={desabilitado}
              onClick={() => publicar(publicado)}
            >
              Tentar publicar de novo
            </Button>
          </div>
        )}

        <Escolha
          id="colunas-celular"
          titulo="Produtos por linha no celular"
          ajuda="1 deixa cada produto grande e fácil de ler; 3 ou 4 mostram mais produtos por tela."
          opcoes={[1, 2, 3, 4].map((n) => ({
            valor: n as LayoutDoCard["colunas_celular"],
            rotulo: String(n),
          }))}
          valor={l.colunas_celular}
          onChange={(v) => mudar("colunas_celular", v)}
        />
        <Escolha
          id="colunas-computador"
          titulo="Produtos por linha no computador"
          ajuda="Em telas menores a grade diminui sozinha para não espremer os produtos."
          opcoes={[2, 3, 4, 5, 6].map((n) => ({
            valor: n as LayoutDoCard["colunas_computador"],
            rotulo: String(n),
          }))}
          valor={l.colunas_computador}
          onChange={(v) => mudar("colunas_computador", v)}
        />
        <Escolha
          id="densidade"
          titulo="Tamanho do card"
          ajuda="Amplo mostra o nome do produto sempre inteiro."
          opcoes={[
            { valor: "compacto", rotulo: "Compacto" },
            { valor: "normal", rotulo: "Normal" },
            { valor: "amplo", rotulo: "Amplo" },
          ]}
          valor={l.densidade}
          onChange={(v) => mudar("densidade", v)}
        />
        <Escolha
          id="formato-foto"
          titulo="Formato da foto"
          ajuda="A foto é recortada para caber, nunca esticada."
          opcoes={[
            { valor: "quadrada", rotulo: "Quadrada" },
            { valor: "retrato", rotulo: "Retrato" },
            { valor: "paisagem", rotulo: "Paisagem" },
          ]}
          valor={l.formato_foto}
          onChange={(v) => mudar("formato_foto", v)}
        />
        <Escolha
          id="linhas-nome"
          titulo="Linhas para o nome do produto"
          ajuda="Se o nome não couber, aparecem reticências no final — nunca uma palavra partida no meio."
          opcoes={[
            { valor: 1, rotulo: "1 linha" },
            { valor: 2, rotulo: "2 linhas" },
          ]}
          valor={l.linhas_nome}
          onChange={(v) => mudar("linhas_nome", v as 1 | 2)}
        />
        <Escolha
          id="categorias"
          titulo="Categorias"
          opcoes={[
            { valor: "grade", rotulo: "Grade" },
            { valor: "lista", rotulo: "Lista que desliza" },
          ]}
          valor={l.categorias}
          onChange={(v) => mudar("categorias", v)}
        />

        <div className="space-y-2">
          <Interruptor
            id="mostrar-descricao"
            titulo="Descrição do produto"
            ajuda="Some automaticamente quando há 3 ou 4 produtos por linha no celular."
            valor={l.mostrar_descricao}
            onChange={(v) => mudar("mostrar_descricao", v)}
          />
          <Interruptor
            id="destacar-preco"
            titulo="Preço em destaque"
            ajuda="Preço maior e na cor da loja."
            valor={l.destacar_preco}
            onChange={(v) => mudar("destacar_preco", v)}
          />
          <Interruptor
            id="mostrar-indisponivel"
            titulo="Mostrar produtos pausados"
            ajuda="Aparecem apagados, com o selo “Indisponível”, sem botão de compra. Vale para todo produto com a chave desligada no cardápio."
            valor={l.mostrar_indisponivel}
            onChange={(v) => mudar("mostrar_indisponivel", v)}
          />
          <Interruptor
            id="imagem-categoria"
            titulo="Imagem nas categorias"
            ajuda="Desligado, as categorias aparecem só com o nome."
            valor={l.imagem_categoria}
            onChange={(v) => mudar("imagem_categoria", v)}
          />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            variant="outline"
            disabled={desabilitado || !diferenteDoSalvo}
            onClick={salvar}
            className="min-h-[44px]"
          >
            {ocupado === "salvar" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Salvar rascunho
          </Button>
          <Button
            disabled={desabilitado || (!diferenteDoPublicado && publicacao?.estado !== "pendente")}
            onClick={() => publicar(rascunho)}
            className="min-h-[44px]"
          >
            {ocupado === "publicar" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Publicar no cardápio
          </Button>
          <Button
            variant="ghost"
            disabled={desabilitado || rascunho === null}
            onClick={() => {
              setAviso(null);
              setRascunho(null);
            }}
            className="min-h-[44px]"
          >
            <RotateCcw className="mr-2 h-4 w-4" />
            Voltar ao padrão
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {rascunho === null
            ? "Padrão: o cardápio como sempre foi, só que sem cortar o nome dos produtos."
            : diferenteDoPublicado
              ? "Há mudanças ainda não publicadas: o cliente continua vendo o layout anterior."
              : "Este é o layout que os clientes estão vendo."}
        </p>

        {aviso && (
          <div
            role="status"
            className={`flex items-start gap-2 rounded-md border p-3 text-sm ${
              aviso.estado === "publicado"
                ? "border-emerald-500/50 bg-emerald-500/10"
                : "border-amber-500/50 bg-amber-500/10"
            }`}
          >
            {aviso.estado === "publicado" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            )}
            <span>
              {aviso.estado === "publicado"
                ? "Publicado e conferido: o cardápio online já está com este layout."
                : aviso.estado === "erro"
                  ? `Não foi possível salvar${aviso.motivo ? `: ${aviso.motivo}` : "."} Nada foi alterado.`
                  : `Salvo no painel, mas o cardápio online ainda não confirmou${aviso.motivo ? ` (${aviso.motivo})` : ""}. Use “Tentar publicar de novo” em instantes.`}
            </span>
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-3">
        <div
          className="flex flex-wrap items-center gap-2"
          role="radiogroup"
          aria-label="Tamanho da prévia"
        >
          {(Object.keys(LARGURAS) as Largura[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={largura === k}
              onClick={() => setLargura(k)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                largura === k
                  ? "border-primary bg-primary/10 font-semibold"
                  : "border-input hover:bg-muted"
              }`}
            >
              {k === "computador" ? (
                <Monitor className="h-4 w-4" />
              ) : (
                <Smartphone className="h-4 w-4" />
              )}
              {LARGURAS[k].rotulo}
            </button>
          ))}
        </div>
        <div ref={caixa} className="w-full overflow-hidden rounded-lg border bg-muted/30">
          {enderecoDaPrevia ? (
            <div className="mx-auto" style={{ width: px * escala, height: altura * escala }}>
              <iframe
                ref={moldura}
                title="Prévia do cardápio online"
                src={enderecoDaPrevia}
                onLoad={enviarPrevia}
                style={{
                  width: px,
                  height: altura,
                  transform: `scale(${escala})`,
                  transformOrigin: "top left",
                  border: 0,
                  background: "white",
                }}
              />
            </div>
          ) : (
            <p className="p-6 text-sm text-muted-foreground">
              A prévia aparece quando a loja tiver o endereço do cardápio online.
            </p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Prévia com os produtos reais da loja. Só você vê este rascunho até publicar.
        </p>
      </div>
    </div>
  );
}
