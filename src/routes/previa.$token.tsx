import { createFileRoute } from "@tanstack/react-router";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { BRAND } from "@/lib/brand";
import { lerPrevia } from "@/lib/integracoes/muse/publico.functions";

/**
 * Prévia privada de uma demonstração montada pelo Muse para um prospect.
 *
 * É uma vitrine de mostruário: mostra o cardápio preparado, mas não tem
 * carrinho, não aceita pedido, não cria loja, não cobra e não aparece em
 * busca nem no app (noindex + link com token impossível de adivinhar).
 */
export const Route = createFileRoute("/previa/$token")({
  loader: ({ params }) => lerPrevia({ data: { token: params.token } }),
  head: () => ({
    meta: [
      { title: `Prévia do cardápio — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: PaginaDaPrevia,
});

type Item = {
  nome: string;
  descricao: string | null;
  preco: string | null;
  precos_por_tamanho: { tamanho: string; preco: string | null }[] | null;
  imagem_url: string | null;
  disponivel: boolean;
};

function Linha({ item }: { item: Item }) {
  return (
    <div className="flex gap-3 py-3 border-b last:border-b-0">
      {item.imagem_url ? (
        <img
          src={item.imagem_url}
          alt=""
          className="h-16 w-16 rounded-md object-cover shrink-0"
          loading="lazy"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium">{item.nome}</p>
          {item.preco ? (
            <span className="text-sm font-semibold whitespace-nowrap">{item.preco}</span>
          ) : null}
        </div>
        {item.descricao ? <p className="text-sm text-muted-foreground">{item.descricao}</p> : null}
        {item.precos_por_tamanho?.length ? (
          <div className="mt-1 flex flex-wrap gap-2">
            {item.precos_por_tamanho.map((t) => (
              <span key={t.tamanho} className="text-xs rounded bg-muted px-2 py-0.5">
                {t.tamanho}: {t.preco}
              </span>
            ))}
          </div>
        ) : null}
        {!item.disponivel ? (
          <Badge variant="secondary" className="mt-1">
            Indisponível
          </Badge>
        ) : null}
      </div>
    </div>
  );
}

function Secao({ titulo, itens }: { titulo: string; itens: Item[] }) {
  if (!itens.length) return null;
  return (
    <Card>
      <CardContent className="p-4">
        <h2 className="font-semibold text-lg mb-1">{titulo}</h2>
        {itens.map((i) => (
          <Linha key={i.nome} item={i} />
        ))}
      </CardContent>
    </Card>
  );
}

function PaginaDaPrevia() {
  const previa = Route.useLoaderData();
  if (!previa) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <Card className="max-w-md w-full">
          <CardContent className="p-6 text-center space-y-2">
            <BrandLogo className="mx-auto h-8" />
            <h1 className="text-lg font-semibold">Prévia indisponível</h1>
            <p className="text-sm text-muted-foreground">
              Este link venceu ou foi substituído. Peça um novo link a quem enviou a demonstração.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }
  const cor = previa.loja.cor_primaria ?? undefined;
  return (
    <main className="min-h-screen bg-muted/30">
      <div className="bg-amber-100 text-amber-900 text-center text-sm px-4 py-2">
        Demonstração — este cardápio ainda não recebe pedidos. Válida até{" "}
        {new Date(previa.expira_em).toLocaleDateString("pt-BR")}.
      </div>
      <header className="px-4 py-6 text-center text-white" style={{ background: cor ?? "#111827" }}>
        {previa.loja.logo_url ? (
          <img
            src={previa.loja.logo_url}
            alt=""
            className="mx-auto h-16 w-16 rounded-full object-cover mb-2 bg-white"
          />
        ) : null}
        <h1 className="text-2xl font-bold">{previa.loja.nome}</h1>
        {previa.loja.descricao ? <p className="opacity-90">{previa.loja.descricao}</p> : null}
        {previa.loja.cidade ? <p className="text-sm opacity-80">{previa.loja.cidade}</p> : null}
      </header>
      <div className="mx-auto max-w-2xl p-4 space-y-4">
        {previa.tamanhos.length ? (
          <Card>
            <CardContent className="p-4">
              <h2 className="font-semibold text-lg mb-2">Tamanhos</h2>
              <div className="flex flex-wrap gap-2">
                {previa.tamanhos.map((t) => (
                  <span key={t.nome} className="text-sm rounded border px-2 py-1">
                    {t.nome}
                    {t.preco ? ` — ${t.preco}` : ""}
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        ) : null}
        {previa.categorias.map((c) => (
          <Secao key={c.nome} titulo={c.nome} itens={c.itens} />
        ))}
        <Secao titulo="Bebidas" itens={previa.bebidas} />
        <Secao titulo="Bordas" itens={previa.bordas} />
        <Secao titulo="Adicionais" itens={previa.adicionais} />
        <p className="text-center text-xs text-muted-foreground py-4">
          Prévia feita com o {BRAND.name}.
        </p>
      </div>
    </main>
  );
}
