'use client';

import { format } from 'date-fns';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Lock,
  RotateCcw,
  Search,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { Alert, EmptyState } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/field';
import { KpiCard } from '@/components/ui/kpi-card';
import { useToast } from '@/components/ui/toast';
import { apiRequest, errorMessage } from '@/lib/api';
import type { FinancePoPageDTO, FinancePoRowDTO, FinancePoTermRowDTO } from '@/lib/dto';
import { formatCurrency, formatDate, formatDateTimeWib } from '@/lib/format';
import {
  FINANCE_PO_STATUS_LABELS,
  PO_PAYMENT_METHOD_LABELS,
  PO_PAYMENT_TERM_STATUS_LABELS,
} from '@/lib/roles';

import {
  FinancePoActionDialog,
  TERM_ACTION_LABELS,
  availableTermActions,
  type TermAction,
} from './finance-po-action-dialog';

type ViewMode = 'po' | 'termin';

interface FilterState {
  projectId: string;
  vendor: string;
  status: string;
  view: ViewMode;
  method: string;
  dateFrom: string;
  dateTo: string;
  q: string;
  page: number;
}

const PAGE_SIZE = 25;

const STATUS_TONE: Record<
  string,
  'success' | 'danger' | 'warning' | 'info' | 'neutral' | 'violet'
> = {
  FORECAST: 'violet',
  LUNAS: 'success',
  OVERDUE: 'danger',
  JATUH_TEMPO: 'warning',
  SEBAGIAN: 'info',
  BELUM_DIBAYAR: 'neutral',
  BELUM_BAYAR: 'neutral',
  GIRO_BEREDAR: 'info',
};

const PO_STATUS_OPTIONS = [
  { value: 'OVERDUE', label: 'Overdue' },
  { value: 'JATUH_TEMPO', label: 'Jatuh Tempo (≤ 14 hari)' },
  { value: 'SEBAGIAN', label: 'Dibayar Sebagian' },
  { value: 'BELUM_DIBAYAR', label: 'Belum Dibayar' },
  { value: 'LUNAS', label: 'Lunas' },
  { value: 'FORECAST', label: 'Forecast' },
];

const TERM_STATUS_OPTIONS = [
  { value: 'OVERDUE', label: 'Overdue' },
  { value: 'BELUM_BAYAR', label: 'Belum Bayar' },
  { value: 'GIRO_BEREDAR', label: 'Giro Beredar' },
  { value: 'LUNAS', label: 'Lunas' },
];

function StatusBadge({ status, label }: { status: string; label?: string }) {
  const text =
    label ??
    FINANCE_PO_STATUS_LABELS[status] ??
    PO_PAYMENT_TERM_STATUS_LABELS[status] ??
    status;

  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'} dot>
      {text}
    </Badge>
  );
}

function buildParams(filters: FilterState, withPage = true): string {
  const params = new URLSearchParams();

  if (filters.projectId) params.set('projectId', filters.projectId);
  if (filters.vendor) params.set('vendor', filters.vendor);
  if (filters.status && filters.status !== 'SEMUA') params.set('status', filters.status);
  if (filters.view === 'termin') params.set('view', 'termin');
  if (filters.method) params.set('method', filters.method);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  if (filters.q) params.set('q', filters.q);

  if (withPage) {
    params.set('page', String(filters.page));
    params.set('pageSize', String(PAGE_SIZE));
  }

  return params.toString();
}

function DueDateCell({ row }: { row: FinancePoRowDTO }) {
  if (!row.nextDueDate) {
    return <span className="text-slate-500">—</span>;
  }

  const overdue = row.daysUntilDue !== null && row.daysUntilDue < 0;
  const label =
    row.nextDueLabel ?? (row.nextDuePaymentType === 'DP' ? 'DP' : 'Pelunasan');

  return (
    <div className="space-y-0.5">
      <p className="whitespace-nowrap font-medium text-slate-900">{formatDate(row.nextDueDate)}</p>
      <p className={overdue ? 'text-xs font-semibold text-rose-700' : 'text-xs text-slate-600'}>
        {label}
        {row.daysUntilDue !== null
          ? overdue
            ? ` • lewat ${Math.abs(row.daysUntilDue)} hari`
            : ` • ${row.daysUntilDue} hari lagi`
          : ''}
      </p>
    </div>
  );
}

