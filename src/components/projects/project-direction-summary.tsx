'use client';

import {
  ChevronDown,
  ClipboardList,
  FileSpreadsheet,
  Gauge,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { ProgressBar, type ProgressTone } from '@/components/ui/progress-bar';
import { buildProjectDirectionSummary } from '@/core/engine';
import { cn } from '@/lib/cn';
import type { CashFlowDTO, ProjectDetailDTO } from '@/lib/dto';
import { formatCurrency, formatPercent, periodLabel } from '@/lib/format';

type TileTone = 'default' | 'positive' | 'warning' | 'danger' | 'info';

const TONE_ACCENT: Record<TileTone, string> = {
  default: 'from-slate-500/80',
  positive: 'from-emerald-500/90',
  warning: 'from-amber-500/90',
  danger: 'from-rose-500/90',
  info: 'from-indigo-500/90',
};

const TONE_VALUE: Record<TileTone, string> = {
  default: 'text-slate-900',
  positive: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-rose-700',
  info: 'text-indigo-700',
};

const TONE_ICON: Record<TileTone, string> = {
  default: 'bg-slate-100 text-slate-600',
  positive: 'bg-emerald-100 text-emerald-700',
  warning: 'bg-amber-100 text-amber-700',
  danger: 'bg-rose-100 text-rose-700',
  info: 'bg-indigo-100 text-indigo-700',
};

function rateTone(rate: number, hasBase: boolean): TileTone {
  if (!hasBase) return 'default';
  if (rate >= 80) return 'positive';
  if (rate >= 40) return 'warning';
  return 'danger';
}

function progressTone(percent: number): ProgressTone {
  if (percent >= 80) return 'positive';
  if (percent >= 40) return 'info';
  if (percent > 0) return 'warning';
  return 'default';
}

function SummaryTile({
  label,
  value,
  hint,
  tone = 'default',
  icon,
  progress,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: TileTone;
  icon?: ReactNode;
  progress?: {
    value: number;
    tone: ProgressTone;
    label: string;
    valueLabel: string;
  };
}) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r to-transparent',
          TONE_ACCENT[tone],
        )}
      />
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</p>
        {icon ? (
          <span
            aria-hidden
            className={cn('grid size-8 shrink-0 place-items-center rounded-lg', TONE_ICON[tone])}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p className={cn('num mt-2 text-xl font-semibold tracking-tight', TONE_VALUE[tone])}>
        {value}
      </p>
      {progress ? (
        <div className="mt-2">
          <ProgressBar
            value={progress.value}
            tone={progress.tone}
            label={progress.label}
            valueLabel={progress.valueLabel}
          />
        </div>
      ) : null}
      {hint ? <p className="mt-1 text-xs leading-relaxed text-slate-600">{hint}</p> : null}
    </div>
  );
}

function DetailRow({
  label,
  planned,
  realized,
  remaining,
}: {
  label: string;
  planned: string;
  realized: string;
  remaining: string;
}) {
  return (
    <tr className="border-t border-slate-100">
      <th scope="row" className="py-2 pr-3 text-left font-semibold text-slate-700">
        {label}
      </th>
      <td className="num py-2 pl-3 text-right text-slate-700">{planned}</td>
      <td className="num py-2 pl-3 text-right font-semibold text-slate-900">{realized}</td>
      <td className="num py-2 pl-3 text-right text-slate-700">{remaining}</td>
    </tr>
  );
}

/**
 * Blok nilai ringkas proyek: kontrak, kas rencana/realisasi, dan progres
 * kumulatif. Seluruh angka berasal dari DTO yang sudah dihitung server;
 * detail dapat dibuka/tutup di tempat tanpa berpindah tab.
 */
