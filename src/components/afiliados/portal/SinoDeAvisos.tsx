import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useAvisos } from "@/lib/afiliados/portal";
import { cn } from "@/lib/utils";

/** O sininho do app do consultor, com a quantidade de avisos novos. */
export function SinoDeAvisos({ className }: { className?: string }) {
  const avisos = useAvisos();
  const novos = avisos.data?.novos ?? 0;
  return (
    <Link
      to="/affiliates/dashboard/avisos"
      aria-label={novos > 0 ? `Avisos: ${novos} novos` : "Avisos"}
      data-testid="sino-de-avisos"
      className={cn(
        "relative grid size-10 place-items-center rounded-full border border-white/10 text-white/75 hover:bg-white/5",
        className,
      )}
    >
      <Bell className="size-[18px]" />
      {novos > 0 ? (
        <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[#ff5a00] px-1 text-[11px] font-semibold text-white">
          {novos > 9 ? "9+" : novos}
        </span>
      ) : null}
    </Link>
  );
}