function termEffectiveHint(term: FinancePoTermRowDTO): string {
  if (term.status === 'LUNAS') {
    return term.paymentMethod === 'GIRO'
      ? 'Tanggal cair giro'
      : 'Tanggal bayar efektif';
  }

  if (term.status === 'GIRO_BEREDAR') {
    return 'Tanggal cair giro (beredar)';
  }

  return 'Rencana bayar';
}

function TermStatusCell({ term }: { term: FinancePoTermRowDTO }) {
  if (term.displayStatus === 'OVERDUE') {
    return (
      <div className="space-y-0.5">
        <StatusBadge status="OVERDUE" label="Overdue" />
        {term.daysUntilDue !== null ? (
          <p className="text-xs font-semibold text-rose-700">
            lewat {Math.abs(term.daysUntilDue)} hari
          </p>
        ) : null}
      </div>
    );
  }

  if (term.displayStatus === 'GIRO_BEREDAR') {
    return <StatusBadge status="GIRO_BEREDAR" label="Giro Beredar" />;
  }

  if (term.displayStatus === 'LUNAS') {
    return <StatusBadge status="LUNAS" label="Lunas" />;
  }

  return (
    <div className="space-y-0.5">
      <StatusBadge status="BELUM_BAYAR" label="Belum Bayar" />
      {term.daysUntilDue !== null && term.daysUntilDue >= 0 ? (
        <p className="text-xs text-slate-600">{term.daysUntilDue} hari lagi</p>
      ) : null}
    </div>
  );
}

/**
 * Halaman Finance → Semua PO (mode Per PO dan Per Termin).
 *
 * Seluruh nominal diterima sebagai string desimal dari server; komponen ini
 * hanya memformat tampilan dan tidak pernah menghitung ulang arus kas.
 */
