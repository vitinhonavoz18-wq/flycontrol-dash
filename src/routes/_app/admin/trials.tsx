import { createFileRoute, Navigate } from "@tanstack/react-router";
import { TrialsDashboard } from "@/components/admin/trials/TrialsDashboard";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/_app/admin/trials")({ component: AdminTrialsPage });

function AdminTrialsPage() {
  const { isSuperAdmin, loading, rolesLoading } = useAuth();
  if (loading || rolesLoading) return null;
  // Quem protege os dados é o banco; isto só evita mostrar uma tela vazia.
  if (!isSuperAdmin) return <Navigate to="/dashboard" />;
  return (
    <div className="p-4 sm:p-6 md:p-8">
      <TrialsDashboard />
    </div>
  );
}
