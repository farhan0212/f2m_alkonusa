import Decimal from 'decimal.js';
import { differenceInCalendarDays } from 'date-fns';

import { ZERO, type NumericInput } from './decimal';
import { calculateProgressCashInAmount } from './cashInCalculator';
import {
  buildBillingMatrix,
  type BillingMatrixContractInput,
  type BillingMatrixMonthInput,
  type BillingMatrixPoint,
} from './billingMatrix';
import {
  comparePeriod,
  isValidPeriod,
  periodFromDate,
  type Period,
} from './period';
import { parseCalendarDate, type DateInput } from './calendarDate';

/**
 * KPI kualitas penagihan & matriks Cash In/Penagihan dari `ContractBilling`.
 *
 * - `unbilledAmount` = totalRealizedCashIn − totalSubmitted
 * - `billingRate`    = totalSubmitted / totalRealizedCashIn (0 bila pembagi 0)
 * - `collectionRate` = totalPaid / totalSubmitted (0 bila pembagi 0)
 * - `avgDsoDays`     = rata-rata (paidDate − submittedDate) invoice LUNAS
 * - overdue          = invoice DIAJUKAN yang melewati dueDate & belum dibayar
 *
 * Modul ini murni: tanpa React/Next/Prisma/I/O.
 */

export type BillingStatusValue = 'DRAFT' | 'DIAJUKAN' | 'LUNAS';

export interface BillingKpiEntryInput {
  id?: string | null;
  contractId?: string | null;
  status?: BillingStatusValue | string | null;
  submittedDate?: DateInput | null;
  dueDate?: DateInput | null;
  paidDate?: DateInput | null;
  amountNetto?: NumericInput | null;
  /** Persentase progres yang ditagih pada invoice ini (0–100). */
  billedProgressPct?: NumericInput | null;
}

export interface BillingKpiContractInput extends BillingMatrixContractInput {
  contractId?: string | null;
}

export interface BillingKpiInput {
  /** Kolom periode matriks (dari `cashFlow.months`). */
  months?: readonly BillingMatrixMonthInput[] | null;
  contracts?: readonly BillingKpiContractInput[] | null;
  billings?: readonly BillingKpiEntryInput[] | null;
  /** Tanggal acuan overdue; default hari ini. */
  today?: DateInput | null;
}

export interface BillingKpiContractSummary {
  contractId: string;
  realizedCashIn: Decimal;
  submitted: Decimal;
  paid: Decimal;
  unbilled: Decimal;
}

export interface BillingKpiResult {
  totalRealizedCashIn: Decimal;
  totalSubmitted: Decimal;
  totalPaid: Decimal;
  unbilledAmount: Decimal;
  billingRate: Decimal;
  collectionRate: Decimal;
  avgDsoDays: number;
  overdueCount: number;
  overdueAmount: Decimal;
  contracts: BillingKpiContractSummary[];
  matrix: BillingMatrixPoint[];
}

function safeMoney(value: NumericInput | null | undefined): Decimal {
  if (value === null || value === undefined || value === '') {
    return ZERO;
  }

  try {
    const parsed = new Decimal(value);
    return parsed.isFinite() ? parsed : ZERO;
  } catch {
    return ZERO;
  }
}

function safeDate(value: DateInput | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  try {
    return parseCalendarDate(value, 'tanggal penagihan');
  } catch {
    return null;
  }
}

function resolveStatus(entry: BillingKpiEntryInput): BillingStatusValue {
  if (entry.status === 'DRAFT' || entry.status === 'DIAJUKAN' || entry.status === 'LUNAS') {
    return entry.status;
  }

  if (safeDate(entry.paidDate) !== null) {
    return 'LUNAS';
  }

  if (safeDate(entry.submittedDate) !== null) {
    return 'DIAJUKAN';
  }

  return 'DRAFT';
}

function periodOf(date: Date): Period {
  return periodFromDate(date);
}