export function FinancePoView({
  initialData,
  userRole,
}: {
  initialData: FinancePoPageDTO;
  userRole?: string;
}) {
  const { toast } = useToast();
  const canManageFinance = userRole === 'ADMIN' || userRole === 'KEUANGAN';
  const [data, setData] = useState<FinancePoPageDTO>(initialData);
  const [filters, setFilters] = useState<FilterState>({
    projectId: '',
    vendor: '',
    status: 'SEMUA',
    view: initialData.view,
    method: '',
    dateFrom: '',
    dateTo: '',
    q: '',
    page: 1,
  });
  const [searchInput, setSearchInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [actionDialog, setActionDialog] = useState<{
    open: boolean;
    term: FinancePoTermRowDTO | null;
    action?: TermAction;
  }>({ open: false, term: null });
  const skipInitialFetch = useRef(true);

  // Debounce pencarian agar tidak memanggil API pada setiap ketikan.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((current) =>
        current.q === searchInput ? current : { ...current, q: searchInput, page: 1 },
      );
    }, 350);

    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (skipInitialFetch.current) {
      skipInitialFetch.current = false;
      return;
    }

    let cancelled = false;
    const params = buildParams(filters);

    setLoading(true);
    setError(null);

    apiRequest<FinancePoPageDTO>(`/api/finance/po?${params}`)
      .then((result) => {
        if (!cancelled) {
          setData(result);
        }
      })
      .catch((requestError) => {
        if (!cancelled) {
          const message = errorMessage(requestError);
          setError(message);
          toast('danger', message);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filters, refreshKey]);

  const updateFilter = (
    key: 'projectId' | 'vendor' | 'status' | 'method' | 'dateFrom' | 'dateTo',
    value: string,
  ) => {
    setFilters((current) => ({ ...current, [key]: value, page: 1 }));
  };

  const changeView = (view: ViewMode) => {
    if (filters.view === view) {
      return;
    }

    setFilters((current) => ({
      ...current,
      view,
      status: 'SEMUA',
      page: 1,
    }));
  };

  const resetFilters = () => {
    setSearchInput('');
    setFilters({
      projectId: '',
      vendor: '',
      status: 'SEMUA',
      view: filters.view,
      method: '',
      dateFrom: '',
      dateTo: '',
      q: '',
      page: 1,
    });
  };

  const hasActiveFilter = Boolean(
    filters.projectId ||
      filters.vendor ||
      filters.q ||
      filters.method ||
      filters.dateFrom ||
      filters.dateTo ||
      filters.status !== 'SEMUA',
  );

  const isTermView = filters.view === 'termin';
  const statusOptions = isTermView ? TERM_STATUS_OPTIONS : PO_STATUS_OPTIONS;
  const visibleCount = isTermView ? data.terms.length : data.rows.length;

  const exportExcel = async () => {
    if (exporting) {
      return;
    }

    setExporting(true);

    try {
      const response = await fetch(`/api/finance/po/export?${buildParams(filters, false)}`);

      if (!response.ok) {
        let message = 'Gagal mengunduh laporan Excel Semua PO.';
        try {
          const body = (await response.json()) as { error?: { message?: string } };
          message = body.error?.message ?? message;
        } catch {
          // Respons non-JSON: pakai pesan bawaan.
        }
        throw new Error(message);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `F2M_${isTermView ? 'Termin' : 'Semua_PO'}_${format(new Date(), 'yyyyMMdd')}.xlsx`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      toast(
        'success',
        isTermView
          ? 'Laporan Excel Termin PO berhasil diunduh.'
          : 'Laporan Excel Semua PO berhasil diunduh.',
      );
    } catch (exportError) {
      toast('danger', errorMessage(exportError));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Semua PO</h1>
          <p className="mt-1 text-sm text-slate-600">
            Pantau Purchase Order lintas proyek dalam mode <strong>Per PO</strong> atau{' '}
            <strong>Per Termin</strong> (termasuk status giro beredar dan tanggal efektif kas keluar).
            {canManageFinance
              ? ' Anda dapat memproses aksi pembayaran termin.'
              : ' Mode lihat sesuai hak akses role Anda.'}
          </p>
        </div>
        <Badge tone="indigo">
          <FileSpreadsheet aria-hidden className="size-3.5" />
          Finance • Lintas Proyek
        </Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard
          label="Total Nilai PO Aktif"
          value={formatCurrency(data.kpis.totalActivePoValue)}
          hint={`${data.kpis.activePoCount.toLocaleString('id-ID')} PO resmi (forecast tidak dihitung)`}
          tone="info"
          icon={<Wallet className="size-4" />}
        />
        <KpiCard
          label="Total Sudah Dibayar"
          value={formatCurrency(data.kpis.totalPaid)}
          hint="Akumulasi termin berstatus Lunas"
          tone="positive"
          icon={<CheckCircle2 className="size-4" />}
        />
        <KpiCard
          label="Giro Beredar"
          value={formatCurrency(data.kpis.totalGiroOutstanding)}
          hint={`${data.kpis.giroOutstandingCount} termin menunggu cair`}
          tone="default"
          icon={<Clock className="size-4" />}
        />
        <KpiCard
          label="Sisa Hutang"
          value={formatCurrency(data.kpis.remainingDebt)}
          hint="Kewajiban yang belum dibayar ke vendor"
          tone="warning"
          icon={<Clock className="size-4" />}
        />
        <KpiCard
          label="Tagihan Jatuh Tempo/Overdue"
          value={formatCurrency(data.kpis.dueOrOverdueAmount)}
          hint={`${data.kpis.overduePoCount} overdue • ${data.kpis.dueSoonPoCount} jatuh tempo ≤ 14 hari`}
          tone={data.kpis.overduePoCount > 0 ? 'negative' : 'default'}
          icon={<AlertTriangle className="size-4" />}
        />
      </div>

      <Card>
        <CardHeader
          title="Filter & Pencarian"
          description="Saring berdasarkan proyek, vendor, status pembayaran, metode, rentang tanggal efektif, atau pencarian bebas (No PO, vendor, merk, termin, item anggaran, proyek)."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={resetFilters}
              disabled={!hasActiveFilter}
              leadingIcon={<RotateCcw aria-hidden className="size-4" />}
            >
              Reset Filter
            </Button>
          }
        />
        <CardBody className="space-y-3">
          <div
            role="group"
            aria-label="Mode tampilan Semua PO"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1"
          >
            <Button
              type="button"
              size="sm"
              variant={filters.view === 'po' ? 'primary' : 'ghost'}
              aria-pressed={filters.view === 'po'}
              onClick={() => changeView('po')}
            >
              Per PO
            </Button>
            <Button
              type="button"
              size="sm"
              variant={filters.view === 'termin' ? 'primary' : 'ghost'}
              aria-pressed={filters.view === 'termin'}
              onClick={() => changeView('termin')}
            >
              Per Termin
            </Button>
            <span className="ml-1 hidden text-xs text-slate-600 sm:inline">
              {isTermView
                ? 'Menampilkan seluruh termin rencana bayar PO.'
                : 'Menampilkan ringkasan satu baris per item PO.'}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Pencarian">
              <div className="relative">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400"
                />
                <Input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="No PO, vendor, termin, proyek…"
                  className="pl-9"
                />
              </div>
            </Field>
            <Field label="Proyek">
              <Select
                value={filters.projectId}
                onChange={(event) => updateFilter('projectId', event.target.value)}
              >
                <option value="">Semua Proyek</option>
                {data.filters.projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} — {project.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Vendor / Supplier">
              <Select
                value={filters.vendor}
                onChange={(event) => updateFilter('vendor', event.target.value)}
              >
                <option value="">Semua Vendor</option>
                {data.filters.vendors.map((vendor) => (
                  <option key={vendor} value={vendor}>
                    {vendor}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status Pembayaran">
              <Select
                value={filters.status}
                onChange={(event) => updateFilter('status', event.target.value)}
              >
                <option value="SEMUA">Semua Status</option>
                {statusOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Metode Pembayaran">
              <Select
                value={filters.method}
                onChange={(event) => updateFilter('method', event.target.value)}
              >
                <option value="">Semua Metode</option>
                <option value="TRANSFER">Transfer</option>
                <option value="GIRO">Giro</option>
                <option value="CASH">Tunai</option>
              </Select>
            </Field>
            <Field label="Dari Tanggal Efektif">
              <Input
                type="date"
                value={filters.dateFrom}
                onChange={(event) => updateFilter('dateFrom', event.target.value)}
              />
            </Field>
            <Field label="Sampai Tanggal Efektif">
              <Input
                type="date"
                value={filters.dateTo}
                onChange={(event) => updateFilter('dateTo', event.target.value)}
              />
            </Field>
          </div>
        </CardBody>
      </Card>

      {error ? (
        <Alert tone="danger" title="Gagal memuat daftar PO">
          {error}
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title={isTermView ? 'Daftar Termin Pembayaran PO' : 'Daftar Purchase Order'}
          description={`Menampilkan ${visibleCount} dari ${data.pagination.total.toLocaleString('id-ID')} ${isTermView ? 'termin' : 'PO'} terfilter (tanggal acuan ${formatDate(data.today)}, WIB).`}
          action={
            <div className="flex items-center gap-2">
              {loading ? (
                <Badge tone="info" dot>
                  Memuat…
                </Badge>
              ) : (
                <Badge tone="neutral">
                  Halaman {data.pagination.page}/{data.pagination.totalPages}
                </Badge>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={exportExcel}
                loading={exporting}
                leadingIcon={<Download aria-hidden className="size-4" />}
              >
                Export Excel
              </Button>
            </div>
          }
        />
        <CardBody className="p-0">
          {isTermView ? (
            data.terms.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title="Belum ada termin yang cocok"
                  description="Tidak ada termin pembayaran yang sesuai dengan filter yang dipilih."
                />
              </div>
            ) : (
              <div className="max-h-[640px] overflow-auto">
                <table className="w-full min-w-[1280px] border-collapse text-sm">
                  <thead>
                    <tr className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-700">
                      <th className="px-3 py-2.5 font-semibold">No PO</th>
                      <th className="px-2 py-2.5 font-semibold">Proyek</th>
                      <th className="px-2 py-2.5 font-semibold">Vendor</th>
                      <th className="px-2 py-2.5 font-semibold">Termin</th>
                      <th className="px-2 py-2.5 text-right font-semibold">Jumlah</th>
                      <th className="px-2 py-2.5 font-semibold">Tanggal Efektif</th>
                      <th className="px-2 py-2.5 font-semibold">Giro</th>
                      <th className="px-2 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.terms.map((term) => (
                      <tr
                        key={term.id}
                        className="border-b border-slate-100 align-top last:border-0 odd:bg-white even:bg-slate-50/60 hover:bg-indigo-50/40"
                      >
                        <td className="px-3 py-2.5">
                          <span className="block font-semibold text-slate-900">
                            {term.poNumber ?? (term.isForecast ? 'Forecast' : '—')}
                          </span>
                          <span className="block text-xs text-slate-600">
                            Termin Rencana Bayar
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <Link
                            href={`/projects/${term.projectId}?tab=procurement`}
                            className="font-medium text-indigo-700 underline-offset-2 hover:underline"
                          >
                            {term.projectCode} — {term.projectName}
                          </Link>
                          <span className="block text-xs text-slate-600">
                            {term.projectStatus}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <span className="block text-slate-900">{term.vendor ?? '—'}</span>
                          {term.brand ? (
                            <span className="block text-xs text-slate-600">{term.brand}</span>
                          ) : null}
                        </td>
                        <td className="px-2 py-2.5">
                          <span className="block font-medium text-slate-900">{term.label}</span>
                          <span className="mt-0.5 inline-flex flex-wrap items-center gap-1">
                            {term.paymentMethod ? (
                              <Badge tone="neutral">
                                {PO_PAYMENT_METHOD_LABELS[term.paymentMethod] ??
                                  term.paymentMethod}
                              </Badge>
                            ) : null}
                            {term.notes ? (
                              <span className="block max-w-[160px] truncate text-xs text-slate-500" title={term.notes}>
                                {term.notes}
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className="num px-2 py-2.5 text-right font-semibold text-slate-900">
                          {formatCurrency(term.amount)}
                        </td>
                        <td className="px-2 py-2.5">
                          <span className="block whitespace-nowrap font-medium text-slate-900">
                            {formatDate(term.effectiveDate)}
                          </span>
                          <span className="block text-xs text-slate-600">
                            {termEffectiveHint(term)}
                            {term.plannedDate ? ` • rencana ${formatDate(term.plannedDate)}` : ''}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          {term.giroNumber || term.giroDueDate ? (
                            <>
                              <span className="block font-medium text-slate-900">
                                {term.giroNumber ?? '—'}
                              </span>
                              <span className="block text-xs text-slate-600">
                                Cair {formatDate(term.giroDueDate)}
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          <TermStatusCell term={term} />
                        </td>
                        <td className="px-3 py-2.5">
                          {term.isLocked ? (
                            <Badge
                              tone="neutral"
                              title="Termin lunas pada periode yang sudah ditutup (Snapshot)."
                            >
                              <Lock aria-hidden className="size-3.5" />
                              Terkunci
                            </Badge>
                          ) : !canManageFinance ? (
                            <span className="text-xs text-slate-500">Hanya lihat</span>
                          ) : availableTermActions(term).length === 0 ? (
                            <span className="text-xs text-slate-500">Tidak ada aksi</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {availableTermActions(term).map((action) => (
                                <Button
                                  key={action}
                                  type="button"
                                  size="sm"
                                  variant={action === 'batalkan' ? 'ghost' : action === 'bayar' ? 'primary' : 'outline'}
                                  className={action === 'batalkan' ? 'text-rose-700 hover:bg-rose-50' : undefined}
                                  onClick={() =>
                                    setActionDialog({ open: true, term, action })
                                  }
                                >
                                  {action === 'bayar'
                                    ? 'Bayar'
                                    : TERM_ACTION_LABELS[action]}
                                </Button>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : data.rows.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="Belum ada PO yang cocok"
                description="Tidak ada Purchase Order yang sesuai dengan filter yang dipilih."
              />
            </div>
          ) : (
            <div className="max-h-[640px] overflow-auto">
              <table className="w-full min-w-[1160px] border-collapse text-sm">
                <thead>
                  <tr className="sticky top-0 z-10 border-b border-slate-200 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-700">
                    <th className="px-3 py-2.5 font-semibold">No PO</th>
                    <th className="px-2 py-2.5 font-semibold">Proyek</th>
                    <th className="px-2 py-2.5 font-semibold">Vendor</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Total Nilai</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Sudah Dibayar</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Giro Beredar</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Sisa</th>
                    <th className="px-2 py-2.5 font-semibold">Jatuh Tempo</th>
                    <th className="px-2 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr
                      key={row.id}
                      className="border-b border-slate-100 align-top last:border-0 odd:bg-white even:bg-slate-50/60 hover:bg-indigo-50/40"
                    >
                      <td className="px-3 py-2.5">
                        <span className="block font-semibold text-slate-900">
                          {row.poNumber ?? (row.isForecast ? 'Forecast' : '—')}
                        </span>
                        <span className="block text-xs text-slate-600">
                          {row.budgetItemCode} • {row.budgetItemDescription}
                        </span>
                        {row.paymentTermsCount > 0 ? (
                          <Badge tone="violet" className="mt-1">
                            {row.paymentTermsCount} termin
                          </Badge>
                        ) : null}
                      </td>
                      <td className="px-2 py-2.5">
                        <Link
                          href={`/projects/${row.projectId}`}
                          className="font-medium text-indigo-700 underline-offset-2 hover:underline"
                        >
                          {row.projectCode} — {row.projectName}
                        </Link>
                        <span className="block text-xs text-slate-600">{row.projectStatus}</span>
                      </td>
                      <td className="px-2 py-2.5">
                        <span className="block text-slate-900">{row.vendor ?? '—'}</span>
                        {row.brand ? (
                          <span className="block text-xs text-slate-600">{row.brand}</span>
                        ) : null}
                      </td>
                      <td className="num px-2 py-2.5 text-right font-medium text-slate-900">
                        {formatCurrency(row.poValue)}
                      </td>
                      <td className="num px-2 py-2.5 text-right text-emerald-700">
                        {formatCurrency(row.paidAmount)}
                      </td>
                      <td className="num px-2 py-2.5 text-right text-sky-700">
                        {formatCurrency(row.giroOutstandingAmount)}
                      </td>
                      <td className="num px-2 py-2.5 text-right font-semibold text-rose-700">
                        {formatCurrency(row.remainingAmount)}
                      </td>
                      <td className="px-2 py-2.5">
                        <DueDateCell row={row} />
                      </td>
                      <td className="px-2 py-2.5">
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="px-3 py-2.5">
                        <Link
                          href={`/projects/${row.projectId}?tab=procurement`}
                          className="text-xs font-semibold text-indigo-700 underline-offset-2 hover:underline"
                        >
                          Lihat Proyek
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-sm">
            <p className="text-slate-600">
              Total {data.pagination.total.toLocaleString('id-ID')}{' '}
              {isTermView ? 'termin' : 'PO'} • {data.pagination.pageSize} per halaman
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={data.pagination.page <= 1 || loading}
                onClick={() =>
                  setFilters((current) => ({ ...current, page: current.page - 1 }))
                }
              >
                Sebelumnya
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={data.pagination.page >= data.pagination.totalPages || loading}
                onClick={() =>
                  setFilters((current) => ({ ...current, page: current.page + 1 }))
                }
              >
                Berikutnya
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      <p className="text-xs text-slate-500">
        Data terakhir dimuat: {formatDateTimeWib(data.generatedAt)}
      </p>

      <FinancePoActionDialog
        open={actionDialog.open}
        term={actionDialog.term}
        initialAction={actionDialog.action}
        onClose={() => setActionDialog({ open: false, term: null })}
        onSuccess={() => setRefreshKey((current) => current + 1)}
      />
    </div>
  );
}
