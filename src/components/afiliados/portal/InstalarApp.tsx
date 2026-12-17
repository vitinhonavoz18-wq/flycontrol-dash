import { useEffect, useState } from "react";
import { Smartphone, X } from "lucide-react";
import {
  CHAVE_INSTALACAO_DISPENSADA,
  NOME_DO_APP_DO_CONSULTOR,
  jeitoDeInstalar,
  passosDeInstalacao,
} from "@/lib/pwa/appDoConsultor";
import { ambienteDoAparelho, pedirInstalacao, podeInstalarAgora } from "@/lib/pwa/instalacao";

/**
 * Convite para instalar o app "FlyDelivery Consultor" na tela do celular.
 * Aparece só no celular, só fora do app já instalado, e some para sempre
 * quando o consultor fecha ou instala.
 */
export function InstalarApp() {
  const [visivel, setVisivel] = useState(false);
  const [podeInstalar, setPodeInstalar] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const amb = ambienteDoAparelho();
    let dispensado = false;
    try {
      dispensado = localStorage.getItem(CHAVE_INSTALACAO_DISPENSADA) === "1";
    } catch {
      // Navegador sem armazenamento: segue sem guardar.
    }
    setIsIOS(amb.isIOS);
    setPodeInstalar(podeInstalarAgora());
    setVisivel(amb.isMobile && !amb.isStandalone && !dispensado);
    const aoPoder = () => setPodeInstalar(true);
    window.addEventListener("pwa-installable", aoPoder);
    return () => window.removeEventListener("pwa-installable", aoPoder);
  }, []);

  if (!visivel) return null;

  const jeito = jeitoDeInstalar({ isIOS, podeInstalar });
  const passos = passosDeInstalacao(jeito);

  function fechar() {
    setVisivel(false);
    try {
      localStorage.setItem(CHAVE_INSTALACAO_DISPENSADA, "1");
    } catch {
      // Navegador sem armazenamento: segue sem guardar.
    }
  }

  return (
    <section
      aria-label={`Instalar o app ${NOME_DO_APP_DO_CONSULTOR}`}
      data-testid="instalar-app-consultor"
      className="relative rounded-[24px] border border-white/10 bg-white/[0.04] p-5"
    >
      <button
        type="button"
        onClick={fechar}
        aria-label="Fechar"
        className="absolute right-3 top-3 grid size-9 place-items-center rounded-full text-white/60 hover:bg-white/10"
      >
        <X className="size-4" />
      </button>
      <div className="flex items-start gap-3 pr-8">
        <img
          src="/icons/icon-192.png"
          alt=""
          className="size-12 shrink-0 rounded-xl"
          width={48}
          height={48}
        />
        <div>
          <p className="font-semibold text-white">Tenha o app {NOME_DO_APP_DO_CONSULTOR}</p>
          <p className="mt-1 text-sm text-white/60">
            Um atalho na tela do celular que abre direto aqui: suas lojas, comissões e repasses.
          </p>
        </div>
      </div>
      {jeito === "botao" ? (
        <button
          type="button"
          onClick={async () => {
            if (await pedirInstalacao()) fechar();
          }}
          className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ff5a00] px-5 text-sm font-semibold text-white hover:bg-[#ff7a2b]"
        >
          <Smartphone className="size-4" /> Instalar
        </button>
      ) : (
        <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-white/80">
          {passos.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
