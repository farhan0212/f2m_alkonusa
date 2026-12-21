"use client";

import Decimal from "decimal.js";
import { ArrowLeftRight, Check, Lock, Save, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import {
  FinancePoActionDialog,
  TERM_ACTION_LABELS,
  availableTermActions,
  toTermActionTarget,
  type TermAction,
  type TermActionCandidate,
  type TermActionTarget,
} from "@/components/finance/finance-po-action-dialog";
import { Alert, EmptyState } from "@/components/ui/alert";
import { Badge, PoStatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { apiRequest, errorMessage } from "@/lib/api";
import { buildProgressComparisonRows } from "@/core/engine/progressComparison";
import type {
  CashFlowContractDTO,
  CashFlowDTO,
  CashFlowItemDTO,
  ProjectDetailDTO,
} from "@/lib/dto";
import {
  formatCurrency,
  formatDate,
  periodKey,
  periodLabel,
  trimNumericString,
} from "@/lib/format";
import {
  PO_PAYMENT_METHOD_LABELS,
  PO_PAYMENT_TERM_STATUS_LABELS,
  type Role,
} from "@/lib/roles";
import {
  ProjectCashFlowChartCard,
  ProjectProgressChartCard,
  buildProjectCashFlowChartData,
  buildProjectProgressChartData,
} from "./project-cash-flow-chart";
import { RealizationMatrix } from "./realization-matrix";
import type { NotifyFn } from "./project-workspace";

interface MonthColumn {
  key: string;
  year: number;
  month: number;
  label: string;
}

const DIVISION_STYLES: Record<string, { bar: string; tile: string }> = {
  A: { bar: "border-l-sky-500", tile: "bg-sky-100 text-sky-900 ring-sky-300" },
  B: {
    bar: "border-l-emerald-500",
    tile: "bg-emerald-100 text-emerald-900 ring-emerald-300",
  },
  C: {
    bar: "border-l-amber-500",
    tile: "bg-amber-100 text-amber-900 ring-amber-300",
  },
  D: {
    bar: "border-l-violet-500",
    tile: "bg-violet-100 text-violet-900 ring-violet-300",
  },
  E: {
    bar: "border-l-rose-500",
    tile: "bg-rose-100 text-rose-900 ring-rose-300",
  },
};

const DIVISION_FALLBACK = {
  bar: "border-l-slate-400",
  tile: "bg-slate-100 text-slate-800 ring-slate-300",
};

function buildMonthColumns(cashFlow: CashFlowDTO): MonthColumn[] {
  return cashFlow.months.map((month) => ({
    key: periodKey(month.periodYear, month.periodMonth),
    year: month.periodYear,
    month: month.periodMonth,
    label: periodLabel(month.periodYear, month.periodMonth),
  }));
}

function percentNumber(value: string | null): number {
  return value === null ? 0 : Number(value);
}

function lastFilledPercent(
  values: Record<string, string> | undefined,
  columns: MonthColumn[],
): string {
  const row = values ?? {};
  const lastFilled = [...columns]
    .reverse()
    .find((column) => (row[column.key] ?? "").trim() !== "");

  return lastFilled ? `${percentNumber(row[lastFilled.key] ?? "")}%` : "—";
}

export function CashFlowTab({
  project,
  cashFlow,
  effectiveRole,
  notify,
}: {
  project: ProjectDetailDTO;
  cashFlow: CashFlowDTO;
  effectiveRole: Role;
  notify: NotifyFn;
}) {
  const router = useRouter();
  const canManageFinance =
    effectiveRole === "ADMIN" || effectiveRole === "KEUANGAN";
  const columns = useMemo(() => buildMonthColumns(cashFlow), [cashFlow]);

  const monthRows = cashFlow.months;
  const items = cashFlow.items;
  const chartData = useMemo(
    () => buildProjectCashFlowChartData(cashFlow),
    [cashFlow],
  );
  const progressChartData = useMemo(
    () => buildProjectProgressChartData(cashFlow),
    [cashFlow],
  );

  const monthMeta = useMemo(
    () =>
      new Map(
        cashFlow.months.map((month) => [
          periodKey(month.periodYear, month.periodMonth),
          month,
        ]),
      ),
    [cashFlow.months],
  );

  const splitCountByBudget = useMemo(() => {
    const map = new Map<string, number>();

    for (const item of items) {
      map.set(item.budgetItemId, (map.get(item.budgetItemId) ?? 0) + 1);
    }

    return map;
  }, [items]);

  const divisionGroups = useMemo(() => {
    const order = new Map(
      project.divisions.map((division, index) => [division.code, index]),
    );
    const groups = new Map<
      string,
      { code: string; name: string; items: CashFlowItemDTO[] }
    >();

    for (const item of items) {
      const existing = groups.get(item.divisionCode);

      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(item.divisionCode, {
          code: item.divisionCode,
          name: item.divisionName,
          items: [item],
        });
      }
    }

    return Array.from(groups.values()).sort(
      (left, right) =>
        (order.get(left.code) ?? 99) - (order.get(right.code) ?? 99),
    );
  }, [items, project.divisions]);

  const cashInByContract = useMemo(() => {
    const map = new Map<
      string,
      Map<string, CashFlowContractDTO["months"][number]>
    >();

    for (const contract of cashFlow.contracts) {
      const inner = new Map<string, CashFlowContractDTO["months"][number]>();

      for (const month of contract.months) {
        inner.set(periodKey(month.periodYear, month.periodMonth), month);
      }

      map.set(contract.contractId, inner);
    }

    return map;
  }, [cashFlow.contracts]);

  const comparisonByContract = useMemo(() => {
    const map = new Map<
      string,
      Map<string, ReturnType<typeof buildProgressComparisonRows>[number]>
    >();

    for (const contract of cashFlow.contracts) {
      const rows = buildProgressComparisonRows(
        contract.months.map((month) => ({
          periodYear: month.periodYear,
          periodMonth: month.periodMonth,
          rencanaProgress: month.cumulativeProgress,
          realisasiProgress: month.realizationProgress,
        })),
      );

      map.set(
        contract.contractId,
        new Map(
          rows.map((row) => [periodKey(row.periodYear, row.periodMonth), row]),
        ),
      );
    }

    return map;
  }, [cashFlow.contracts]);

  const cashOutByItem = useMemo(() => {
    const map = new Map<string, Map<string, Decimal>>();

    for (const item of items) {
      const inner = new Map<string, Decimal>();

      for (const period of item.periods) {
        const key = periodKey(period.periodYear, period.periodMonth);
        inner.set(key, (inner.get(key) ?? new Decimal(0)).plus(period.amount));
      }

      map.set(item.purchaseOrderItemId, inner);
    }

    return map;
  }, [items]);

  const initialProgress = useMemo(() => {
    const state: Record<string, Record<string, string>> = {};

    for (const contract of cashFlow.contracts) {
      const row: Record<string, string> = {};
      const source = cashInByContract.get(contract.contractId);

      for (const column of columns) {
        const month = source?.get(column.key);

        row[column.key] =
          month && month.cumulativeProgress !== null
            ? trimNumericString(month.cumulativeProgress)
            : "";
      }

      state[contract.contractId] = row;
    }

    return state;
  }, [cashFlow.contracts, cashInByContract, columns]);

  const initialRealizationProgress = useMemo(() => {
    const state: Record<string, Record<string, string>> = {};

    for (const contract of cashFlow.contracts) {
      const row: Record<string, string> = {};
      const source = cashInByContract.get(contract.contractId);

      for (const column of columns) {
        const month = source?.get(column.key);

        row[column.key] =
          month && month.realizationProgress !== null
            ? trimNumericString(month.realizationProgress)
            : "";
      }

      state[contract.contractId] = row;
    }

    return state;
  }, [cashFlow.contracts, cashInByContract, columns]);

  const [progress, setProgress] =
    useState<Record<string, Record<string, string>>>(initialProgress);
  const [realizationProgress, setRealizationProgress] =
    useState<Record<string, Record<string, string>>>(initialRealizationProgress);
  const [savingContract, setSavingContract] = useState<string | null>(null);
  const [savingRealizationContract, setSavingRealizationContract] = useState<
    string | null
  >(null);
  const [pendingSchedule, setPendingSchedule] = useState<string | null>(null);
  const [termAction, setTermAction] = useState<{
    open: boolean;
    term: TermActionTarget | null;
    action?: TermAction;
  }>({ open: false, term: null });

  const setProgressValue = (contractId: string, key: string, value: string) => {
    setProgress((current) => ({
      ...current,
      [contractId]: { ...(current[contractId] ?? {}), [key]: value },
    }));
  };

  const setRealizationValue = (
    contractId: string,
    key: string,
    value: string,
  ) => {
    setRealizationProgress((current) => ({
      ...current,
      [contractId]: { ...(current[contractId] ?? {}), [key]: value },
    }));
  };

  const saveProgress = async (contract: CashFlowContractDTO) => {
    if (savingContract) return;
    const row = progress[contract.contractId] ?? {};
    const plans = columns
      .filter((column) => (row[column.key] ?? "").trim() !== "")
      .map((column) => ({
        periodYear: column.year,
        periodMonth: column.month,
        cumulativeProgress: (row[column.key] ?? "").trim(),
      }));

    if (plans.length === 0) {
      notify("danger", "Isi minimal satu bulan progres sebelum menyimpan.");
      return;
    }

    setSavingContract(contract.contractId);

    try {
      await apiRequest(`/api/projects/${project.id}/cashflow`, {
        method: "POST",
        body: JSON.stringify({
          action: "save-progress",
          payload: {
            contractId: contract.contractId,
            plans,
            replaceMissing: true,
          },
        }),
      });

      notify(
        "success",
        `Rencana progres "${contract.contractName}" tersimpan.`,
      );
      router.refresh();
    } catch (error) {
      notify("danger", errorMessage(error));
    } finally {
      setSavingContract(null);
    }
  };

  const saveRealizationProgress = async (contract: CashFlowContractDTO) => {
    if (savingRealizationContract) return;
    const row = realizationProgress[contract.contractId] ?? {};
    const plans = columns
      .filter((column) => (row[column.key] ?? "").trim() !== "")
      .map((column) => ({
        periodYear: column.year,
        periodMonth: column.month,
        cumulativeProgress: (row[column.key] ?? "").trim(),
      }));

    if (plans.length === 0) {
      notify("danger", "Isi minimal satu bulan realisasi sebelum menyimpan.");
      return;
    }

    setSavingRealizationContract(contract.contractId);

    try {
      await apiRequest(`/api/projects/${project.id}/cashflow`, {
        method: "POST",
        body: JSON.stringify({
          action: "save-realization-progress",
          payload: {
            contractId: contract.contractId,
            plans,
            replaceMissing: true,
          },
        }),
      });

      notify(
        "success",
        `Realisasi progres "${contract.contractName}" tersimpan.`,
      );
      router.refresh();
    } catch (error) {
      notify("danger", errorMessage(error));
    } finally {
      setSavingRealizationContract(null);
    }
  };

  const togglePaid = async (scheduleId: string, isPaid: boolean) => {
    if (pendingSchedule) return;
    setPendingSchedule(scheduleId);

    try {
      await apiRequest(`/api/projects/${project.id}/cashflow`, {
        method: "POST",
        body: JSON.stringify({
          action: "set-paid",
          scheduleId,
          payload: { isPaid },
        }),
      });

      notify(
        "success",
        isPaid ? "Pembayaran ditandai lunas." : "Status lunas dibatalkan.",
      );
      router.refresh();
    } catch (error) {
      notify("danger", errorMessage(error));
    } finally {
      setPendingSchedule(null);
    }
  };

  const cellClass =
    "border-b border-slate-200 px-2.5 py-2 text-right text-sm tabular-nums whitespace-nowrap";
  const headCellClass =
    "matrix-head sticky top-0 z-20 min-w-[112px] border-b border-r border-slate-200 bg-slate-100 px-2.5 py-2 text-right text-xs font-bold text-slate-700";

  return (
    <div className="space-y-4">
      <ProjectCashFlowChartCard
        data={chartData}
        modeLabel="Live Workspace"
        hasDeficitAlert={cashFlow.hasDeficitAlert}
        description="Rencana vs realisasi Cash In/Cash Out dari sumber yang sama dengan tabel di bawah."
      />

      <ProjectProgressChartCard
        data={progressChartData}
        modeLabel="Live Workspace"
      />

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
          <Badge
            tone={cashFlow.reconciliation.isBalanced ? "success" : "danger"}
            dot
          >
            {cashFlow.reconciliation.isBalanced
              ? "Rekonsiliasi CQ = 0"
              : `CQ ≠ 0 · ${cashFlow.reconciliation.unbalancedCount} item`}
          </Badge>
          <Badge
            tone={cashFlow.progress.isComplete ? "success" : "warning"}
            dot
          >
            {cashFlow.progress.isComplete
              ? "Progres 100% lengkap"
              : "Progres belum lengkap"}
          </Badge>
          {cashFlow.firstDeficitPeriod ? (
            <Badge tone="danger">
              <TriangleAlert aria-hidden className="size-3.5" />
              Defisit pertama:{" "}
              {periodLabel(
                cashFlow.firstDeficitPeriod.periodYear,
                cashFlow.firstDeficitPeriod.periodMonth,
                "long",
              )}
            </Badge>
          ) : (
            <Badge tone="success" dot>
              Tidak ada defisit
            </Badge>
          )}
          {canManageFinance ? (
            <Badge tone="violet">
              Kolom rencana, realisasi & lunas dapat diedit
            </Badge>
          ) : null}
        </div>
        <dl className="grid gap-3 px-3 py-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              Cash In Rencana
            </dt>
            <dd className="num mt-0.5 text-lg font-semibold text-emerald-900">
              {formatCurrency(cashFlow.totals.totalCashIn)}
            </dd>
          </div>
          <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-teal-800">
              Cash In Realisasi
            </dt>
            <dd className="num mt-0.5 text-lg font-semibold text-teal-900">
              {formatCurrency(cashFlow.totals.totalCashInRealized)}
            </dd>
          </div>
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-rose-800">
              Cash Out Rencana
            </dt>
            <dd className="num mt-0.5 text-lg font-semibold text-rose-900">
              {formatCurrency(cashFlow.totals.totalCashOutPlanned)}
            </dd>
          </div>
          <div className="rounded-lg border border-rose-300 bg-rose-100 px-3 py-2">
            <dt className="text-xs font-semibold uppercase tracking-wide text-rose-900">
              Cash Out Realisasi
            </dt>
            <dd className="num mt-0.5 text-lg font-semibold text-rose-950">
              {formatCurrency(cashFlow.totals.totalCashOutRealized)}
            </dd>
          </div>
        </dl>
      </div>

      {cashFlow.hasDeficitAlert && cashFlow.firstDeficitPeriod ? (
        <Alert tone="danger" title="Peringatan defisit kas">
          Saldo kas kumulatif mulai negatif pada{" "}
          <strong>
            {periodLabel(
              cashFlow.firstDeficitPeriod.periodYear,
              cashFlow.firstDeficitPeriod.periodMonth,
              "long",
            )}
          </strong>
          . Periksa jadwal Cash Out dan percepat penerimaan termin atau DP pada
          bulan-bulan sebelumnya.
        </Alert>
      ) : null}

      {cashFlow.warnings.length > 0 ? (
        <Alert tone="warning" title="Peringatan arus kas">
          <ul className="list-inside list-disc space-y-0.5">
            {cashFlow.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title="Matriks Cash Flow Bulanan"
          description="Cash In dari termin kontrak, Cash Out dari jadwal pembayaran PO. Baris dan kolom defisit ditandai merah."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">Mode: Rencana (Proyeksi)</Badge>
              <Badge tone="neutral">{columns.length} bulan</Badge>
            </div>
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2.5 rounded-full bg-emerald-500"
              />{" "}
              Cash In
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full bg-rose-500" />{" "}
              Cash Out
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2.5 rounded-full bg-indigo-600"
              />{" "}
              Saldo kumulatif
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">
              <TriangleAlert aria-hidden className="size-3" /> Defisit
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
            <ArrowLeftRight aria-hidden className="size-3.5" />
            Geser tabel ke kiri/kanan untuk melihat seluruh bulan
          </span>
        </div>
        <CardBody className="p-0">
          <div className="matrix-scroll max-h-[660px]">
            <table className="w-full min-w-[1180px] border-collapse text-sm">
              <caption className="sr-only">
                Matriks cash flow bulanan per kontrak dan per item PO
              </caption>
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="matrix-head sticky left-0 top-0 z-30 min-w-[300px] border-b border-r border-slate-300 bg-slate-100 px-3 py-2 text-left text-xs font-bold uppercase tracking-wide text-slate-700"
                  >
                    Komponen / Periode
                  </th>
                  {columns.map((column) => {
                    const meta = monthMeta.get(column.key);
                    const deficit = meta?.isCumulativeDeficit ?? false;

                    return (
                      <th
                        key={column.key}
                        scope="col"
                        className={`${headCellClass} ${
                          deficit ? "bg-rose-100 text-rose-900" : ""
                        }`}
                      >
                        <span className="block">{column.label}</span>
                        {deficit ? (
                          <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-bold uppercase">
                            <TriangleAlert aria-hidden className="size-3" />
                            Defisit
                          </span>
                        ) : (
                          <span className="block text-[10px] font-medium text-slate-500">
                            {column.year}
                          </span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="sticky-col border-b border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-emerald-900">
                    Cash In — Penerimaan Termin Kontrak
                  </td>
                  <td
                    colSpan={columns.length}
                    className="border-b border-emerald-200 bg-emerald-50/80"
                  />
                </tr>

                {cashFlow.contracts.map((contract) => {
                  const source = cashInByContract.get(contract.contractId);

                  return (
                    <tr
                      key={contract.contractId}
                      className="bg-white hover:bg-emerald-50/50"
                    >
                      <td className="sticky-col border-b border-slate-200 bg-white px-3 py-2.5">
                        <span className="block text-sm font-semibold text-slate-900">
                          {contract.contractName}
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-600">
                          {contract.contractType} • DP{" "}
                          {Number(contract.dpPercentage)}% • Retensi{" "}
                          {Number(contract.retentionPercentage)}%
                        </span>
                      </td>
                      {columns.map((column) => {
                        const month = source?.get(column.key);
                        const value = month?.totalCashIn ?? "0";
                        const hasValue = Number(value) > 0;

                        return (
                          <td
                            key={column.key}
                            className={`${cellClass} ${
                              hasValue
                                ? "font-medium text-emerald-700"
                                : "text-slate-300"
                            }`}
                          >
                            {hasValue ? formatCurrency(value) : "—"}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}

                <tr className="bg-emerald-100/80 font-semibold text-emerald-900">
                  <td className="sticky-col border-b border-emerald-200 bg-emerald-100 px-3 py-2">
                    Total Cash In
                  </td>
                  {monthRows.map((month) => (
                    <td
                      key={periodKey(month.periodYear, month.periodMonth)}
                      className={cellClass}
                    >
                      {formatCurrency(month.totalCashIn)}
                    </td>
                  ))}
                </tr>

                <tr>
                  <td className="sticky-col border-y border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-rose-900">
                    Cash Out — Jadwal Pembayaran PO per Divisi
                  </td>
                  <td
                    colSpan={columns.length}
                    className="border-y border-rose-200 bg-rose-50/80"
                  />
                </tr>

                {divisionGroups.map((group) => {
                  const style =
                    DIVISION_STYLES[group.code] ?? DIVISION_FALLBACK;
                  const totalPo = group.items.reduce(
                    (sum, item) => sum.plus(new Decimal(item.poValue)),
                    new Decimal(0),
                  );

                  return (
                    <FragmentRow key={group.code}>
                      <tr>
                        <td
                          className={`sticky-col border-y border-slate-300 border-l-4 bg-slate-100 px-3 py-1.5 ${style.bar}`}
                        >
                          <span className="flex flex-wrap items-center gap-2">
                            <span
                              className={`grid size-6 place-items-center rounded-md text-xs font-bold ring-1 ${style.tile}`}
                            >
                              {group.code}
                            </span>
                            <span className="text-sm font-bold text-slate-900">
                              Divisi {group.code} — {group.name}
                            </span>
                            <span className="text-xs font-medium text-slate-600">
                              ({group.items.length} PO)
                            </span>
                          </span>
                        </td>
                        <td
                          colSpan={columns.length}
                          className="border-y border-slate-300 bg-slate-100"
                        >
                          <span className="flex items-center justify-end px-3 text-xs font-semibold text-slate-600">
                            Total komitmen divisi:{" "}
                            {formatCurrency(totalPo.toFixed(2))}
                          </span>
                        </td>
                      </tr>

                      {group.items.map((item) => {
                        const source = cashOutByItem.get(
                          item.purchaseOrderItemId,
                        );
                        const split =
                          (splitCountByBudget.get(item.budgetItemId) ?? 0) > 1;

                        return (
                          <tr
                            key={item.purchaseOrderItemId}
                            className="bg-white hover:bg-rose-50/40"
                          >
                            <td className="sticky-col border-b border-slate-200 bg-white px-3 py-2.5">
                              <span className="block text-sm font-semibold text-slate-900">
                                {item.itemCode} ·{" "}
                                {item.poNumber ?? "PO tanpa nomor"}
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-1">
                                <PoStatusBadge
                                  isForecast={item.isForecast}
                                  split={split}
                                />
                                <span className="text-xs font-medium text-slate-600">
                                  {formatCurrency(item.poValue)}
                                </span>
                              </span>
                            </td>
                            {columns.map((column) => {
                              const value = source?.get(column.key);

                              return (
                                <td
                                  key={column.key}
                                  className={`${cellClass} ${
                                    value && value.gt(0)
                                      ? "font-medium text-rose-700"
                                      : "text-slate-300"
                                  }`}
                                >
                                  {value && value.gt(0)
                                    ? formatCurrency(value.toFixed(2))
                                    : "—"}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </FragmentRow>
                  );
                })}

                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={columns.length + 1}
                      className="px-3 py-5 text-center text-sm text-slate-500"
                    >
                      Belum ada jadwal pembayaran PO. Tambahkan item PO pada tab
                      Schedule MOS &amp; Pengadaan.
                    </td>
                  </tr>
                ) : null}

                <tr className="bg-rose-100/80 font-semibold text-rose-900">
                  <td className="sticky-col border-b border-rose-200 bg-rose-100 px-3 py-2">
                    Total Cash Out
                  </td>
                  {monthRows.map((month) => (
                    <td
                      key={periodKey(month.periodYear, month.periodMonth)}
                      className={cellClass}
                    >
                      {formatCurrency(month.totalCashOut)}
                    </td>
                  ))}
                </tr>

                <tr className="bg-slate-100 font-semibold text-slate-900">
                  <td className="sticky-col border-b border-slate-300 bg-slate-100 px-3 py-2">
                    Nett Cash Flow
                  </td>
                  {monthRows.map((month) => (
                    <td
                      key={periodKey(month.periodYear, month.periodMonth)}
                      className={`${cellClass} ${
                        month.hasNegativeNett
                          ? "bg-rose-50 font-bold text-rose-700"
                          : "text-slate-900"
                      }`}
                    >
                      {formatCurrency(month.nettCashFlow)}
                    </td>
                  ))}
                </tr>

                <tr className="font-semibold text-indigo-950">
                  <td className="sticky-col border-b border-indigo-200 bg-indigo-100 px-3 py-2.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      Cumulative Cash Balance
                      {cashFlow.hasDeficitAlert ? (
                        <span className="inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                          <TriangleAlert aria-hidden className="size-3" />
                          Defisit
                        </span>
                      ) : null}
                    </span>
                  </td>
                  {monthRows.map((month) => (
                    <td
                      key={periodKey(month.periodYear, month.periodMonth)}
                      className={`${cellClass} ${
                        month.isCumulativeDeficit
                          ? "deficit-cell"
                          : "bg-indigo-50 text-indigo-950"
                      }`}
                    >
                      {month.isCumulativeDeficit ? (
                        <span className="inline-flex items-center gap-1">
                          <TriangleAlert aria-hidden className="size-3.5" />
                          {formatCurrency(month.cumulativeCashBalance)}
                        </span>
                      ) : (
                        formatCurrency(month.cumulativeCashBalance)
                      )}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <RealizationMatrix cashFlow={cashFlow} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="Rencana Progres Kumulatif"
            description={
              canManageFinance
                ? "Isi persentase kumulatif (0–100) per bulan, lalu tekan Simpan Progres. Nilai kosong menghapus rencana bulan tersebut."
                : "Hanya ADMIN/KEUANGAN yang dapat mengubah rencana progres."
            }
          />
          <CardBody className="space-y-4">
            {cashFlow.contracts.length === 0 ? (
              <EmptyState
                title="Belum ada kontrak"
                description="Tambahkan kontrak untuk mengisi progres."
              />
            ) : (
              cashFlow.contracts.map((contract) => (
                <div
                  key={contract.contractId}
                  className="overflow-hidden rounded-lg border border-slate-200"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {contract.contractName}
                      </p>
                      <p className="text-xs text-slate-600">
                        {contract.monthCount} bulan tercatat • progres akhir{" "}
                        {contract.months.length > 0
                          ? `${percentNumber(
                              [...contract.months]
                                .reverse()
                                .find(
                                  (month) => month.cumulativeProgress !== null,
                                )?.cumulativeProgress ?? "0",
                            )}%`
                          : "—"}
                      </p>
                    </div>
                    {canManageFinance ? (
                      <Button
                        size="sm"
                        loading={savingContract === contract.contractId}
                        onClick={() => saveProgress(contract)}
                        leadingIcon={<Save aria-hidden className="size-4" />}
                      >
                        Simpan Progres
                      </Button>
                    ) : null}
                  </div>
                  <div className="overflow-x-auto p-2">
                    <table className="border-collapse text-sm">
                      <thead>
                        <tr>
                          <th className="sticky left-0 z-10 bg-white px-2 py-1.5 text-left text-xs font-semibold text-slate-600">
                            Bulan
                          </th>
                          {columns.map((column) => (
                            <th
                              key={column.key}
                              className="min-w-[86px] px-1 py-1.5 text-center text-xs font-semibold text-slate-600"
                            >
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="sticky left-0 z-10 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                            Kumulatif %
                          </td>
                          {columns.map((column) => (
                            <td key={column.key} className="px-0.5 py-1">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                aria-label={`Progres kumulatif ${contract.contractName} ${column.label}`}
                                value={
                                  progress[contract.contractId]?.[column.key] ??
                                  ""
                                }
                                onChange={(event) =>
                                  setProgressValue(
                                    contract.contractId,
                                    column.key,
                                    event.target.value,
                                  )
                                }
                                disabled={!canManageFinance}
                                className="h-9 w-[80px] rounded-md border border-slate-300 bg-white px-2 text-right text-sm tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100 disabled:text-slate-600"
                                placeholder="—"
                              />
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Realisasi Progres Kumulatif"
            description={
              canManageFinance
                ? "Isi persentase kumulatif realisasi (0–100) per bulan, lalu tekan Simpan Realisasi. Nilai kosong menghapus realisasi bulan tersebut."
                : "Hanya ADMIN/KEUANGAN yang dapat mengubah realisasi progres."
            }
          />
          <CardBody className="space-y-4">
            {cashFlow.contracts.length === 0 ? (
              <EmptyState
                title="Belum ada kontrak"
                description="Tambahkan kontrak untuk mengisi progres."
              />
            ) : (
              cashFlow.contracts.map((contract) => (
                <div
                  key={contract.contractId}
                  className="overflow-hidden rounded-lg border border-slate-200"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {contract.contractName}
                      </p>
                      <p className="text-xs text-slate-600">
                        {contract.monthCount} bulan tercatat • progres akhir{" "}
                        {lastFilledPercent(
                          realizationProgress[contract.contractId],
                          columns,
                        )}
                      </p>
                    </div>
                    {canManageFinance ? (
                      <Button
                        size="sm"
                        loading={
                          savingRealizationContract === contract.contractId
                        }
                        onClick={() => saveRealizationProgress(contract)}
                        leadingIcon={<Save aria-hidden className="size-4" />}
                      >
                        Simpan Realisasi
                      </Button>
                    ) : null}
                  </div>
                  <div className="overflow-x-auto p-2">
                    <table className="border-collapse text-sm">
                      <thead>
                        <tr>
                          <th className="sticky left-0 z-10 bg-white px-2 py-1.5 text-left text-xs font-semibold text-slate-600">
                            Bulan
                          </th>
                          {columns.map((column) => (
                            <th
                              key={column.key}
                              className="min-w-[86px] px-1 py-1.5 text-center text-xs font-semibold text-slate-600"
                            >
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="sticky left-0 z-10 bg-white px-2 py-1 text-xs font-medium text-slate-700">
                            Kumulatif %
                          </td>
                          {columns.map((column) => (
                            <td key={column.key} className="px-0.5 py-1">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                aria-label={`Progres realisasi ${contract.contractName} ${column.label}`}
                                value={
                                  realizationProgress[contract.contractId]?.[
                                    column.key
                                  ] ?? ""
                                }
                                onChange={(event) =>
                                  setRealizationValue(
                                    contract.contractId,
                                    column.key,
                                    event.target.value,
                                  )
                                }
                                disabled={!canManageFinance}
                                className="h-9 w-[80px] rounded-md border border-slate-300 bg-white px-2 text-right text-sm tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100 disabled:text-slate-600"
                                placeholder="—"
                              />
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}
          </CardBody>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader
            title="Rincian Cash In per Kontrak"
            description="Uang rencana hanya bruto progres rencana. Kolom di kanannya (Uang Realisasi, Pot. DP, Retensi, Netto, Cash In) dihitung dari realisasi; DP awal tetap pada seri rencana."
          />
          <CardBody className="space-y-4">
            {cashFlow.contracts.length === 0 ? (
              <EmptyState
                title="Belum ada kontrak"
                description="Tambahkan kontrak pada tab Master."
              />
            ) : (
              cashFlow.contracts.map((contract) => (
                <div
                  key={contract.contractId}
                  className="overflow-hidden rounded-lg border border-slate-200"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-emerald-50 px-3 py-2.5">
                    <div>
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900">
                        {contract.contractName}
                        <Badge
                          tone={
                            contract.contractType === "UTAMA"
                              ? "indigo"
                              : "info"
                          }
                        >
                          {contract.contractType}
                        </Badge>
                      </p>
                      <p className="mt-0.5 text-xs text-slate-700">
                        Nilai {formatCurrency(contract.contractValue)} • DP awal{" "}
                        {formatCurrency(contract.dpInitialTotal)}
                        {contract.dpPaymentPeriod
                          ? ` (${periodLabel(contract.dpPaymentPeriod.periodYear, contract.dpPaymentPeriod.periodMonth, "long")})`
                          : " (belum dijadwalkan)"}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Total Cash In
                      </p>
                      <p className="num text-lg font-semibold text-emerald-800">
                        {formatCurrency(contract.totalCashIn)}
                      </p>
                      <p className="text-xs font-medium text-slate-600">
                        Realisasi {formatCurrency(contract.totalRealizedCashIn)}
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
                          <th className="px-3 py-2 font-semibold">Periode</th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Rencana %
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Realisasi %
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Deviasi
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Uang Rencana
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Uang Realisasi
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Pot. DP
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Retensi
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Netto
                          </th>
                          <th className="px-3 py-2 text-right font-semibold">
                            Cash In
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {contract.months.map((month) => {
                          const comparison = comparisonByContract
                            .get(contract.contractId)
                            ?.get(periodKey(month.periodYear, month.periodMonth));
                          const deviation = comparison?.deviasi ?? null;

                          return (
                            <tr
                              key={periodKey(month.periodYear, month.periodMonth)}
                              className="border-b border-slate-100 last:border-0 odd:bg-white even:bg-slate-50/60"
                            >
                              <td className="px-3 py-2 text-slate-800">
                                {periodLabel(
                                  month.periodYear,
                                  month.periodMonth,
                                  "long",
                                )}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                                {month.cumulativeProgress === null
                                  ? "—"
                                  : `${percentNumber(month.cumulativeProgress)}%`}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                                {month.realizationProgress === null
                                  ? "—"
                                  : `${percentNumber(month.realizationProgress)}%`}
                              </td>
                              <td
                                className={`px-2 py-2 text-right tabular-nums ${
                                  deviation === null
                                    ? "text-slate-500"
                                    : deviation.startsWith("+")
                                      ? "text-emerald-700"
                                      : deviation.startsWith("-")
                                        ? "text-rose-700"
                                        : "text-slate-700"
                                }`}
                              >
                                {deviation === null ? "—" : `${deviation}%`}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                                {formatCurrency(month.grossProgressAmount)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                                {formatCurrency(
                                  month.realizedGrossProgressAmount,
                                )}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-600">
                                {formatCurrency(month.realizedDpRecoveryAmount)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-600">
                                {formatCurrency(month.realizedRetentionAmount)}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-800">
                                {formatCurrency(month.realizedNetProgressAmount)}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-800">
                                {formatCurrency(month.realizedCashIn)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 text-xs font-semibold text-slate-800">
                          <td className="px-3 py-2" colSpan={4}>
                            Total
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {formatCurrency(contract.totalGrossProgress)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {formatCurrency(contract.totalRealizedGrossProgress)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {formatCurrency(contract.totalRealizedDpRecovery)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {formatCurrency(contract.totalRealizedRetention)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {formatCurrency(contract.totalRealizedNetProgress)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatCurrency(contract.totalRealizedCashIn)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              ))
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Rincian Cash Out per Item PO"
          description={
            canManageFinance
              ? "Tandai jadwal yang sudah dibayar. Perubahan langsung memengaruhi saldo kas."
              : "Verifikasi status pembayaran hanya dapat dilakukan ADMIN/KEUANGAN."
          }
          action={
            <Badge
              tone={cashFlow.reconciliation.isBalanced ? "success" : "danger"}
              dot
            >
              {cashFlow.reconciliation.isBalanced ? "CQ = 0" : "CQ ≠ 0"}
            </Badge>
          }
        />
        <CardBody className="space-y-4">
          {items.length === 0 ? (
            <EmptyState
              title="Belum ada jadwal pembayaran"
              description="Buat item PO dengan target MOS agar jadwal DP dan pelunasan terbentuk."
            />
          ) : (
            items.map((item) => {
              const split =
                (splitCountByBudget.get(item.budgetItemId) ?? 0) > 1;

              return (
                <div
                  key={item.purchaseOrderItemId}
                  className="overflow-hidden rounded-lg border border-slate-200"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <span className="font-mono text-xs font-medium text-slate-600">
                          {item.itemCode}
                        </span>
                        {item.poNumber ?? "PO tanpa nomor"}
                        <PoStatusBadge
                          isForecast={item.isForecast}
                          split={split}
                        />
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-700">
                        Divisi {item.divisionCode} • {item.description} • PO{" "}
                        {formatCurrency(item.poValue)} • {item.periods.length} termin
                        rencana bayar
                      </p>
                    </div>
                    <p className="rounded-md bg-white px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200">
                      Target MOS{" "}
                      <strong>{formatDate(item.mosTargetDate)}</strong>
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
                          <th className="px-3 py-2 font-semibold">Termin</th>
                          <th className="px-2 py-2 font-semibold">Periode</th>
                          <th className="px-2 py-2 font-semibold">
                            Jatuh Tempo
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Nominal
                          </th>
                          <th className="px-3 py-2 text-right font-semibold">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.periods.map((period) => {
                          const termCandidate: TermActionCandidate | null = period.termId
                            ? {
                                termId: period.termId,
                                label: period.label ?? "Termin",
                                status:
                                  period.termStatus ??
                                  (period.isPaid ? "LUNAS" : "BELUM_BAYAR"),
                                amount: period.amount,
                                paymentMethod: period.paymentMethod ?? null,
                                poNumber: item.poNumber,
                                projectCode: project.code,
                                projectName: project.name,
                                giroNumber: period.giroNumber ?? null,
                                giroDueDate: period.giroDueDate ?? null,
                                effectiveDate: period.dueDate,
                                source: "TERM",
                              }
                            : null;
                          const termTarget = termCandidate
                            ? toTermActionTarget(termCandidate)
                            : null;
                          const termActions = termTarget
                            ? availableTermActions(termTarget)
                            : [];

                          return (
                          <tr
                            key={period.scheduleId}
                            className="border-b border-slate-100 last:border-0 odd:bg-white even:bg-slate-50/60"
                          >
                            <td className="px-3 py-2">
                              <Badge
                                tone={
                                  period.termId
                                    ? period.isPaid
                                      ? "success"
                                      : "violet"
                                    : period.paymentType === "DP"
                                      ? "info"
                                      : "violet"
                                }
                              >
                                {period.label ?? period.paymentType}
                              </Badge>
                              {period.termId ? (
                                <span className="mt-1 block text-xs text-slate-600">
                                  {period.paymentMethod
                                    ? (PO_PAYMENT_METHOD_LABELS[
                                        period.paymentMethod
                                      ] ?? period.paymentMethod)
                                    : "Termin"}
                                  {period.termStatus
                                    ? ` • ${PO_PAYMENT_TERM_STATUS_LABELS[period.termStatus] ?? period.termStatus}`
                                    : ""}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-2 py-2 text-slate-800">
                              {periodLabel(
                                period.periodYear,
                                period.periodMonth,
                                "long",
                              )}
                              {!period.isPaid && period.isClosedPeriod ? (
                                <span className="block text-xs text-amber-700">
                                  Periode ditutup — pelunasan dicatat ke periode
                                  aktif
                                </span>
                              ) : null}
                            </td>
                            <td className="px-2 py-2 text-slate-800">
                              {formatDate(period.dueDate)}
                            </td>
                            <td className="px-2 py-2 text-right font-semibold tabular-nums text-slate-900">
                              {formatCurrency(period.amount)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {period.termId ? (
                                <div className="flex flex-col items-end gap-1">
                                  <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    <Badge
                                      tone={
                                        period.isPaid
                                          ? "success"
                                          : period.termStatus === "GIRO_BEREDAR"
                                            ? "info"
                                            : "warning"
                                      }
                                      dot
                                    >
                                      {period.isPaid
                                        ? "Lunas"
                                        : (PO_PAYMENT_TERM_STATUS_LABELS[
                                            period.termStatus ?? "BELUM_BAYAR"
                                          ] ?? "Belum Bayar")}
                                    </Badge>
                                    {period.isLocked ? (
                                      <Badge
                                        tone="neutral"
                                        title="Periode sudah ditutup (Snapshot)."
                                      >
                                        <Lock
                                          aria-hidden
                                          className="size-3.5"
                                        />
                                        Terkunci
                                      </Badge>
                                    ) : null}
                                  </span>
                                  {period.isLocked ? null : canManageFinance &&
                                    termTarget &&
                                    termActions.length > 0 ? (
                                    <div className="flex flex-wrap items-center justify-end gap-1">
                                      {termActions.map((action) => (
                                        <Button
                                          key={action}
                                          type="button"
                                          size="sm"
                                          variant={
                                            action === "batalkan"
                                              ? "ghost"
                                              : action === "bayar"
                                                ? "primary"
                                                : "outline"
                                          }
                                          className={
                                            action === "batalkan"
                                              ? "text-rose-700 hover:bg-rose-50"
                                              : undefined
                                          }
                                          onClick={() =>
                                            termTarget &&
                                            setTermAction({
                                              open: true,
                                              term: termTarget,
                                              action,
                                            })
                                          }
                                        >
                                          {TERM_ACTION_LABELS[action]}
                                        </Button>
                                      ))}
                                    </div>
                                  ) : canManageFinance ? (
                                    <span className="text-xs text-slate-500">
                                      Tidak ada aksi tersedia
                                    </span>
                                  ) : (
                                    <span className="text-xs text-slate-500">
                                      Hanya lihat
                                    </span>
                                  )}
                                </div>
                              ) : period.isLocked ? (
                                <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  <Badge
                                    tone="neutral"
                                    title="Periode bulan ini sudah ditutup (Snapshot). Status lunas dan nominal transaksi terkunci."
                                  >
                                    <Lock aria-hidden className="size-3.5" />
                                    Terkunci (Snapshot)
                                  </Badge>
                                </span>
                              ) : canManageFinance ? (
                                <Button
                                  size="sm"
                                  variant={
                                    period.isPaid ? "success" : "outline"
                                  }
                                  loading={
                                    pendingSchedule === period.scheduleId
                                  }
                                  aria-pressed={period.isPaid}
                                  title={
                                    !period.isPaid && period.isClosedPeriod
                                      ? "Periode jadwal sudah ditutup; pembayaran akan dicatat pada periode aktif berjalan."
                                      : undefined
                                  }
                                  onClick={() =>
                                    togglePaid(
                                      period.scheduleId,
                                      !period.isPaid,
                                    )
                                  }
                                  leadingIcon={
                                    <Check aria-hidden className="size-4" />
                                  }
                                >
                                  {period.isPaid ? "Lunas" : "Tandai Lunas"}
                                </Button>
                              ) : (
                                <Badge
                                  tone={period.isPaid ? "success" : "warning"}
                                  dot
                                >
                                  {period.isPaid ? "Lunas" : "Belum dibayar"}
                                </Badge>
                              )}
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </CardBody>
      </Card>

      {termAction.open ? (
        <FinancePoActionDialog
          open
          term={termAction.term}
          initialAction={termAction.action}
          onClose={() => setTermAction({ open: false, term: null })}
          onSuccess={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}

/** Fragmen tipis agar baris divisi dan PO-nya tetap berurutan tanpa wrapper DOM. */
function FragmentRow({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
