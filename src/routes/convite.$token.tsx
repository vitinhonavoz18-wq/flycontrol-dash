import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { BRAND } from "@/lib/brand";
import { lerConvite } from "@/lib/integracoes/muse/publico.functions";

/**
 * Convite para o responsável criar a conta da loja preparada pelo Muse.
 *
 * Não cria nada sozinho: leva ao cadastro oficial, onde a própria pessoa
 * define a senha, escolhe o plano e aceita os termos. O cardápio já pronto
 * entra na loja assim que o cadastro termina.
 */
export const Route = createFileRoute("/convite/$token")({
  loader: ({ params }) => lerConvite({ data: { token: params.token } }),
  head: () => ({
    meta: [
      { title: `Convite — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: PaginaDoConvite,
});

function PaginaDoConvite() {
  const convite = Route.useLoaderData();
  const { token } = Route.useParams();
  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-muted/30">
      <Card className="max-w-md w-full">
        <CardContent className="p-6 space-y-4 text-center">
          <BrandLogo className="mx-auto h-8" />
          {convite ? (
            <>
              <h1 className="text-xl font-semibold">Sua loja está quase pronta</h1>
              <p className="text-sm text-muted-foreground">
                O cardápio da{" "}
                <strong className="text-foreground">{convite.loja.nome || "sua loja"}</strong> já
                foi preparado. Falta você criar o acesso: definir sua senha, escolher o plano e
                aceitar os termos.
              </p>
              <p className="text-sm">
                Convite para <strong>{convite.email}</strong>
              </p>
              <Button asChild className="w-full">
                <Link to="/signup" search={{ plan: undefined, convite: token }}>
                  Criar minha conta
                </Link>
              </Button>
              <p className="text-xs text-muted-foreground">
                Válido até {new Date(convite.expiraEm).toLocaleDateString("pt-BR")}. Nada é cobrado
                sem a sua confirmação.
              </p>
            </>
          ) : (
            <>
              <h1 className="text-lg font-semibold">Convite indisponível</h1>
              <p className="text-sm text-muted-foreground">
                Este convite venceu, foi substituído ou já foi usado. Peça um novo link a quem
                enviou.
              </p>
              <Button asChild variant="outline" className="w-full">
                <Link to="/login">Já tenho conta</Link>
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
