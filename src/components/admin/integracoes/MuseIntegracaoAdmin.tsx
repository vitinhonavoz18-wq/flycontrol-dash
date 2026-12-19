import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ESCOPOS, ROTULO_DO_ESCOPO, type Escopo } from "@/lib/integracoes/muse/escopos";
import {
  buscarLojasParaMuse,
  emitirChaveMuse,
  historicoDaChaveMuse,
  lojaDaChaveMuse,
  painelMuse,
  permissoesDaChaveMuse,
  situacaoDaChaveMuse,
  testarChaveMuse,
  trocarChaveMuse,
} from "@/lib/integracoes/muse/admin.functions";

/**
 * INTEGRAÇÕES → MUSE
 *
 * Onde o administrador da plataforma emite, troca, suspende e revoga a chave
 * que o agente Muse usa para falar com o FlyDelivery.
 *
 * A chave completa aparece UMA vez, numa janela, e só fica na memória desta
 * aba enquanto a janela está aberta — nada de guardar no navegador. Depois,
 * só o identificador mascarado.
 */

type Chave = Awaited<ReturnType<typeof painelMuse>>["chaves"][number];
type LojaBusca = { id: string; nome: string; slug: string; cidade: string | null };

function copiar(texto: string, oque = "Copiado") {
  void navigator.clipboard
    .writeText(texto)
    .then(() => toast.success(oque))
    .catch(() => toast.error("Não consegui copiar. Selecione e copie manualmente."));
}

function data(v: string | null | undefined) {
  return v ? new Date(v).toLocaleString("pt-BR") : "—";
}

const COR_SITUACAO: Record<string, "default" | "secondary" | "destructive"> = {
  active: "default",
  suspended: "secondary",
  revoked: "destructive",
};
const NOME_SITUACAO: Record<string, string> = {
  active: "Ativa",
  suspended: "Suspensa",
  revoked: "Revogada",
};

const OPERACOES: Record<string, string> = {
  testarConexao: "Teste de conexão",
  buscarLojas: "Busca de lojas",
  consultarLoja: "Consulta de loja",
  editarLoja: "Edição da loja",
  consultarCardapio: "Leitura do cardápio",
  alterarCardapio: "Alteração do cardápio",
  importarCardapio: "Importação do cardápio",
  publicarCardapio: "Publicação",
  consultarSincronizacao: "Andamento da publicação",
  criarDemonstracao: "Demonstração criada",
  consultarDemonstracao: "Consulta de demonstração",
  atualizarDemonstracao: "Demonstração alterada",
  renovarPrevia: "Nova prévia",
  convidarLojista: "Convite enviado",
  retomarDemonstracao: "Retomada da demonstração",
  consultarOperacao: "Consulta de operação",
};

