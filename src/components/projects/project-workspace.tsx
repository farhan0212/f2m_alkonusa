'use client';

import {
  ArrowLeft,
  ClipboardList,
  Download,
  FileSpreadsheet,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Badge, ProjectStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { HelperBanner } from '@/components/ui/helper-banner';
import { KpiCard } from '@/components/ui/kpi-card';
import { useToast } from '@/components/ui/toast';
import { errorMessage } from '@/lib/api';
import type { AuthUser } from '@/server/auth';
import type {
  ActivityLogDTO,
  AssignableUserDTO,
  CashFlowDTO,
  ContractBillingDTO,
  PeriodSnapshotSummaryDTO,
  ProcurementMatrixDTO,
  ProjectDetailDTO,
} from '@/lib/dto';
import { formatCurrency } from '@/lib/format';
import { roleLabel, type Role } from '@/lib/roles';
import { BillingTab } from './billing-tab';
import { CashFlowTab } from './cash-flow-tab';
import { ClosingTab } from './closing-tab';
import { MasterTab } from './master-tab';
import { ProcurementTab } from './procurement-tab';

export type NoticeTone = 'success' | 'danger' | 'info';

export interface NotifyFn {
  (tone: NoticeTone, message: string): void;
}

type TabKey = 'master' | 'procurement' | 'cashflow' | 'closing' | 'billing';

const TABS: Array<{ key: TabKey; step: number; label: string; caption: string }> = [
  {
    key: 'master',
    step: 1,
    label: 'Master Kontrak & Lead-Time',
    caption: 'Kontrak, lead-time, anggota',
  },
  {
    key: 'procurement',
    step: 2,
    label: 'Schedule MOS & Pengadaan',
    caption: 'Divisi A–E, termin PO, milestone',
  },
  {
    key: 'cashflow',
    step: 3,
    label: 'Matriks Cash Flow & Progres',
    caption: 'Cash in, cash out, likuiditas',
  },
  {
    key: 'closing',
    step: 4,
    label: 'Tutup Periode & Audit',
    caption: 'Snapshot periode, riwayat',
  },
  {
    key: 'billing',
    step: 5,
    label: 'Penagihan & Cash In',
    caption: 'Matriks tagihan, unbilled, outstanding',
  },
];

const TAB_HELPERS: Record<
  TabKey,
  { title: string; description: string; steps: string[] }
> = {
  master: {
    title: 'Langkah 1 — Lengkapi master proyek',
    description:
      'Mulai dari identitas proyek, lead-time, kontrak, lalu tugaskan anggota. Semua tab lain mengikuti data di sini.',
    steps: [
      'Periksa nama, status, dan periode cash flow.',
      'Sesuaikan lead-time bila kebijakan proyek berbeda.',
      'Tambahkan kontrak/addendum lalu atur anggota proyek.',
    ],
  },
  procurement: {
    title: 'Langkah 2 — Susun Schedule MOS & pengadaan',
    description:
      'Satu item anggaran (PB) boleh dipecah menjadi beberapa PO. Nilai PB tetap dihitung satu kali agar tidak terjadi double-counting.',
    steps: [
      'Buat item anggaran pada Divisi A–E yang sesuai.',
      'Tambahkan PO dan atur termin pembayaran bila supplier menagih bertahap.',
      'Isi target MOS agar 5 milestone dan jadwal bayar terbentuk.',
    ],
  },
  cashflow: {
    title: 'Langkah 3 — Isi progres & verifikasi pembayaran',
    description:
      'Cash In dihitung dari kenaikan progres kumulatif; Cash Out berasal dari termin rencana bayar PO. Baris defisit ditandai merah.',
    steps: [
      'Isi persentase progres kumulatif setiap bulan.',
      'Tekan Simpan Progres pada kontrak yang sudah diisi.',
      'Tandai Lunas pada jadwal pembayaran yang sudah dibayar.',
    ],
  },
  closing: {
    title: 'Langkah 4 — Tutup periode & periksa audit',
    description:
      'Pastikan rekonsiliasi CQ = 0 sebelum membekukan laporan. Snapshot bersifat permanen dan menyimpan hasil validasi.',
    steps: [
      'Periksa badge CQ = 0 dan catatan peringatan.',
      'Bekukan snapshot dengan nama periode yang jelas.',
      'Gunakan riwayat audit untuk menelusuri setiap perubahan.',
    ],
  },
  billing: {
    title: 'Langkah 5 — Pantau penagihan & Cash In',
    description:
      'Matriks bulanan memperlihatkan jeda antara progres siap tagih, pengajuan invoice, dan pembayaran. Baris Diajukan/Cair menunggu migrasi ContractBilling.',
    steps: [
      'Bandingkan Rencana Tagihan dengan Realisasi Siap Tagih.',
      'Periksa Unbilled Work dan Outstanding Tagihan kumulatif.',
      'Gunakan kolom periode untuk melihat Cash Gap antar tahap.',
    ],
  },
};

export function ProjectWorkspace({
  user,
  project,
  procurement,
  cashFlow,
  billings,
  snapshots,
  activity,
  users,
  effectiveRole,
  initialTab = 'master',
}: {
  user: AuthUser;
  project: ProjectDetailDTO;
  procurement: ProcurementMatrixDTO;
  cashFlow: CashFlowDTO;
  billings: ContractBillingDTO[];
  snapshots: PeriodSnapshotSummaryDTO[];
  activity: ActivityLogDTO[];
  users: AssignableUserDTO[] | null;
  effectiveRole: Role;
  initialTab?: TabKey;
}) {
  const [tab, setTab] = useState<TabKey>(initialTab);
  const [exporting, setExporting] = useState(false);
  const isAdmin = user.role === 'ADMIN';
  const { notify } = useToast();

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);

    try {
      const response = await fetch(`/api/projects/${project.id}/export`);
      if (!response.ok) {
        let message = `Gagal mengunduh laporan Excel (HTTP ${response.status}).`;
        try {
          const body = (await response.json()) as { error?: { message?: string } };
          if (body?.error?.message) {
            message = body.error.message;
          }
        } catch {
          // Respons non-JSON dari proxy/server tetap memakai pesan status HTTP.
        }
        throw new Error(message);
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `${project.code}-laporan.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      notify('success', 'Laporan Excel berhasil diunduh.');
    } catch (error) {
      notify('danger', `Gagal mengekspor laporan Excel: ${errorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const tabs = TABS.map((item) =>
    item.key === 'closing' && !isAdmin
      ? { ...item, label: 'Tutup Periode', caption: 'Snapshot periode' }
      : item,
  );
  const helper =
    tab === 'closing' && !isAdmin
      ? {
          ...TAB_HELPERS.closing,
          title: 'Langkah 4 — Tutup periode',
          description:
            'Pastikan rekonsiliasi CQ = 0 sebelum membekukan laporan. Snapshot bersifat permanen dan menyimpan hasil validasi.',
          steps: [
            'Periksa badge CQ = 0 dan catatan peringatan.',
            'Bekukan snapshot dengan nama periode yang jelas.',
          ],
        }
      : TAB_HELPERS[tab];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md text-sm font-semibold text-indigo-700 transition hover:text-indigo-900 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
          >
            <ArrowLeft aria-hidden className="size-4" />
            Portfolio Eksekutif
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{project.name}</h1>
            <ProjectStatusBadge status={project.status} />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            <span className="font-mono font-medium">{project.code}</span>
            {project.location ? ` • ${project.location}` : ''}
            {project.ownerName ? ` • ${project.ownerName}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleExport()}
            loading={exporting}
            title="Unduh laporan Excel (.xlsx): Ringkasan & Kontrak, Schedule MOS & Pengadaan, Matriks Cash Flow"
            leadingIcon={<Download aria-hidden className="size-4" />}
          >
            Export Excel (.xlsx)
          </Button>
          <Badge tone="neutral" title="Peran efektif Anda pada proyek ini">
            Peran: {roleLabel(effectiveRole)}
          </Badge>
          <Badge
            tone={cashFlow.reconciliation.isBalanced ? 'success' : 'danger'}
            dot
            title="Rekonsiliasi total jadwal bayar terhadap nilai PO"
          >
            {cashFlow.reconciliation.isBalanced
              ? 'CQ = 0'
              : `CQ ≠ 0 (${cashFlow.reconciliation.unbalancedCount})`}
          </Badge>
          {cashFlow.hasDeficitAlert ? (
            <Badge tone="danger">
              <TriangleAlert aria-hidden className="size-3.5" />
              Defisit kas
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Nilai Kontrak"
          value={formatCurrency(project.contractValue)}
          hint={`${project.contractCount} kontrak • ${project.divisionCount} divisi`}
          icon={<FileSpreadsheet className="size-4" />}
        />
        <KpiCard
          label="Anggaran PB / PO"
          value={formatCurrency(cashFlow.procurement.totalPbBudgetValue)}
          hint={`PO ${formatCurrency(cashFlow.procurement.totalPoValue)} • ${cashFlow.procurement.poCount} item`}
          tone="info"
          icon={<ClipboardList className="size-4" />}
        />
        <KpiCard
          label="Total Cash In"
          value={formatCurrency(cashFlow.totals.totalCashIn)}
          hint={`Progres ${cashFlow.progress.isComplete ? '100% lengkap' : 'belum lengkap'}`}
          tone="positive"
          icon={<TrendingUp className="size-4" />}
        />
        <KpiCard
          label="Cash In Realisasi"
          value={formatCurrency(cashFlow.totals.totalCashInRealized)}
          hint={`Cash Out realisasi ${formatCurrency(cashFlow.totals.totalCashOutRealized)}`}
          tone="positive"
          icon={<Wallet className="size-4" />}
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div
          role="tablist"
          aria-label="Tab workspace proyek"
          className="flex gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-2 pt-2"
        >
          {tabs.map((item) => {
            const active = tab === item.key;

            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.key)}
                className={`flex shrink-0 cursor-pointer items-start gap-2 rounded-t-lg border-b-2 px-3 py-2 text-left transition ${
                  active
                    ? 'border-indigo-600 bg-white text-indigo-900 shadow-[0_-1px_0_0_#e2e8f0,1px_0_0_0_#e2e8f0,-1px_0_0_0_#e2e8f0]'
                    : 'border-transparent text-slate-700 hover:bg-white/80 hover:text-slate-900'
                }`}
              >
                <span
                  aria-hidden
                  className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold ring-1 ${
                    active
                      ? 'bg-indigo-600 text-white ring-indigo-600'
                      : 'bg-white text-slate-600 ring-slate-300'
                  }`}
                >
                  {item.step}
                </span>
                <span>
                  <span className="block text-sm font-semibold">{item.label}</span>
                  <span className="block text-xs text-slate-600">{item.caption}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="space-y-4 p-4">
          <HelperBanner
            title={helper.title}
            description={helper.description}
            steps={helper.steps}
          />

          {tab === 'master' ? (
            <MasterTab
              project={project}
              users={users}
              globalRole={user.role}
              effectiveRole={effectiveRole}
              notify={notify}
            />
          ) : null}

          {tab === 'procurement' ? (
            <ProcurementTab
              project={project}
              procurement={procurement}
              effectiveRole={effectiveRole}
              notify={notify}
            />
          ) : null}

          {tab === 'cashflow' ? (
            <CashFlowTab
              project={project}
              cashFlow={cashFlow}
              effectiveRole={effectiveRole}
              notify={notify}
            />
          ) : null}

          {tab === 'closing' ? (
            <ClosingTab
              project={project}
              snapshots={snapshots}
              activity={activity}
              closedPeriods={cashFlow.closedPeriods}
              globalRole={user.role}
              effectiveRole={effectiveRole}
              isAdmin={isAdmin}
              notify={notify}
            />
          ) : null}

          {tab === 'billing' ? (
            <BillingTab
              project={project}
              cashFlow={cashFlow}
              billings={billings}
              effectiveRole={effectiveRole}
              notify={notify}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