export function buildBillingKpi(input: BillingKpiInput): BillingKpiResult {
  const contracts = input.contracts ?? [];
  const billings = input.billings ?? [];
  const today = safeDate(input.today) ?? new Date();

  let totalRealizedCashIn = ZERO;

  for (const contract of contracts) {
    for (const month of contract.months ?? []) {
      totalRealizedCashIn = totalRealizedCashIn.plus(safeMoney(month.realizedCashIn));
    }
  }

  let totalSubmitted = ZERO;
  let totalPaid = ZERO;
  let dsoTotalDays = 0;
  let dsoCount = 0;
  let overdueCount = 0;
  let overdueAmount = ZERO;

  const summaryMap = new Map<
    string,
    { realizedCashIn: Decimal; submitted: Decimal; paid: Decimal }
  >();

  const ensureSummary = (contractId: string) => {
    const existing = summaryMap.get(contractId) ?? {
      realizedCashIn: ZERO,
      submitted: ZERO,
      paid: ZERO,
    };
    summaryMap.set(contractId, existing);
    return existing;
  };

  for (const contract of contracts) {
    if (typeof contract.contractId !== 'string' || contract.contractId.length === 0) {
      continue;
    }

    const summary = ensureSummary(contract.contractId);

    for (const month of contract.months ?? []) {
      summary.realizedCashIn = summary.realizedCashIn.plus(safeMoney(month.realizedCashIn));
    }
  }

  const matrixEntries: Array<Period & {
    submittedAmount: Decimal;
    paidAmount: Decimal;
    submittedPeriod: Period | null;
    paidPeriod: Period | null;
  }> = [];

  for (const entry of billings) {
    const status = resolveStatus(entry);
    const amount = safeMoney(entry.amountNetto);
    const submittedDate = safeDate(entry.submittedDate);
    const paidDate = safeDate(entry.paidDate);
    const dueDate = safeDate(entry.dueDate);

    if (status !== 'DRAFT') {
      totalSubmitted = totalSubmitted.plus(amount);

      if (typeof entry.contractId === 'string' && entry.contractId.length > 0) {
        ensureSummary(entry.contractId).submitted = ensureSummary(entry.contractId).submitted.plus(
          amount,
        );
      }
    }

    if (status === 'LUNAS' || paidDate !== null) {
      totalPaid = totalPaid.plus(amount);

      if (typeof entry.contractId === 'string' && entry.contractId.length > 0) {
        ensureSummary(entry.contractId).paid = ensureSummary(entry.contractId).paid.plus(amount);
      }

      if (submittedDate !== null && paidDate !== null) {
        dsoTotalDays += Math.max(0, differenceInCalendarDays(paidDate, submittedDate));
        dsoCount += 1;
      }
    } else if (status === 'DIAJUKAN' && dueDate !== null) {
      if (differenceInCalendarDays(dueDate, today) < 0) {
        overdueCount += 1;
        overdueAmount = overdueAmount.plus(amount);
      }
    }

    if (submittedDate === null && paidDate === null) {
      continue;
    }

    const baseDate = submittedDate ?? paidDate;
    const basePeriod = baseDate === null ? null : periodOf(baseDate);

    if (basePeriod === null) {
      continue;
    }

    matrixEntries.push({
      ...basePeriod,
      submittedAmount: status !== 'DRAFT' && submittedDate !== null ? amount : ZERO,
      paidAmount: paidDate !== null ? amount : ZERO,
      submittedPeriod: submittedDate === null ? null : periodOf(submittedDate),
      paidPeriod: paidDate === null ? null : periodOf(paidDate),
    });
  }

  const unbilledAmount = totalRealizedCashIn.minus(totalSubmitted);
  const billingRate = totalRealizedCashIn.gt(0)
    ? totalSubmitted.div(totalRealizedCashIn)
    : ZERO;
  const collectionRate = totalSubmitted.gt(0)
    ? totalPaid.div(totalSubmitted)
    : ZERO;

  return {
    totalRealizedCashIn,
    totalSubmitted,
    totalPaid,
    unbilledAmount,
    billingRate,
    collectionRate,
    avgDsoDays: dsoCount === 0 ? 0 : dsoTotalDays / dsoCount,
    overdueCount,
    overdueAmount,
    contracts: [...summaryMap.entries()].map(([contractId, summary]) => ({
      contractId,
      realizedCashIn: summary.realizedCashIn,
      submitted: summary.submitted,
      paid: summary.paid,
      unbilled: summary.realizedCashIn.minus(summary.submitted),
    })),
    matrix: buildBillingMatrix({
      months: input.months,
      contracts,
      billingEntries: matrixEntries,
    }),
  };
}