/** Janela que mostra a chave uma única vez. */
function JanelaDaChave({
  chave,
  onFechar,
}: {
  chave: { chave: string; identificador: string } | null;
  onFechar: () => void;
}) {
  return (
    <Dialog open={!!chave} onOpenChange={(aberta) => !aberta && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Copie a chave agora</DialogTitle>
          <DialogDescription>
            Ela aparece só esta vez. Cole direto no gerenciador de credenciais do Muse como{" "}
            <strong>FLYDELIVERY_API_KEY</strong>. Não mande por WhatsApp ou e-mail.
          </DialogDescription>
        </DialogHeader>
        {chave ? (
          <div className="space-y-2">
            <code className="block break-all rounded bg-muted p-3 text-xs select-all">
              {chave.chave}
            </code>
            <Button className="w-full gap-2" onClick={() => copiar(chave.chave, "Chave copiada")}>
              <Copy className="h-4 w-4" /> Copiar chave
            </Button>
            <p className="text-xs text-muted-foreground">
              Depois de fechar, a tela mostra só {chave.identificador}.
            </p>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>
            Já guardei, fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SeletorDeLojas({
  onEscolher,
  excluir = [],
}: {
  onEscolher: (l: LojaBusca) => void;
  excluir?: string[];
}) {
  const [busca, setBusca] = useState("");
  const resultado = useMutation({
    mutationFn: (b: string): Promise<LojaBusca[]> => buscarLojasParaMuse({ data: { busca: b } }),
  });
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          placeholder="Nome ou endereço da loja"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) =>
            e.key === "Enter" && busca.trim().length >= 2 && resultado.mutate(busca)
          }
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Buscar loja"
          disabled={busca.trim().length < 2 || resultado.isPending}
          onClick={() => resultado.mutate(busca)}
        >
          {resultado.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}
        </Button>
      </div>
      {resultado.data?.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhuma loja encontrada.</p>
      ) : null}
      <div className="space-y-1">
        {(resultado.data ?? [])
          .filter((l) => !excluir.includes(l.id))
          .map((l) => (
            <button
              key={l.id}
              type="button"
              className="flex w-full items-center justify-between rounded border px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={() => onEscolher(l)}
            >
              <span>
                {l.nome} <span className="text-muted-foreground">/{l.slug}</span>
              </span>
              <span className="text-xs text-primary">Autorizar</span>
            </button>
          ))}
      </div>
    </div>
  );
}

function Permissoes({
  valor,
  onChange,
  desabilitado,
}: {
  valor: Escopo[];
  onChange: (v: Escopo[]) => void;
  desabilitado?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {ESCOPOS.map((e) => (
        <label key={e} className="flex items-start gap-2 text-sm">
          <Checkbox
            checked={valor.includes(e)}
            disabled={desabilitado}
            onCheckedChange={(v) => onChange(v ? [...valor, e] : valor.filter((x) => x !== e))}
          />
          <span>{ROTULO_DO_ESCOPO[e]}</span>
        </label>
      ))}
    </div>
  );
}

function NovaChave({
  onEmitida,
}: {
  onEmitida: (c: { chave: string; identificador: string }) => void;
}) {
  const qc = useQueryClient();
  const [nome, setNome] = useState("Muse");
  const [escopos, setEscopos] = useState<Escopo[]>(["stores:read", "menu:read"]);
  const [todas, setTodas] = useState(false);
  const [incluirCriadas, setIncluirCriadas] = useState(true);
  const [validade, setValidade] = useState("");
  const [limite, setLimite] = useState(60);
  const [lojas, setLojas] = useState<LojaBusca[]>([]);
  const emitir = useMutation({
    mutationFn: () =>
      emitirChaveMuse({
        data: {
          nome,
          escopos,
          todasAsLojas: todas,
          incluirLojasCriadas: incluirCriadas,
          expiraEm: validade ? new Date(`${validade}T23:59:59`).toISOString() : null,
          limitePorMinuto: limite,
          lojas: lojas.map((l) => l.id),
        },
      }),
    onSuccess: (r) => {
      onEmitida({ chave: r.chave, identificador: r.identificador });
      setLojas([]);
      void qc.invalidateQueries({ queryKey: ["muse-painel"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Não foi possível emitir."),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" /> Emitir nova chave
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1 sm:col-span-1">
            <Label htmlFor="muse-nome">Nome</Label>
            <Input
              id="muse-nome"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              maxLength={80}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="muse-validade">Validade (opcional)</Label>
            <Input
              id="muse-validade"
              type="date"
              value={validade}
              onChange={(e) => setValidade(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="muse-limite">Pedidos por minuto</Label>
            <Input
              id="muse-limite"
              type="number"
              min={1}
              max={600}
              value={limite}
              onChange={(e) => setLimite(Number(e.target.value))}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label>Permissões</Label>
          <Permissoes valor={escopos} onChange={setEscopos} />
        </div>
        <div className="space-y-2">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Incluir automaticamente as lojas criadas por esta integração</span>
            <Switch checked={incluirCriadas} onCheckedChange={setIncluirCriadas} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              <strong>Todas as lojas</strong> da plataforma (use só se tiver certeza)
            </span>
            <Switch checked={todas} onCheckedChange={setTodas} />
          </label>
        </div>
        {!todas ? (
          <div className="space-y-2">
            <Label>Lojas autorizadas</Label>
            {lojas.map((l) => (
              <div
                key={l.id}
                className="flex items-center justify-between rounded border px-3 py-1.5 text-sm"
              >
                <span>{l.nome}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Tirar ${l.nome}`}
                  onClick={() => setLojas(lojas.filter((x) => x.id !== l.id))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <SeletorDeLojas
              excluir={lojas.map((l) => l.id)}
              onEscolher={(l) => setLojas([...lojas, l])}
            />
          </div>
        ) : null}
        <Button
          className="w-full sm:w-auto"
          disabled={emitir.isPending || !escopos.length || !nome.trim()}
          onClick={() => emitir.mutate()}
        >
          {emitir.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Emitir chave
        </Button>
      </CardContent>
    </Card>
  );
}

function CartaoDaChave({
  chave,
  onNovaChave,
}: {
  chave: Chave;
  onNovaChave: (c: { chave: string; identificador: string }) => void;
}) {
  const qc = useQueryClient();
  const [escopos, setEscopos] = useState<Escopo[]>(chave.escopos as Escopo[]);
  const [verHistorico, setVerHistorico] = useState(false);
  const revogada = chave.situacao === "revoked";
  const recarregar = () => void qc.invalidateQueries({ queryKey: ["muse-painel"] });
  const erro = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : "Não foi possível concluir.");

  const situacao = useMutation({
    mutationFn: (acao: "suspender" | "reativar" | "revogar") =>
      situacaoDaChaveMuse({ data: { id: chave.id, acao } }),
    onSuccess: recarregar,
    onError: erro,
  });
  const trocar = useMutation({
    mutationFn: () => trocarChaveMuse({ data: { id: chave.id } }),
    onSuccess: (r) => {
      onNovaChave({ chave: r.chave, identificador: r.identificador });
      recarregar();
    },
    onError: erro,
  });
  const salvar = useMutation({
    mutationFn: () =>
      permissoesDaChaveMuse({
        data: {
          id: chave.id,
          nome: chave.nome,
          escopos,
          todasAsLojas: chave.todasAsLojas,
          incluirLojasCriadas: chave.incluirLojasCriadas,
          expiraEm: chave.expiraEm,
          limitePorMinuto: chave.limitePorMinuto,
        },
      }),
    onSuccess: () => {
      toast.success("Permissões salvas.");
      recarregar();
    },
    onError: erro,
  });
  const loja = useMutation({
    mutationFn: (p: { lojaId: string; autorizar: boolean }) =>
      lojaDaChaveMuse({ data: { id: chave.id, ...p } }),
    onSuccess: recarregar,
    onError: erro,
  });
  const teste = useMutation({
    mutationFn: () => testarChaveMuse({ data: { id: chave.id } }),
    onError: erro,
  });
  const historico = useQuery({
    queryKey: ["muse-historico", chave.id],
    queryFn: () => historicoDaChaveMuse({ data: { id: chave.id } }),
    enabled: verHistorico,
  });

  return (
    <Card className={revogada ? "opacity-70" : undefined}>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{chave.nome}</CardTitle>
          <Badge variant={COR_SITUACAO[chave.situacao] ?? "secondary"}>
            {NOME_SITUACAO[chave.situacao] ?? chave.situacao}
          </Badge>
        </div>
        <code className="text-xs text-muted-foreground">{chave.identificador}</code>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="grid gap-1 sm:grid-cols-3">
          <span>Validade: {chave.expiraEm ? data(chave.expiraEm) : "sem data"}</span>
          <span>Último uso: {data(chave.ultimoUso)}</span>
          <span>Limite: {chave.limitePorMinuto}/min</span>
        </div>

        <div className="space-y-2">
          <p className="font-medium">Permissões</p>
          <Permissoes valor={escopos} onChange={setEscopos} desabilitado={revogada} />
          {!revogada &&
          JSON.stringify([...escopos].sort()) !== JSON.stringify([...chave.escopos].sort()) ? (
            <Button
              size="sm"
              disabled={salvar.isPending || !escopos.length}
              onClick={() => salvar.mutate()}
            >
              Salvar permissões
            </Button>
          ) : null}
        </div>

        <div className="space-y-2">
          <p className="font-medium">Lojas</p>
          {chave.todasAsLojas ? (
            <p className="flex items-center gap-1 text-amber-700">
              <ShieldAlert className="h-4 w-4" /> Vale para todas as lojas da plataforma.
            </p>
          ) : chave.lojas.length ? (
            chave.lojas.map((l) => (
              <div
                key={l.id}
                className="flex items-center justify-between rounded border px-3 py-1.5"
              >
                <span>
                  {l.nome}
                  {l.origem === "created_by_integration" ? (
                    <Badge variant="secondary" className="ml-2">
                      criada pelo Muse
                    </Badge>
                  ) : null}
                </span>
                {!revogada ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Tirar ${l.nome}`}
                    onClick={() => loja.mutate({ lojaId: l.id, autorizar: false })}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">Nenhuma loja autorizada ainda.</p>
          )}
          {!revogada && !chave.todasAsLojas ? (
            <SeletorDeLojas
              excluir={chave.lojas.map((l) => l.id)}
              onEscolher={(l) => loja.mutate({ lojaId: l.id, autorizar: true })}
            />
          ) : null}
        </div>

        {teste.data ? (
          <div className="rounded border p-3 space-y-1">
            {teste.data.itens.map((i) => (
              <p key={i.texto} className={i.ok ? "text-emerald-700" : "text-amber-700"}>
                {i.ok ? "✓" : "•"} {i.texto}
              </p>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="gap-1"
            disabled={teste.isPending}
            onClick={() => teste.mutate()}
          >
            {teste.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plug className="h-4 w-4" />
            )}{" "}
            Testar conexão
          </Button>
          <Button size="sm" variant="outline" onClick={() => setVerHistorico((v) => !v)}>
            {verHistorico ? "Esconder histórico" : "Histórico"}
          </Button>
          {!revogada ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1"
                disabled={trocar.isPending}
                onClick={() =>
                  window.confirm(
                    "Trocar a chave? A atual para de funcionar na hora e o Muse precisa receber a nova.",
                  ) && trocar.mutate()
                }
              >
                <RefreshCw className="h-4 w-4" /> Trocar chave
              </Button>
              {chave.situacao === "active" ? (
                <Button size="sm" variant="outline" onClick={() => situacao.mutate("suspender")}>
                  Suspender
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1"
                  onClick={() => situacao.mutate("reativar")}
                >
                  <ShieldCheck className="h-4 w-4" /> Reativar
                </Button>
              )}
              <Button
                size="sm"
                variant="destructive"
                onClick={() =>
                  window.confirm("Revogar de vez? Esta chave nunca mais funciona.") &&
                  situacao.mutate("revogar")
                }
              >
                Revogar
              </Button>
            </>
          ) : null}
        </div>

        {verHistorico ? (
          <div className="max-h-72 overflow-auto rounded border">
            {historico.isLoading ? (
              <p className="p-3 text-muted-foreground">Carregando…</p>
            ) : historico.data?.length ? (
              historico.data.map((h) => (
                <div
                  key={h.id}
                  className="flex flex-wrap justify-between gap-2 border-b px-3 py-1.5 last:border-b-0"
                >
                  <span>{OPERACOES[h.operacao] ?? h.operacao}</span>
                  <span className="text-muted-foreground">
                    {h.situacao} · {data(h.em)}
                  </span>
                </div>
              ))
            ) : (
              <p className="p-3 text-muted-foreground">Nenhum uso registrado.</p>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function MuseIntegracaoAdmin() {
  const [mostrar, setMostrar] = useState<{ chave: string; identificador: string } | null>(null);
  const painel = useQuery({ queryKey: ["muse-painel"], queryFn: () => painelMuse() });

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div>
        <h1 className="text-xl font-semibold">Integrações → Muse</h1>
        <p className="text-sm text-muted-foreground">
          Chave que o agente Muse usa para cadastrar lojistas, montar cardápios e atualizar lojas.
        </p>
      </div>

      <Card>
        <CardContent className="space-y-2 p-4 text-sm">
          <p className="font-medium">Endereço da API (FLYDELIVERY_BASE_URL)</p>
          {painel.data ? (
            <>
              <div className="flex gap-2">
                <code className="flex-1 break-all rounded bg-muted px-3 py-2 text-xs">
                  {painel.data.baseUrl}
                </code>
                <Button
                  size="icon"
                  variant="outline"
                  aria-label="Copiar endereço"
                  onClick={() => copiar(painel.data!.baseUrl, "Endereço copiado")}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Contrato OpenAPI:{" "}
                <a
                  className="underline"
                  href={painel.data.openapiUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {painel.data.openapiUrl}
                </a>
                . Autenticação: cabeçalho{" "}
                <code>Authorization: Bearer &lt;FLYDELIVERY_API_KEY&gt;</code>.
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">Carregando…</p>
          )}
        </CardContent>
      </Card>

      <NovaChave onEmitida={setMostrar} />

      {painel.isError ? (
        <p className="text-sm text-destructive">
          {painel.error instanceof Error ? painel.error.message : "Falha ao carregar."}
        </p>
      ) : null}
      {painel.data?.chaves.map((c) => (
        <CartaoDaChave
          key={`${c.id}-${c.situacao}-${c.escopos.join()}`}
          chave={c}
          onNovaChave={setMostrar}
        />
      ))}

      <JanelaDaChave chave={mostrar} onFechar={() => setMostrar(null)} />
    </div>
  );
}
