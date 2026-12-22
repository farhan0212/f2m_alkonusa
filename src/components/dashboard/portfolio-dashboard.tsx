'use client';

import Decimal from 'decimal.js';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  ClipboardList,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Alert, EmptyState } from '@/components/ui/alert';
import { Badge, ProjectStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { HelperBanner } from '@/components/ui/helper-banner';
import { KpiCard } from '@/components/ui/kpi-card';
import type { PortfolioSummaryDTO } from '@/server/services';
import { formatCurrency, periodLabel } from '@/lib/format';
import { isReadOnlyRole } from '@/lib/roles';
import { NewProjectDialog } from './new-project-dialog';
import { PortfolioCashFlowChart } from './portfolio-cash-flow-chart';
import { PortfolioCashFlowMatrix } from './portfolio-cash-flow-matrix';

export function PortfolioDashboard({
  role,
  portfolio,
}: {
  role: string;
  portfolio: PortfolioSummaryDTO;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const { totals } = portfolio;
  const isAdmin = role === 'ADMIN';
  const firstMonth = portfolio.months[0];
  const lastMonth = portfolio.months[portfolio.months.length - 1];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Portfolio Executive Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Ringkasan gabungan {totals.projectCount} proyek
            {isReadOnlyRole(role) ? ' (akses baca / read-only)' : ''}
            {firstMonth && lastMonth
              ? ` • periode ${periodLabel(firstMonth.periodYear, firstMonth.periodMonth, 'long')} – ${periodLabel(lastMonth.periodYear, lastMonth.periodMonth, 'long')}`
              : ''}
          </p>
        </div>
        {isAdmin ? (
          <Button onClick={() => setDialogOpen(true)} leadingIcon={<Plus aria-hidden className="size-4" />}>
            Tambah Proyek Baru
          </Button>
        ) : null}
      </div>

      <HelperBanner
        tone="neutral"
        title="Mulai dari sini"
        description="Angka pada kartu di bawah adalah gabungan seluruh proyek yang dapat Anda akses. Buka workspace proyek untuk melihat rincian kontrak, pengadaan, dan cash flow."
        steps={[
          'Periksa status rekonsiliasi.',
          'Cari proyek pada tabel Daftar Proyek.',
          'Tekan Buka Workspace untuk melihat rincian bulanan.',
        ]}
      />

      {totals.projectCount > 0 ? (
        <section aria-label="Ringkasan KPI portofolio" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiCard
            label="Cash In Rencana"
            value={formatCurrency(totals.totalCashIn)}
            tone="info"
            icon={<ArrowDownLeft className="size-4" />}
          />
          <KpiCard
            label="Cash In Realisasi"
            value={formatCurrency(totals.totalCashInRealized)}
            tone="positive"
            icon={<ArrowDownLeft className="size-4" />}
          />
          <KpiCard
            label="Cash Out Rencana"
            value={formatCurrency(totals.totalCashOutPlanned)}
            tone="warning"
            icon={<ArrowUpRight className="size-4" />}
          />
          <KpiCard
            label="Cash Out Realisasi"
            value={formatCurrency(totals.totalCashOutRealized)}
            tone="negative"
            icon={<ArrowUpRight className="size-4" />}
          />
          <KpiCard
            label="Total Anggaran PB"
            value={formatCurrency(totals.totalPbBudgetValue)}
            hint="Pagu material seluruh proyek"
            tone="info"
            icon={<ClipboardList className="size-4" />}
          />
          <KpiCard
            label="Total Nilai Kontrak"
            value={formatCurrency(totals.contractValue)}
            hint={`${totals.projectCount} proyek terdaftar`}
            icon={<Building2 className="size-4" />}
          />
        </section>
      ) : null}

      {new Decimal(totals.undatedCashOut).gt(0) ? (
        <p className="text-xs text-amber-700">
          Catatan: {formatCurrency(totals.undatedCashOut)} kewajiban termin PO belum memiliki tanggal
          efektif sehingga tidak termasuk Cash Out bertanggal di atas.
        </p>
      ) : null}

      {totals.deficitProjectCount > 0 ? (
        <Alert tone="warning" title="Perhatian likuiditas">
          {totals.deficitProjectCount} proyek memiliki bulan dengan saldo kas kumulatif negatif.
          Lihat badge Defisit pada Daftar Proyek di bawah.
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title="Proyeksi Arus Kas Portofolio"
          description="Empat seri Cash In/Cash Out (rencana & realisasi) beserta saldo kumulatifnya, gabungan seluruh proyek yang dapat Anda akses."
          action={
            <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-700">
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 rounded-full bg-emerald-500" /> Cash In
              </span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 rounded-full bg-rose-400" /> Cash Out
              </span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 rounded-full bg-indigo-600" /> Saldo Proyeksi
              </span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="size-2.5 rounded-full bg-slate-500" /> Saldo Realisasi
              </span>
            </div>
          }
        />
        <CardBody className="pt-4">
          <PortfolioCashFlowChart months={portfolio.months} />
        </CardBody>
      </Card>

      <PortfolioCashFlowMatrix months={portfolio.months} totals={totals} />

      <Card>
        <CardHeader
          title="Daftar Proyek"
          description="Klik Buka Workspace untuk melihat kontrak, pengadaan, cash flow, dan tutup periode."
          action={<Badge tone="neutral">{totals.projectCount} proyek</Badge>}
        />
        {portfolio.projects.length === 0 ? (
          <CardBody>
            <EmptyState
              title="Belum ada proyek"
              description={
                isAdmin
                  ? 'Mulai dengan membuat proyek baru. Lima divisi standar A–E akan dibuat otomatis.'
                  : 'Anda belum ditugaskan pada proyek mana pun. Hubungi administrator.'
              }
              action={
                isAdmin ? (
                  <Button onClick={() => setDialogOpen(true)}>Tambah Proyek Baru</Button>
                ) : undefined
              }
            />
          </CardBody>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1320px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-700">
                  <th className="px-4 py-3 font-bold">Proyek</th>
                  <th className="px-3 py-3 text-right font-bold">Nilai Kontrak</th>
                  <th className="px-3 py-3 text-right font-bold">Anggaran PB</th>
                  <th className="px-3 py-3 text-right font-bold">Komitmen PO</th>
                  <th className="px-3 py-3 text-right font-bold">Cash In</th>
                  <th className="px-3 py-3 text-right font-bold">Cash Out</th>
                  <th className="px-3 py-3 text-right font-bold">Saldo Proyeksi</th>
                  <th className="px-3 py-3 font-bold">Kesehatan</th>
                  <th className="px-4 py-3 text-right font-bold">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {portfolio.projects.map((project) => (
                  <tr
                    key={project.projectId}
                    className="border-b border-slate-100 transition last:border-0 odd:bg-white even:bg-slate-50/60 hover:bg-indigo-50/40"
                  >
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-semibold text-slate-900">{project.name}</span>
                        <span className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span className="font-mono font-medium">{project.code}</span>
                          <ProjectStatusBadge status={project.status} />
                          <span>
                            {project.budgetItemCount} item PB • {project.poCount} PO
                          </span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-900">
                      {formatCurrency(project.contractValue)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700">
                      {formatCurrency(project.totalPbBudgetValue)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-slate-700">
                      {formatCurrency(project.totalPoValue)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-emerald-700">
                      {formatCurrency(project.totalCashIn)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-rose-700">
                      {formatCurrency(project.totalCashOut)}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-semibold tabular-nums ${
                        new Decimal(project.closingCashBalance).isNegative()
                          ? 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      <div>{formatCurrency(project.closingCashBalance)}</div>
                      <div className="text-xs font-normal text-slate-500">
                        Realisasi {formatCurrency(project.closingCashBalanceRealized)}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={project.isBalancedCq ? 'success' : 'danger'} dot>
                          {project.isBalancedCq ? 'CQ = 0' : 'CQ ≠ 0'}
                        </Badge>
                        {project.hasDeficitAlert ? (
                          <Badge tone="warning">
                            <TriangleAlert aria-hidden className="size-3.5" />
                            Defisit
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/projects/${project.projectId}`}>
                        <Button
                          variant="outline"
                          size="sm"
                          leadingIcon={<ArrowRight aria-hidden className="size-4" />}
                        >
                          Buka Workspace
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {isAdmin ? (
        <NewProjectDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
      ) : null}
    </div>
  );
}
