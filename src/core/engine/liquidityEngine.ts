import type Decimal from 'decimal.js';

import { roundMoney, toDecimal, ZERO, type NumericInput } from './decimal';
import { comparePeriod, periodKey, type Period } from './period';

export interface PeriodAmount extends Period {
  amount: NumericInput;
}

export interface LiquidityInput {
  cashIn: readonly PeriodAmount[];
  cashOut: readonly PeriodAmount[];
  openingBalance?: NumericInput | null;
}

export interface LiquidityMonthRow extends Period {
  openingBalance: Decimal;
  totalCashIn: Decimal;
  totalCashOut: Decimal;
  nettCashFlow: Decimal;
  cumulativeCashBalance: Decimal;
  /** Bulan dengan Nett Cash Flow negatif. */
  hasNegativeNett: boolean;
  /** Saldo kas kumulatif pada bulan ini negatif. */
  isCumulativeDeficit: boolean;
}

export interface LiquidityResult {
  months: LiquidityMonthRow[];
  openingBalance: Decimal;
  totalCashIn: Decimal;
  totalCashOut: Decimal;
  totalNettCashFlow: Decimal;
  closingCashBalance: Decimal;
  /** Peringatan defisit: saldo kas kumulatif (atau saldo awal) negatif. */
  hasDeficitAlert: boolean;
  hasNegativeNettMonth: boolean;
  firstDeficitPeriod: Period | null;
  deficitPeriods: Period[];
  negativeNettPeriods: Period[];
}

function aggregatePeriodAmounts(rows: readonly PeriodAmount[]): Map<string, Decimal> {
  const map = new Map<string, Decimal>();

  for (const row of rows) {
    const key = periodKey(row);
    const amount = roundMoney(row.amount, `amount ${key}`);
    map.set(key, (map.get(key) ?? ZERO).plus(amount));
  }

  for (const [key, amount] of map) {
    map.set(key, roundMoney(amount));
  }

  return map;
}

/**
 * Agregasi matriks likuiditas bulanan:
 * - Nett Cash Flow        = Total Cash In − Total Cash Out
 * - Cumulative Cash Balance = Saldo awal + Σ Nett Cash Flow
 *
 * Bulan digabung berdasarkan `(periodYear, periodMonth)`; bulan tanpa transaksi
 * di antara rentang data tetap dimasukkan dengan nilai 0.
 */
export function calculateLiquidityMatrix(input: LiquidityInput): LiquidityResult {
  const openingBalance = roundMoney(input.openingBalance ?? 0, 'openingBalance');
  const cashInMap = aggregatePeriodAmounts(input.cashIn);
  const cashOutMap = aggregatePeriodAmounts(input.cashOut);

  const periods = new Map<string, Period>();

  for (const row of [...input.cashIn, ...input.cashOut]) {
    periods.set(periodKey(row), {
      periodYear: row.periodYear,
      periodMonth: row.periodMonth,
    });
  }

  const sortedPeriods = [...periods.values()].sort(comparePeriod);

  // Isi bulan kosong di antara periode pertama dan terakhir agar kurva-S utuh.
  const filledPeriods: Period[] = [];

  if (sortedPeriods.length > 0) {
    const first = sortedPeriods[0];
    const last = sortedPeriods[sortedPeriods.length - 1];
    const lastIndex = last.periodYear * 12 + last.periodMonth;

    for (let index = first.periodYear * 12 + first.periodMonth; index <= lastIndex; index += 1) {
      filledPeriods.push({
        periodYear: Math.floor((index - 1) / 12),
        periodMonth: ((index - 1) % 12) + 1,
      });
    }
  }

  let runningBalance = openingBalance;
  let totalCashIn = ZERO;
  let totalCashOut = ZERO;
  let totalNettCashFlow = ZERO;

  const deficitPeriods: Period[] = [];
  const negativeNettPeriods: Period[] = [];

  const months: LiquidityMonthRow[] = filledPeriods.map((period) => {
    const key = periodKey(period);
    const cashIn = cashInMap.get(key) ?? ZERO;
    const cashOut = cashOutMap.get(key) ?? ZERO;
    const nettCashFlow = roundMoney(cashIn.minus(cashOut));
    const monthOpening = roundMoney(runningBalance);

    runningBalance = roundMoney(runningBalance.plus(nettCashFlow));

    totalCashIn = totalCashIn.plus(cashIn);
    totalCashOut = totalCashOut.plus(cashOut);
    totalNettCashFlow = totalNettCashFlow.plus(nettCashFlow);

    const row: LiquidityMonthRow = {
      ...period,
      openingBalance: monthOpening,
      totalCashIn: cashIn,
      totalCashOut: cashOut,
      nettCashFlow,
      cumulativeCashBalance: roundMoney(runningBalance),
      hasNegativeNett: nettCashFlow.isNegative(),
      isCumulativeDeficit: runningBalance.isNegative(),
    };

    if (row.isCumulativeDeficit) {
      deficitPeriods.push({ periodYear: period.periodYear, periodMonth: period.periodMonth });
    }

    if (row.hasNegativeNett) {
      negativeNettPeriods.push({ periodYear: period.periodYear, periodMonth: period.periodMonth });
    }

    return row;
  });

  const closingCashBalance = roundMoney(runningBalance);
  const hasDeficitAlert = openingBalance.isNegative() || deficitPeriods.length > 0;

  return {
    months,
    openingBalance,
    totalCashIn: roundMoney(totalCashIn),
    totalCashOut: roundMoney(totalCashOut),
    totalNettCashFlow: roundMoney(totalNettCashFlow),
    closingCashBalance,
    hasDeficitAlert,
    hasNegativeNettMonth: negativeNettPeriods.length > 0,
    firstDeficitPeriod: deficitPeriods[0] ?? null,
    deficitPeriods,
    negativeNettPeriods,
  };
}

