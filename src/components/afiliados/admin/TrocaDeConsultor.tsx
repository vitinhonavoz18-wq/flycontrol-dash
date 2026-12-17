import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { CHAVE_ADMIN, trocarConsultor, useAfiliadosAdmin } from "@/lib/afiliados/admin";
import { mensagemDeErro } from "@/lib/afiliados/validacao";
import { useBuscaComPausa } from "./useBuscaComPausa";

export type LojaParaTrocar = { id: string; loja: string; afiliado: string; afiliado_id: string };

/**
 * A exceção à regra "o primeiro consultor fica com a loja". Só a equipe faz,
 * com motivo, e fica na auditoria. O que a loja já gerou continua com o
 * consultor anterior; as faturas pagas daqui em diante vão para o novo.
 */
export function TrocaDeConsultor({
  indicacao,
  aoFechar,
}: {
  indicacao: LojaParaTrocar | null;
  aoFechar: () => void;
}) {
  const qc = useQueryClient();
  const [digitado, busca, setDigitado] = useBuscaComPausa();
  const consultores = useAfiliadosAdmin({ busca, status: "active", pagina: 1 });
  const [novo, setNovo] = useState<{ id: string; nome: string; codigo: string } | null>(null);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);

  function fechar() {
    if (enviando) return;
    setNovo(null);
    setMotivo("");
    setDigitado("");
    aoFechar();
  }

  async function confirmar() {
    if (!indicacao || !novo || motivo.trim().length < 10) return;
    setEnviando(true);
    try {
      await trocarConsultor(indicacao.id, novo.id, motivo.trim());
      toast.success(`Loja passada para ${novo.nome}.`);
      await qc.invalidateQueries({ queryKey: CHAVE_ADMIN });
      setEnviando(false);
      fechar();
    } catch (e) {
      toast.error(mensagemDeErro(e));
      setEnviando(false);
    }
  }

  const opcoes = (consultores.data?.itens ?? []).filter((a) => a.id !== indicacao?.afiliado_id);

  return (
    <Dialog open={Boolean(indicacao)} onOpenChange={(abrir) => !abrir && fechar()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Trocar o consultor da loja</DialogTitle>
          <DialogDescription>
            Exceção à regra: o primeiro consultor fica com a loja. Use só com motivo claro.
          </DialogDescription>
        </DialogHeader>

        {indicacao ? (
          <div className="space-y-4 text-sm">
            <p>
              <strong>{indicacao.loja}</strong> hoje é de <strong>{indicacao.afiliado}</strong>.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>
                O que a loja já gerou continua com {indicacao.afiliado}, inclusive o pendente.
              </li>
              <li>Só as faturas pagas depois da troca geram comissão para o novo consultor.</li>
              <li>A troca fica registrada na auditoria, com quem fez e o motivo.</li>
            </ul>

            <div className="space-y-1.5">
              <Label htmlFor="novo-consultor">Novo consultor (ativo)</Label>
              {novo ? (
                <div className="flex items-center justify-between rounded-md border p-2">
                  {novo.nome} <span className="font-mono text-xs">{novo.codigo}</span>
                  <Button size="sm" variant="ghost" onClick={() => setNovo(null)}>
                    Trocar
                  </Button>
                </div>
              ) : (
                <>
                  <Input
                    id="novo-consultor"
                    placeholder="Nome, e-mail ou código"
                    value={digitado}
                    onChange={(e) => setDigitado(e.target.value)}
                  />
                  {busca ? (
                    <ul className="max-h-40 overflow-y-auto rounded-md border empty:hidden">
                      {opcoes.map((a) => (
                        <li key={a.id}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-left hover:bg-muted"
                            onClick={() => setNovo({ id: a.id, nome: a.nome, codigo: a.codigo })}
                          >
                            {a.nome}{" "}
                            <span className="font-mono text-xs text-muted-foreground">
                              {a.codigo}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="motivo-troca">Motivo</Label>
              <Textarea
                id="motivo-troca"
                rows={3}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ex.: o consultor anterior saiu do programa e o dono pediu para ser atendido pelo novo."
              />
              <p className="text-xs text-muted-foreground">
                Obrigatório, mínimo de 10 letras. Fica na auditoria.
              </p>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={fechar} disabled={enviando}>
            Voltar
          </Button>
          <Button onClick={confirmar} disabled={!novo || motivo.trim().length < 10 || enviando}>
            {enviando ? "Aguarde..." : "Trocar consultor"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
