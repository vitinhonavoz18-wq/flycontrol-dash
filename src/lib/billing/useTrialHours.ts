import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { DEFAULT_TRIAL_HOURS, trialDurationLabel } from "./trial";
import { getTrialHours } from "./trialState.functions";

/** Guardado por visita: a página inicial tem o texto em vários lugares. */
let cached: number | null = null;
let pending: Promise<number> | null = null;

/**
 * "48 horas" — a duração do teste como o banco está concedendo AGORA. Se o
 * administrador mudar no painel, o site muda junto, sem nova publicação.
 */
export function useTrialLabel(): string {
  const fetchHours = useServerFn(getTrialHours);
  const [hours, setHours] = useState(cached ?? DEFAULT_TRIAL_HOURS);

  useEffect(() => {
    let cancelled = false;
    pending ??= Promise.resolve(fetchHours()).then((h) =>
      Number.isInteger(h) && h > 0 ? h : DEFAULT_TRIAL_HOURS,
    );
    pending
      .then((h) => {
        cached = h;
        if (!cancelled) setHours(h);
      })
      .catch(() => {
        pending = null;
      });
    return () => {
      cancelled = true;
    };
  }, [fetchHours]);

  return trialDurationLabel(hours);
}
