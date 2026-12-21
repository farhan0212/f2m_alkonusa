import Decimal from 'decimal.js';

import {
  HUNDRED,
  roundMoney,
  roundPercent,
  ZERO,
  type NumericInput,
} from './decimal';

function assertNonNegativeMoney(value: Decimal, field: string): void {
  if (value.isNegative()) {
    throw new RangeError(`Nilai ${field} tidak boleh negatif.`);
  }
}

export interface PoAllocation {
  poValue: NumericInput;
  isForecast?: boolean;
}

export interface BudgetVsPoAggregate {
  pbBudgetValue: Decimal;
  totalPoValue: Decimal;
  actualPoValue: Decimal;
  forecastPoValue: Decimal;
  /** variance = pbBudgetValue − SUM(poValue). Negatif berarti over budget. */
  variance: Decimal;
  /** Persentase deviasi terhadap PB (4 desimal), `null` bila PB = 0. */
  variancePercentage: Decimal | null;
  isOverBudget: boolean;
  isFullyAllocated: boolean;
  poCount: number;
  actualPoCount: number;
  forecastPoCount: number;
}

export interface BudgetVsPoInput {
  pbBudgetValue: NumericInput;
  purchaseOrders: readonly PoAllocation[];
}

/**
 * Agregasi Multi-PO / Split PO terhadap SATU nilai anggaran PB.
 * `pbBudgetValue` hanya diterima satu kali sebagai parameter, sehingga
 * tidak mungkin terjadi double counting pada level item anggaran.
 */
export function aggregateBudgetVsPo(input: BudgetVsPoInput): BudgetVsPoAggregate {
  const pbBudgetValue = roundMoney(input.pbBudgetValue, 'pbBudgetValue');
  assertNonNegativeMoney(pbBudgetValue, 'pbBudgetValue');

  let totalPoValue = ZERO;
  let actualPoValue = ZERO;
  let forecastPoValue = ZERO;
  let actualPoCount = 0;
  let forecastPoCount = 0;

  for (const order of input.purchaseOrders) {
    const poValue = roundMoney(order.poValue, 'poValue');
    assertNonNegativeMoney(poValue, 'poValue');

    totalPoValue = totalPoValue.plus(poValue);

    if (order.isForecast === false) {
      actualPoValue = actualPoValue.plus(poValue);
      actualPoCount += 1;
    } else {
      forecastPoValue = forecastPoValue.plus(poValue);
      forecastPoCount += 1;
    }
  }

  totalPoValue = roundMoney(totalPoValue);
  actualPoValue = roundMoney(actualPoValue);
  forecastPoValue = roundMoney(forecastPoValue);

  const variance = roundMoney(pbBudgetValue.minus(totalPoValue));
  const variancePercentage = pbBudgetValue.isZero()
    ? null
    : roundPercent(variance.div(pbBudgetValue).mul(HUNDRED));

  return {
    pbBudgetValue,
    totalPoValue,
    actualPoValue,
    forecastPoValue,
    variance,
    variancePercentage,
    isOverBudget: variance.isNegative(),
    isFullyAllocated: variance.isZero(),
    poCount: input.purchaseOrders.length,
    actualPoCount,
    forecastPoCount,
  };
}

/** Baris PO dalam laporan Split PO (satu baris = satu PO). */
export interface SplitPoRow {
  budgetItemId: string;
  pbBudgetValue?: NumericInput | null;
  poValue: NumericInput;
  isForecast?: boolean;
}

export interface SplitPoGroup {
  budgetItemId: string;
  pbBudgetValue: Decimal;
  totalPoValue: Decimal;
  actualPoValue: Decimal;
  forecastPoValue: Decimal;
  variance: Decimal;
  variancePercentage: Decimal | null;
  isOverBudget: boolean;
  isFullyAllocated: boolean;
  isPbMissing: boolean;
  poCount: number;
  actualPoCount: number;
  forecastPoCount: number;
}

export interface SplitPoAggregateResult {
  groups: SplitPoGroup[];
  totals: {
    budgetItemCount: number;
    poCount: number;
    totalPbBudgetValue: Decimal;
    totalPoValue: Decimal;
    totalActualPoValue: Decimal;
    totalForecastPoValue: Decimal;
    totalVariance: Decimal;
    overBudgetItemCount: number;
    missingPbItemCount: number;
  };
}

function resolveGroupPb(
  previous: Decimal | null,
  candidate: NumericInput | null | undefined,
  budgetItemId: string,
): Decimal | null {
  if (candidate === null || candidate === undefined) {
    return previous;
  }

  const parsed = roundMoney(candidate, `pbBudgetValue (${budgetItemId})`);
  assertNonNegativeMoney(parsed, `pbBudgetValue (${budgetItemId})`);

  if (previous !== null && !previous.equals(parsed)) {
    throw new RangeError(
      `Konflik nilai PB untuk item anggaran ${budgetItemId}: ${previous.toFixed(2)} vs ${parsed.toFixed(2)}.`,
    );
  }

  return parsed;
}

