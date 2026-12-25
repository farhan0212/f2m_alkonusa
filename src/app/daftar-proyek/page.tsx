import type { Metadata } from "next";

import { ProjectListCard } from "@/components/dashboard/project-list-card";
import { AppShell } from "@/components/layout/app-shell";
import { requireAuth } from "@/server/auth";
import { getPortfolioSummary } from "@/server/services";

export const metadata: Metadata = {
  title: "Daftar Proyek",
};

/** Bergantung pada sesi (cookie) sehingga tidak dapat diprerender statis. */
export const instant = false;

export default async function DaftarProyekPage() {
  const user = await requireAuth();
  const portfolio = await getPortfolioSummary(user.id);

  return (
    <AppShell user={user}>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Daftar Proyek</h1>
          <p className="mt-1 text-sm text-slate-600">
            Proyek yang dapat Anda akses. Buka workspace untuk melihat rincian kontrak,
            pengadaan, cash flow, dan tutup periode.
          </p>
        </div>
        <ProjectListCard role={user.role} portfolio={portfolio} />
      </div>
    </AppShell>
  );
}