export interface CashOutReconciliationInput {
  purchaseOrderItemId?: string | null;
  poValue: NumericInput;
  schedules: ReadonlyArray<{ amount: NumericInput }>;
}

export interface CashOutReconciliationResult {
  purchaseOrderItemId: string | null;
  poValue: Decimal;
  distributedTotal: Decimal;
  /** CQ = SUM(cashOut) − poValue. Wajib 0. */
  variance: Decimal;
  isBalanced: boolean;
  scheduleCount: number;
}

/**
 * Validator rekonsiliasi zero-tolerance per item PO.
 * `variance = SUM(PoPaymentTerm.amount) − poValue`; harus tepat 0.
 */
export function reconcileCashOut(input: CashOutReconciliationInput): CashOutReconciliationResult {
  const poValue = roundMoney(input.poValue, 'poValue');

  if (poValue.isNegative()) {
    throw new RangeError('Nilai poValue tidak boleh negatif.');
  }

  const distributedTotal = roundMoney(
    input.schedules.reduce((total, schedule) => total.plus(toDecimal(schedule.amount)), ZERO),
    'distributedTotal',
  );
  const variance = roundMoney(distributedTotal.minus(poValue));

  return {
    purchaseOrderItemId: input.purchaseOrderItemId ?? null,
    poValue,
    distributedTotal,
    variance,
    isBalanced: variance.isZero(),
    scheduleCount: input.schedules.length,
  };
}

export interface CashOutReconciliationBatchResult {
  items: CashOutReconciliationResult[];
  totalPoValue: Decimal;
  totalDistributed: Decimal;
  totalVariance: Decimal;
  isBalanced: boolean;
  unbalancedCount: number;
  unbalancedItemIds: string[];
}

/** Rekonsiliasi seluruh item PO aktif dalam satu laporan. */
export function reconcileCashOutBatch(
  items: readonly CashOutReconciliationInput[],
): CashOutReconciliationBatchResult {
  const results = items.map((item) => reconcileCashOut(item));
  const unbalanced = results.filter((result) => !result.isBalanced);

  return {
    items: results,
    totalPoValue: roundMoney(results.reduce((total, result) => total.plus(result.poValue), ZERO)),
    totalDistributed: roundMoney(results.reduce((total, result) => total.plus(result.distributedTotal), ZERO)),
    totalVariance: roundMoney(results.reduce((total, result) => total.plus(result.variance), ZERO)),
    isBalanced: unbalanced.length === 0,
    unbalancedCount: unbalanced.length,
    unbalancedItemIds: unbalanced
      .map((result) => result.purchaseOrderItemId)
      .filter((id): id is string => id !== null),
  };
}