export function ProjectDirectionSummary({
  project,
  cashFlow,
}: {
  project: ProjectDetailDTO;
  cashFlow: CashFlowDTO;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();

  const summary = buildProjectDirectionSummary({
    contractValue: project.contractValue,
    cashInPlanned: cashFlow.totals.totalCashIn,
    cashInRealized: cashFlow.totals.totalCashInRealized,
    cashOutPlanned: cashFlow.totals.totalCashOutPlanned,
    cashOutRealized: cashFlow.totals.totalCashOutRealized,
    nettCashFlow: cashFlow.totals.totalNettCashFlow,
    closingCashBalance: cashFlow.totals.closingCashBalance,
    hasDeficitAlert: cashFlow.hasDeficitAlert,
    progressIsComplete: cashFlow.progress.isComplete,
    contracts: cashFlow.contracts.map((contract) => ({
      contractId: contract.contractId,
      contractName: contract.contractName,
      contractValue: contract.contractValue,
      months: contract.months.map((month) => ({ cumulativeProgress: month.cumulativeProgress })),
    })),
  });

  const collectionRate = Number(summary.cashInCollectionRate.toFixed(2));
  const paymentRate = Number(summary.cashOutPaymentRate.toFixed(2));
  const progressPercent = Number(summary.cumulativeProgress.toFixed(2));
  const nettPositive = summary.nettCashFlow.gte(0);
  const balancePositive = summary.closingCashBalance.gte(0);

  return (
    <section aria-label="Ringkasan arah proyek" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Ringkasan Arah Proyek</h2>
          <p className="text-xs text-slate-500">
            Kontrak (baseline) → rencana &amp; realisasi kas → progres kumulatif.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <SummaryTile
          label="Nilai Kontrak"
          value={formatCurrency(summary.contractValue.toFixed(2))}
          hint={`${project.contractCount} kontrak • ${project.divisionCount} divisi`}
          icon={<FileSpreadsheet className="size-4" />}
        />
        <SummaryTile
          label="Rencana Cash In"
          value={formatCurrency(summary.cashInPlanned.toFixed(2))}
          hint="Neto progres rencana ditambah DP awal terjadwal."
          tone="info"
          icon={<TrendingUp className="size-4" />}
        />
        <SummaryTile
          label="Realisasi Cash In"
          value={formatCurrency(summary.cashInRealized.toFixed(2))}
          hint={`Sisa terhadap rencana: ${formatCurrency(summary.remainingCashIn.toFixed(2))}`}
          tone={rateTone(collectionRate, summary.cashInPlanned.gt(0))}
          icon={<Wallet className="size-4" />}
          progress={{
            value: collectionRate,
            tone: progressTone(collectionRate),
            label: 'Tingkat koleksi Cash In',
            valueLabel: `${formatPercent(collectionRate.toFixed(2))} dari rencana`,
          }}
        />
        <SummaryTile
          label="Rencana Cash Out"
          value={formatCurrency(summary.cashOutPlanned.toFixed(2))}
          hint="Termin/jadwal pembayaran yang belum dibayar."
          icon={<ClipboardList className="size-4" />}
        />
        <SummaryTile
          label="Realisasi Cash Out"
          value={formatCurrency(summary.cashOutRealized.toFixed(2))}
          hint={`Total kewajiban: ${formatCurrency(summary.cashOutTotal.toFixed(2))}`}
          tone="info"
          icon={<Wallet className="size-4" />}
          progress={{
            value: paymentRate,
            tone: progressTone(paymentRate),
            label: 'Tingkat pembayaran Cash Out',
            valueLabel: `${formatPercent(paymentRate.toFixed(2))} dari total kewajiban`,
          }}
        />
        <SummaryTile
          label="Progres Kumulatif"
          value={formatPercent(progressPercent.toFixed(2))}
          hint={
            summary.progressIsComplete
              ? 'Seluruh kontrak sudah memiliki rencana progres.'
              : 'Sebagian kontrak belum diisi progresnya (dihitung 0%).'
          }
          tone={summary.progressIsComplete ? 'positive' : 'warning'}
          icon={<Gauge className="size-4" />}
          progress={{
            value: progressPercent,
            tone: progressTone(progressPercent),
            label: 'Progres kumulatif proyek',
            valueLabel: formatPercent(progressPercent.toFixed(2)),
          }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
        <span className="text-slate-600">
          Nett Cash Flow:{' '}
          <strong className={nettPositive ? 'text-emerald-700' : 'text-rose-700'}>
            {formatCurrency(summary.nettCashFlow.toFixed(2))}
          </strong>
        </span>
        <span className="text-slate-600">
          Saldo Kas Akhir:{' '}
          <strong className={balancePositive ? 'text-emerald-700' : 'text-rose-700'}>
            {formatCurrency(summary.closingCashBalance.toFixed(2))}
          </strong>
        </span>
        {summary.hasDeficitAlert ? (
          <Badge tone="danger" dot>
            Defisit kas
            {cashFlow.firstDeficitPeriod
              ? ` mulai ${periodLabel(cashFlow.firstDeficitPeriod.periodYear, cashFlow.firstDeficitPeriod.periodMonth)}`
              : ''}
          </Badge>
        ) : (
          <Badge tone="success" dot>
            Kas tidak defisit
          </Badge>
        )}
        <button
          type="button"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          onClick={() => setDetailsOpen((open) => !open)}
          className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
        >
          {detailsOpen ? 'Tutup rincian' : 'Lihat rincian'}
          <ChevronDown
            aria-hidden
            className={cn('size-4 transition-transform', detailsOpen && 'rotate-180')}
          />
        </button>
      </div>

      {detailsOpen ? (
        <div
          id={detailsId}
          className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:grid-cols-2"
        >
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Rekonsiliasi Kas
            </h3>
            <table className="mt-2 min-w-full text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-slate-500">
                  <th scope="col" className="pb-1 pr-3 text-left font-semibold">
                    Komponen
                  </th>
                  <th scope="col" className="pb-1 pl-3 text-right font-semibold">
                    Rencana
                  </th>
                  <th scope="col" className="pb-1 pl-3 text-right font-semibold">
                    Realisasi
                  </th>
                  <th scope="col" className="pb-1 pl-3 text-right font-semibold">
                    Sisa
                  </th>
                </tr>
              </thead>
              <tbody>
                <DetailRow
                  label="Cash In"
                  planned={formatCurrency(summary.cashInPlanned.toFixed(2))}
                  realized={formatCurrency(summary.cashInRealized.toFixed(2))}
                  remaining={formatCurrency(summary.remainingCashIn.toFixed(2))}
                />
                <DetailRow
                  label="Cash Out"
                  planned={formatCurrency(summary.cashOutPlanned.toFixed(2))}
                  realized={formatCurrency(summary.cashOutRealized.toFixed(2))}
                  remaining={formatCurrency(summary.remainingCashOut.toFixed(2))}
                />
              </tbody>
            </table>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              Sisa Cash In = rencana − realisasi (negatif berarti realisasi melampaui rencana).
              Sisa Cash Out = termin yang belum dibayar.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Progres Kumulatif per Kontrak
            </h3>
            {summary.contracts.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">Belum ada kontrak pada proyek ini.</p>
            ) : (
              <ul className="mt-2 space-y-2.5">
                {summary.contracts.map((contract) => {
                  const percent =
                    contract.latestCumulativeProgress === null
                      ? 0
                      : Number(contract.latestCumulativeProgress.toFixed(2));

                  return (
                    <li key={contract.contractId}>
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-slate-700">
                          {contract.contractName}
                        </span>
                        <span className="num shrink-0 text-slate-600">
                          {contract.latestCumulativeProgress === null
                            ? 'Belum diisi'
                            : formatPercent(percent.toFixed(2))}
                        </span>
                      </div>
                      <ProgressBar
                        className="mt-1"
                        value={percent}
                        tone={progressTone(percent)}
                        label={`Progres ${contract.contractName}`}
                        valueLabel={
                          contract.latestCumulativeProgress === null
                            ? 'Belum diisi'
                            : formatPercent(percent.toFixed(2))
                        }
                      />
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Nilai kontrak {formatCurrency(contract.contractValue.toFixed(2))}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              Progres kumulatif proyek = rata-rata tertimbang nilai kontrak dari progres terakhir
              tiap kontrak; kontrak yang belum diisi dihitung 0%.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
