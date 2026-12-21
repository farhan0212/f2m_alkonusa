'use client';

import {
  BadgeCheck,
  Banknote,
  CalendarClock,
  ClipboardList,
  FileSpreadsheet,
  Pencil,
  Plus,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Decimal from 'decimal.js';

import { Alert, EmptyState } from '@/components/ui/alert';
import { Badge, PoStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { KpiCard } from '@/components/ui/kpi-card';
import { apiRequest, errorMessage } from '@/lib/api';
import type {
  ProcurementBudgetItemDTO,
  ProcurementMatrixDTO,
  ProjectDetailDTO,
  PurchaseOrderDTO,
} from '@/lib/dto';
import { formatCurrency, formatDate } from '@/lib/format';
import {
  PO_PAYMENT_METHOD_LABELS,
  PO_PAYMENT_TERM_STATUS_LABELS,
  type Role,
} from '@/lib/roles';
import type { NotifyFn } from './project-workspace';
import { BudgetItemDialog } from './budget-item-dialog';
import { flattenPoTermRows, PoTermToggleCell, type PoTermRow } from './po-tree';
import { PurchaseOrderDialog } from './purchase-order-dialog';

const DIVISION_STYLES: Record<string, { bar: string; tile: string }> = {
  A: { bar: 'border-l-sky-500', tile: 'bg-sky-100 text-sky-900 ring-sky-300' },
  B: { bar: 'border-l-emerald-500', tile: 'bg-emerald-100 text-emerald-900 ring-emerald-300' },
  C: { bar: 'border-l-amber-500', tile: 'bg-amber-100 text-amber-900 ring-amber-300' },
  D: { bar: 'border-l-violet-500', tile: 'bg-violet-100 text-violet-900 ring-violet-300' },
  E: { bar: 'border-l-rose-500', tile: 'bg-rose-100 text-rose-900 ring-rose-300' },
};

const DIVISION_FALLBACK = {
  bar: 'border-l-slate-400',
  tile: 'bg-slate-100 text-slate-800 ring-slate-300',
};

export function ProcurementTab({
  project,
  procurement,
  effectiveRole,
  notify,
}: {
  project: ProjectDetailDTO;
  procurement: ProcurementMatrixDTO;
  effectiveRole: Role;
  notify: NotifyFn;
}) {
  const router = useRouter();
  const canManage = effectiveRole === 'ADMIN' || effectiveRole === 'PURCHASING';
  const canEditMos =
    effectiveRole === 'ADMIN' ||
    effectiveRole === 'PIC_PROYEK' ||
    effectiveRole === 'PM_PROYEK';
  const [budgetDialog, setBudgetDialog] = useState<{
    open: boolean;
    budgetItemId?: string;
    divisionId?: string;
  }>({ open: false });
  const [poDialog, setPoDialog] = useState<{
    open: boolean;
    budgetItemId?: string;
    poId?: string;
  }>({ open: false });
  const [collapsedPoIds, setCollapsedPoIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [deletingBudgetId, setDeletingBudgetId] = useState<string | null>(null);
  const [deletingPoId, setDeletingPoId] = useState<string | null>(null);

  const activeBudgetItem = procurement.items.find((item) => item.id === poDialog.budgetItemId);
  const editingBudgetItem = procurement.items.find((item) => item.id === budgetDialog.budgetItemId);
  const editingPo = activeBudgetItem?.purchaseOrders.find((order) => order.id === poDialog.poId);

  const deleteBudgetItem = async (item: ProcurementBudgetItemDTO) => {
    if (deletingBudgetId) return;
    const hasPo = item.purchaseOrders.length > 0;
    const message = hasPo
      ? `Hapus item "${item.itemCode}" beserta ${item.purchaseOrders.length} PO dan seluruh jadwal pembayarannya?`
      : `Hapus item anggaran "${item.itemCode}"?`;

    if (!window.confirm(message)) {
      return;
    }

    setDeletingBudgetId(item.id);

    try {
      await apiRequest(
        `/api/projects/${project.id}/procurement/budget/${item.id}${hasPo ? '?cascade=true' : ''}`,
        { method: 'DELETE' },
      );
      notify('success', 'Item anggaran dihapus.');
      router.refresh();
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setDeletingBudgetId(null);
    }
  };

  const deletePo = async (order: PurchaseOrderDTO) => {
    if (deletingPoId) return;

    const label = order.poNumber ?? 'PO tanpa nomor';
    const message = `Hapus ${label} beserta seluruh termin/jadwal pembayarannya?`;

    if (!window.confirm(message)) {
      return;
    }

    setDeletingPoId(order.id);

    try {
      await apiRequest(`/api/projects/${project.id}/procurement/${order.id}`, {
        method: 'DELETE',
      });
      notify('success', 'Item PO dihapus.');
      router.refresh();
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setDeletingPoId(null);
    }
  };

  const grouped = project.divisions.map((division) => ({
    division,
    items: procurement.items.filter((item) => item.divisionId === division.id),
  }));

  const togglePoExpanded = (poId: string) => {
    setCollapsedPoIds((current) => {
      const next = new Set(current);
      if (next.has(poId)) {
        next.delete(poId);
      } else {
        next.add(poId);
      }
      return next;
    });
  };

  // Semua PO terbuka secara default; yang ditutup pengguna disimpan di state.
  const expandedPoIds: ReadonlySet<string> = new Set(
    procurement.items
      .flatMap((item) => item.purchaseOrders.map((order) => order.id))
      .filter((id) => !collapsedPoIds.has(id)),
  );

  const forecastCount = countForecast(procurement);
  const varianceNegative = Number(procurement.totals.totalVariance) < 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Total Anggaran PB"
          value={formatCurrency(procurement.totals.totalPbBudgetValue)}
          hint={`${procurement.totals.budgetItemCount} item anggaran`}
          icon={<ClipboardList className="size-4" />}
        />
        <KpiCard
          label="Total Komitmen PO"
          value={formatCurrency(procurement.totals.totalPoValue)}
          hint={`${procurement.totals.poCount} item PO termasuk multi-PO`}
          tone="info"
          icon={<Banknote className="size-4" />}
        />
        <KpiCard
          label="Selisih PB vs PO"
          value={formatCurrency(procurement.totals.totalVariance)}
          hint={`${procurement.totals.overBudgetItemCount} item melebihi pagu`}
          tone={varianceNegative ? 'negative' : 'positive'}
          icon={<FileSpreadsheet className="size-4" />}
        />
        <KpiCard
          label="Status PO"
          value={`${procurement.totals.poCount - forecastCount} resmi`}
          hint={`${forecastCount} forecast • forecast belum menjadi komitmen final`}
          tone="positive"
          icon={<BadgeCheck className="size-4" />}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-700 shadow-sm">
        <span className="font-semibold text-slate-900">Keterangan status:</span>
        <span className="inline-flex items-center gap-1.5">
          <Badge tone="info" dot>
            FORECAST
          </Badge>
          estimasi perencanaan
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Badge tone="success" dot>
            PO RESMI
          </Badge>
          PO bernomor final
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Badge tone="violet">TERMIN</Badge>
          pembayaran PO dipecah per termin
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Badge tone="neutral">Milestone</Badge>
          5 tanggal backward dari target MOS
        </span>
        {canEditMos ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-indigo-700">
            <TriangleAlert aria-hidden className="size-3.5" />
            Anda dapat mengubah tanggal target MOS.
          </span>
        ) : null}
      </div>

      {procurement.warnings.length > 0 ? (
        <Alert tone="warning" title="Catatan pengadaan">
          <ul className="list-inside list-disc space-y-0.5">
            {procurement.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {procurement.items.length === 0 ? (
        <Card>
          <CardBody>
            <EmptyState
              title="Belum ada item anggaran"
              description={
                canManage
                  ? 'Tambahkan item anggaran (PB) per divisi, lalu pecah menjadi satu atau beberapa PO.'
                  : 'Purchasing belum membuat item anggaran untuk proyek ini.'
              }
              action={
                canManage ? (
                  <Button onClick={() => setBudgetDialog({ open: true })} leadingIcon={<Plus aria-hidden className="size-4" />}>
                    Tambah Item Anggaran
                  </Button>
                ) : undefined
              }
            />
          </CardBody>
        </Card>
      ) : null}

      {grouped.map(({ division, items }) => {
        const style = DIVISION_STYLES[division.code] ?? DIVISION_FALLBACK;
        const poCount = items.reduce((total, item) => total + item.purchaseOrders.length, 0);

        return (
          <Card key={division.id} className={`overflow-hidden border-l-4 ${style.bar}`}>
            <CardHeader
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span
                    aria-hidden
                    className={`grid size-7 place-items-center rounded-md text-sm font-bold ring-1 ${style.tile}`}
                  >
                    {division.code}
                  </span>
                  Divisi {division.code} — {division.name}
                </span>
              }
              description={`${items.length} item anggaran • ${poCount} PO`}
              action={
                canManage ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setBudgetDialog({ open: true, divisionId: division.id })}
                    leadingIcon={<Plus aria-hidden className="size-4" />}
                  >
                    Tambah Item
                  </Button>
                ) : (
                  <Badge tone="neutral">Divisi {division.code}</Badge>
                )
              }
            />
            <CardBody className="space-y-3">
              {items.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-center text-sm text-slate-500">
                  Belum ada item pada divisi ini.
                </p>
              ) : (
                items.map((item) => {
                  const multiPo = item.purchaseOrders.length > 1;

                  return (
                    <div key={item.id} className="overflow-hidden rounded-lg border border-slate-200">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700 ring-1 ring-slate-300">
                              {item.itemCode}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">
                              {item.description}
                            </span>
                            {item.aggregate.isOverBudget ? (
                              <Badge tone="danger">
                                <TriangleAlert aria-hidden className="size-3.5" />
                                Melebihi pagu
                              </Badge>
                            ) : item.aggregate.isFullyAllocated ? (
                              <Badge tone="success" dot>
                                Terpakai penuh
                              </Badge>
                            ) : (
                              <Badge tone="neutral" dot>
                                Sisa anggaran
                              </Badge>
                            )}
                            {multiPo ? (
                              <Badge tone="violet">MULTI-PO · {item.purchaseOrders.length} PO</Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 text-sm text-slate-700">
                            PB <strong>{formatCurrency(item.pbBudgetValue)}</strong> • PO{' '}
                            <strong>{formatCurrency(item.aggregate.totalPoValue)}</strong> • Sisa{' '}
                            <span
                              className={
                                Number(item.aggregate.variance) < 0
                                  ? 'font-bold text-rose-700'
                                  : 'font-bold text-slate-900'
                              }
                            >
                              {formatCurrency(item.aggregate.variance)}
                            </span>
                          </p>
                          {item.specification ? (
                            <p className="mt-0.5 text-xs text-slate-600">{item.specification}</p>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {canManage ? (
                            <>
                              <Button
                                size="sm"
                                onClick={() => setPoDialog({ open: true, budgetItemId: item.id })}
                                leadingIcon={<Plus aria-hidden className="size-4" />}
                              >
                                Tambah PO
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setBudgetDialog({ open: true, budgetItemId: item.id })
                                }
                                leadingIcon={<Pencil aria-hidden className="size-4" />}
                              >
                                Ubah
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-rose-700 hover:bg-rose-50"
                                loading={deletingBudgetId === item.id}
                                disabled={deletingBudgetId !== null && deletingBudgetId !== item.id}
                                onClick={() => void deleteBudgetItem(item)}
                                leadingIcon={<X aria-hidden className="size-4" />}
                              >
                                Hapus
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>

                      {item.purchaseOrders.length === 0 ? (
                        <p className="bg-white px-3 py-5 text-center text-sm text-slate-500">
                          Belum ada PO. Nilai PB dihitung sekali meskipun dipecah menjadi beberapa
                          PO.
                        </p>
                      ) : (
                        <div className="matrix-scroll max-h-[560px] rounded-lg border-t border-slate-200">
                          <table className="w-full min-w-[1240px] border-collapse text-sm">
                            <thead>
                              <tr className="border-b border-slate-200 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-700">
                                <th className="sticky top-0 z-10 bg-slate-100 px-3 py-2.5 font-bold">Status / No. PO</th>
                                <th className="sticky top-0 z-10 bg-slate-100 px-2 py-2.5 font-bold">Merk / Supplier</th>
                                <th className="sticky top-0 z-10 bg-slate-100 px-2 py-2.5 text-right font-bold">Nilai PO</th>
                                <th className="sticky top-0 z-10 bg-slate-100 px-2 py-2.5 text-right font-bold">Rencana Bayar</th>
                                <th className="sticky top-0 z-10 bg-slate-100 px-2 py-2.5 font-bold">Target MOS</th>
                                <th className="sticky top-0 z-10 bg-slate-100 px-2 py-2.5 font-bold">Termin</th>
                                <th className="sticky top-0 z-10 bg-slate-100 px-3 py-2.5 text-right font-bold">Aksi</th>
                              </tr>
                            </thead>
                            <tbody>
                              {flattenPoTermRows(item.purchaseOrders, expandedPoIds).map((row) => {
                                if (row.kind === 'term') {
                                  return (
                                    <PoTermDetailRow
                                      key={`term-${row.order.id}-${row.term.id}`}
                                      row={row}
                                    />
                                  );
                                }

                                const order = row.order;
                                const termTotal = order.paymentTerms.reduce(
                                  (sum, term) => sum.plus(term.amount),
                                  new Decimal(0),
                                );
                                const paidTotal = order.paymentTerms
                                  .filter((term) => term.status === 'LUNAS')
                                  .reduce((sum, term) => sum.plus(term.amount), new Decimal(0));
                                const nextDueDate =
                                  order.paymentTerms
                                    .filter((term) => term.status !== 'LUNAS')
                                    .map((term) => term.plannedDate ?? term.giroDueDate)
                                    .filter((value): value is string => value !== null)
                                    .sort()[0] ?? null;

                                return (
                                <tr
                                  key={order.id}
                                  className="border-b border-slate-100 odd:bg-white even:bg-slate-50/60 last:border-0"
                                >
                                  <td className="px-3 py-2.5 align-top">
                                    <PoTermToggleCell row={row} onToggle={togglePoExpanded}>
                                      <div className="flex flex-col gap-1">
                                        <div className="flex flex-wrap items-center gap-1">
                                          <PoStatusBadge isForecast={order.isForecast} />
                                        </div>
                                        <span className="font-mono text-xs font-medium text-slate-700">
                                          {order.poNumber ?? 'tanpa nomor'}
                                        </span>
                                        {order.heldSchedules.held ? (
                                          <Badge tone="warning">
                                            <TriangleAlert aria-hidden className="size-3.5" />
                                            Jadwal ditahan
                                          </Badge>
                                        ) : null}
                                        {order.hasPaymentTerms ? (
                                          <Badge tone="violet">
                                            {order.paymentTerms.length} termin
                                          </Badge>
                                        ) : null}
                                      </div>
                                    </PoTermToggleCell>
                                  </td>
                                  <td className="px-2 py-2.5 align-top text-slate-800">
                                    <span className="block font-medium">{order.brand ?? '—'}</span>
                                    <span className="block text-xs text-slate-600">
                                      {order.supplierName ?? '—'}
                                    </span>
                                  </td>
                                  <td className="px-2 py-2.5 text-right align-top font-semibold tabular-nums text-slate-900">
                                    {formatCurrency(order.poValue)}
                                  </td>
                                  <td className="px-2 py-2.5 text-right align-top tabular-nums text-slate-700">
                                    <span className="block font-medium">
                                      {formatCurrency(termTotal.toFixed(2))}
                                    </span>
                                    <span className="block text-xs text-slate-600">
                                      Dibayar {formatCurrency(paidTotal.toFixed(2))}
                                    </span>
                                  </td>
                                  <td className="px-2 py-2.5 align-top">
                                    <span className="block font-semibold text-slate-900">
                                      {formatDate(order.mosTargetDate)}
                                    </span>
                                    <span className="block text-xs text-slate-600">
                                      Penanda target material
                                    </span>
                                  </td>
                                  <td className="px-2 py-2.5 align-top text-slate-700">
                                    <span className="block font-semibold text-slate-900">
                                      {order.paymentTerms.length} termin
                                    </span>
                                    <span className="block text-xs text-slate-600">
                                      Jatuh tempo berikutnya: {formatDate(nextDueDate)}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5 align-top text-right">
                                    <div className="flex flex-col items-end gap-1">
                                      {canManage || canEditMos ? (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          onClick={() =>
                                            setPoDialog({
                                              open: true,
                                              budgetItemId: item.id,
                                              poId: order.id,
                                            })
                                          }
                                          leadingIcon={
                                            canManage ? (
                                              <Pencil aria-hidden className="size-4" />
                                            ) : (
                                              <CalendarClock aria-hidden className="size-4" />
                                            )
                                          }
                                        >
                                          {canManage ? 'Ubah PO' : 'Atur MOS'}
                                        </Button>
                                      ) : null}
                                      {canManage ? (
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          className="text-rose-700 hover:bg-rose-50"
                                          loading={deletingPoId === order.id}
                                          disabled={
                                            deletingPoId !== null && deletingPoId !== order.id
                                          }
                                          onClick={() => void deletePo(order)}
                                          leadingIcon={<X aria-hidden className="size-4" />}
                                        >
                                          Hapus
                                        </Button>
                                      ) : null}
                                    </div>
                                  </td>
                                </tr>
                                );
                              })}
                            </tbody>
                            <tfoot>
                              <tr className="bg-slate-100 text-xs font-semibold text-slate-800">
                                <td className="px-3 py-2" colSpan={2}>
                                  Total PO item ini
                                </td>
                                <td className="px-2 py-2 text-right tabular-nums">
                                  {formatCurrency(item.aggregate.totalPoValue)}
                                </td>
                                <td className="px-2 py-2 text-right text-slate-600" colSpan={4}>
                                  Sisa terhadap PB: {formatCurrency(item.aggregate.variance)}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardBody>
          </Card>
        );
      })}

      {canManage ? (
        <>
          <BudgetItemDialog
            key={`budget-${budgetDialog.budgetItemId ?? budgetDialog.divisionId ?? 'new'}-${budgetDialog.open}`}
            open={budgetDialog.open}
            onClose={() => setBudgetDialog({ open: false })}
            projectId={project.id}
            divisions={project.divisions}
            budgetItem={editingBudgetItem}
            defaultDivisionId={budgetDialog.divisionId}
            onSaved={(message) => notify('success', message)}
          />
          {activeBudgetItem ? (
            <PurchaseOrderDialog
              key={`po-${poDialog.poId ?? 'new'}-${poDialog.open}`}
              open={poDialog.open}
              onClose={() => setPoDialog({ open: false })}
              projectId={project.id}
              budgetItem={activeBudgetItem}
              purchaseOrder={editingPo}
              canEditDetails
              canEditMos={canEditMos}
              onSaved={(message) => notify('success', message)}
            />
          ) : null}
        </>
      ) : canEditMos ? (
        activeBudgetItem ? (
          <PurchaseOrderDialog
            key={`po-mos-${poDialog.poId ?? 'new'}-${poDialog.open}`}
            open={poDialog.open}
            onClose={() => setPoDialog({ open: false })}
            projectId={project.id}
            budgetItem={activeBudgetItem}
            purchaseOrder={editingPo}
            canEditDetails={false}
            canEditMos
            onSaved={(message) => notify('success', message)}
          />
        ) : null
      ) : null}
    </div>
  );
}

function countForecast(procurement: ProcurementMatrixDTO): number {
  return procurement.items.reduce(
    (total, item) => total + item.purchaseOrders.filter((order) => order.isForecast).length,
    0,
  );
}

/** Baris rincian termin di bawah PO pada tabel pengadaan. */
function PoTermDetailRow({ row }: { row: PoTermRow }) {
  const { term } = row;

  return (
    <tr className="border-b border-slate-100 bg-violet-50/40 last:border-0">
      <td colSpan={11} className="px-3 py-2">
        <div className="ml-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700">
          <span className="font-mono text-[11px] text-slate-500">
            Termin {row.index + 1}/{row.count}
          </span>
          <span className="font-semibold text-slate-900">{term.label}</span>
          {term.percentage !== null ? (
            <span className="tabular-nums">{Number(term.percentage)}%</span>
          ) : null}
          <span className="font-semibold tabular-nums">{formatCurrency(term.amount)}</span>
          <span>Rencana bayar: {formatDate(term.plannedDate)}</span>
          <Badge tone="neutral">
            {PO_PAYMENT_METHOD_LABELS[term.paymentMethod] ?? term.paymentMethod}
          </Badge>
          <Badge
            tone={
              term.status === 'LUNAS'
                ? 'success'
                : term.status === 'GIRO_BEREDAR'
                  ? 'info'
                  : 'neutral'
            }
          >
            {PO_PAYMENT_TERM_STATUS_LABELS[term.status] ?? term.status}
          </Badge>
          {term.giroNumber ? (
            <span>
              Giro {term.giroNumber} · cair {formatDate(term.giroDueDate)}
            </span>
          ) : null}
          {term.paidDate ? <span>Dibayar {formatDate(term.paidDate)}</span> : null}
          {term.notes ? <span className="text-slate-500">{term.notes}</span> : null}
        </div>
      </td>
    </tr>
  );
}