function clampPercent(value: Decimal): Decimal {
  return Decimal.min(Decimal.max(value, ZERO), new Decimal(100));
}

/** Nominal netto (Cash In) untuk sejumlah persentase progres yang ditagih. */
export function calculateBillingNettoAmount(
  contractValue: NumericInput,
  dpPercentage: NumericInput | null | undefined,
  retentionPercentage: NumericInput | null | undefined,
  billedProgressPct: NumericInput,
): Decimal {
  return calculateProgressCashInAmount(
    contractValue,
    dpPercentage,
    retentionPercentage,
    billedProgressPct,
  ).netProgressAmount;
}

export interface BillingRealizationMonthInput extends Period {
  /** Progres realisasi kumulatif bulan tersebut (%). */
  cumulativeProgress?: NumericInput | null;
}

/**
 * Delta realisasi periode terpilih:
 * `kumulatif periode ini − kumulatif terakhir sebelum periode ini`, minimal 0.
 * Bulan tanpa baris realisasi tidak mengubah kumulatif terakhir; periode
 * terpilih tanpa baris realisasi menghasilkan 0.
 */
export function resolveRealizationDeltaForPeriod(
  months: readonly BillingRealizationMonthInput[] | null | undefined,
  period: Period,
): Decimal {
  const normalized = (months ?? [])
    .filter(
      (month) =>
        isValidPeriod(month) &&
        month.cumulativeProgress !== null &&
        month.cumulativeProgress !== undefined &&
        month.cumulativeProgress !== '',
    )
    .map((month) => ({
      periodYear: month.periodYear,
      periodMonth: month.periodMonth,
      cumulativeProgress: safeMoney(month.cumulativeProgress),
    }))
    .sort(comparePeriod);

  let previous = ZERO;

  for (const month of normalized) {
    const order = comparePeriod(month, period);

    if (order < 0) {
      previous = month.cumulativeProgress;
      continue;
    }

    if (order === 0) {
      return Decimal.max(month.cumulativeProgress.minus(previous), ZERO);
    }

    break;
  }

  return ZERO;
}

export interface BillingPeriodContextInput {
  contractValue: NumericInput;
  dpPercentage?: NumericInput | null;
  retentionPercentage?: NumericInput | null;
  /** Delta realisasi periode terpilih (%), bukan kumulatif. */
  realizationProgress?: NumericInput | null;
  /** Total persentase yang sudah ditagih pada periode itu (%). */
  billedProgress?: NumericInput | null;
}

export interface BillingPeriodContext {
  realizationProgress: Decimal;
  billedProgress: Decimal;
  remainingProgress: Decimal;
  remainingNetto: Decimal;
}

/**
 * Konteks form tagihan untuk satu kontrak+periode:
 * realisasi, sudah ditagih, sisa siap tagih (%), dan nominal nettonya.
 */
export function resolveBillingPeriodContext(
  input: BillingPeriodContextInput,
): BillingPeriodContext {
  const realizationProgress = clampPercent(safeMoney(input.realizationProgress));
  const billedProgress = clampPercent(safeMoney(input.billedProgress));
  const remainingProgress = Decimal.max(realizationProgress.minus(billedProgress), ZERO);
  const remainingNetto = calculateBillingNettoAmount(
    input.contractValue,
    input.dpPercentage,
    input.retentionPercentage,
    remainingProgress,
  );

  return { realizationProgress, billedProgress, remainingProgress, remainingNetto };
}
