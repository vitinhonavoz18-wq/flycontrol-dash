import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useServerFn } from "@tanstack/react-start";
import { readTrialClock, type TrialClock, type TrialSituation } from "@/lib/billing/trialClock";
import { getTrialState, type TrialState } from "@/lib/billing/trialState.functions";

/**
 * A situação do teste grátis, lida UMA vez para o painel inteiro.
 *
 * O servidor responde "vai até tal hora, e agora são tantas". A partir daí o
 * aparelho só conta quanto tempo passou — não pergunta de novo a cada segundo,
 * e não confia no próprio relógio de parede. Confere outra vez quando a pessoa
 * volta para a aba e no instante em que o período acaba.
 */

type TrialContextValue = {
  state: TrialState | null;
  loading: boolean;
  situation: TrialSituation;
  /** Hora oficial neste instante. */
  now: () => Date;
  refresh: () => Promise<void>;
};

const NOTHING: TrialContextValue = {
  state: null,
  loading: false,
  situation: "none",
  now: () => new Date(),
  refresh: async () => undefined,
};

const TrialContext = createContext<TrialContextValue>(NOTHING);

/** Voltar para a aba dez vezes em um minuto não vira dez consultas. */
const MIN_RESYNC_MS = 60_000;
/** Limite do setTimeout do navegador (~24,8 dias). */
const MAX_TIMEOUT_MS = 2_147_000_000;

export function TrialProvider({
  companyId,
  enabled,
  children,
}: {
  companyId: string | null;
  enabled: boolean;
  children: ReactNode;
}) {
  const fetchState = useServerFn(getTrialState);
  const [state, setState] = useState<TrialState | null>(null);
  const [loading, setLoading] = useState(true);
  const lastSync = useRef(0);
  // performance.now() anda sozinho: mudar a hora do celular não o afeta.
  const anchor = useRef({ server: Date.now(), local: 0 });

  const now = useCallback(
    () => new Date(anchor.current.server + (performance.now() - anchor.current.local)),
    [],
  );

  const refresh = useCallback(async () => {
    if (!companyId) return;
    lastSync.current = performance.now();
    try {
      const next = await fetchState({ data: { companyId } });
      if (next && typeof next.serverNow === "string") {
        anchor.current = { server: new Date(next.serverNow).getTime(), local: performance.now() };
        setState(next);
      }
    } catch {
      // Sem resposta, o painel segue como está; quem protege é o servidor.
    } finally {
      setLoading(false);
    }
  }, [companyId, fetchState]);

  useEffect(() => {
    if (!enabled || !companyId) return;
    void refresh();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (performance.now() - lastSync.current < MIN_RESYNC_MS) return;
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [enabled, companyId, refresh]);

  // Acabou com a tela aberta: confere com o servidor na hora certa.
  useEffect(() => {
    if (state?.situation !== "trial" || !state.endsAt) return;
    const wait = new Date(state.endsAt).getTime() - now().getTime() + 500;
    const timer = setTimeout(() => void refresh(), Math.min(Math.max(wait, 1_000), MAX_TIMEOUT_MS));
    return () => clearTimeout(timer);
  }, [state, now, refresh]);

  const value = useMemo<TrialContextValue>(
    () =>
      enabled && companyId
        ? { state, loading, situation: state?.situation ?? "none", now, refresh }
        : NOTHING,
    [enabled, companyId, state, loading, now, refresh],
  );

  return <TrialContext.Provider value={value}>{children}</TrialContext.Provider>;
}

export function useTrial(): TrialContextValue {
  return useContext(TrialContext);
}

/** O relógio pronto para desenhar. Só redesenha quando o texto muda (1x/min). */
export function useTrialClock(): TrialClock | null {
  const { state, situation, now } = useTrial();
  const startsAt = situation === "trial" ? state?.startsAt : null;
  const endsAt = situation === "trial" ? state?.endsAt : null;
  const [clock, setClock] = useState<TrialClock | null>(null);

  useEffect(() => {
    if (!startsAt || !endsAt) {
      setClock(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      clearTimeout(timer);
      const next = readTrialClock({
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
        now: now(),
      });
      setClock(next);
      // Aba escondida não gasta bateria: volta a contar quando reaparecer.
      if (Number.isFinite(next.nextChangeInMs) && document.visibilityState === "visible") {
        timer = setTimeout(tick, next.nextChangeInMs);
      }
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [startsAt, endsAt, now]);

  return clock;
}