/**
 * Agregasi baris Split PO: satu `pbBudgetValue` dihitung SATU KALI per
 * `budgetItemId`, sementara seluruh nilai PO dijumlahkan terhadapnya.
 * Nilai PB berulang pada baris-baris PO tidak akan menggandakan total anggaran.
 */
export function aggregateSplitPoGroups(rows: readonly SplitPoRow[]): SplitPoAggregateResult {
  const grouped = new Map<string, SplitPoRow[]>();

  for (const row of rows) {
    if (!row.budgetItemId) {
      throw new TypeError('budgetItemId wajib diisi pada setiap baris Split PO.');
    }

    const existing = grouped.get(row.budgetItemId);
    if (existing) {
      existing.push(row);
    } else {
      grouped.set(row.budgetItemId, [row]);
    }
  }

  const groups: SplitPoGroup[] = [];

  for (const [budgetItemId, groupRows] of grouped) {
    let pbBudgetValue: Decimal | null = null;
    let totalPoValue = ZERO;
    let actualPoValue = ZERO;
    let forecastPoValue = ZERO;
    let actualPoCount = 0;
    let forecastPoCount = 0;

    for (const row of groupRows) {
      pbBudgetValue = resolveGroupPb(pbBudgetValue, row.pbBudgetValue, budgetItemId);

      const poValue = roundMoney(row.poValue, 'poValue');
      assertNonNegativeMoney(poValue, 'poValue');
      totalPoValue = totalPoValue.plus(poValue);

      if (row.isForecast === false) {
        actualPoValue = actualPoValue.plus(poValue);
        actualPoCount += 1;
      } else {
        forecastPoValue = forecastPoValue.plus(poValue);
        forecastPoCount += 1;
      }
    }

    const resolvedPb = pbBudgetValue ?? ZERO;
    totalPoValue = roundMoney(totalPoValue);
    actualPoValue = roundMoney(actualPoValue);
    forecastPoValue = roundMoney(forecastPoValue);

    const variance = roundMoney(resolvedPb.minus(totalPoValue));
    const variancePercentage = resolvedPb.isZero()
      ? null
      : roundPercent(variance.div(resolvedPb).mul(HUNDRED));

    groups.push({
      budgetItemId,
      pbBudgetValue: resolvedPb,
      totalPoValue,
      actualPoValue,
      forecastPoValue,
      variance,
      variancePercentage,
      isOverBudget: variance.isNegative(),
      isFullyAllocated: variance.isZero(),
      isPbMissing: pbBudgetValue === null,
      poCount: groupRows.length,
      actualPoCount,
      forecastPoCount,
    });
  }

  groups.sort((a, b) => a.budgetItemId.localeCompare(b.budgetItemId));

  const totals = groups.reduce(
    (accumulator, group) => ({
      budgetItemCount: accumulator.budgetItemCount + 1,
      poCount: accumulator.poCount + group.poCount,
      totalPbBudgetValue: accumulator.totalPbBudgetValue.plus(group.pbBudgetValue),
      totalPoValue: accumulator.totalPoValue.plus(group.totalPoValue),
      totalActualPoValue: accumulator.totalActualPoValue.plus(group.actualPoValue),
      totalForecastPoValue: accumulator.totalForecastPoValue.plus(group.forecastPoValue),
      totalVariance: accumulator.totalVariance.plus(group.variance),
      overBudgetItemCount: accumulator.overBudgetItemCount + (group.isOverBudget ? 1 : 0),
      missingPbItemCount: accumulator.missingPbItemCount + (group.isPbMissing ? 1 : 0),
    }),
    {
      budgetItemCount: 0,
      poCount: 0,
      totalPbBudgetValue: ZERO,
      totalPoValue: ZERO,
      totalActualPoValue: ZERO,
      totalForecastPoValue: ZERO,
      totalVariance: ZERO,
      overBudgetItemCount: 0,
      missingPbItemCount: 0,
    },
  );

  return {
    groups,
    totals: {
      ...totals,
      totalPbBudgetValue: roundMoney(totals.totalPbBudgetValue),
      totalPoValue: roundMoney(totals.totalPoValue),
      totalActualPoValue: roundMoney(totals.totalActualPoValue),
      totalForecastPoValue: roundMoney(totals.totalForecastPoValue),
      totalVariance: roundMoney(totals.totalVariance),
    },
  };
}

