import Decimal from 'decimal.js';

import { HUNDRED, roundMoney, roundPercent, toDecimal, ZERO, type NumericInput } from './decimal';

/**
 * Ringkasan arah proyek untuk blok nilai di workspace proyek.
 *
 * Alurnya menggambarkan perjalanan proyek:
 * Kontrak (baseline) → Cash In/Cash Out rencana → realisasi → progres kumulatif.
 *
 * Modul ini murni: tanpa React/Next/Prisma/I/O, seluruh nominal uang dan
 * persentase memakai `decimal.js`.
 */

export interface ProjectDirectionContractMonthInput {
  /** Progres kumulatif rencana (0–100); `null` bila bulan belum diisi. */
  cumulativeProgress: NumericInput | null;
}

export interface ProjectDirectionContractInput {
  contractId: string;
  contractName: string;
  contractValue: NumericInput;
  months: ReadonlyArray<ProjectDirectionContractMonthInput>;
}

export interface ProjectDirectionSummaryInput {
  contractValue: NumericInput;
  cashInPlanned: NumericInput;
  cashInRealized: NumericInput;
  cashOutPlanned: NumericInput;
  cashOutRealized: NumericInput;
  nettCashFlow: NumericInput;
  closingCashBalance: NumericInput;
  hasDeficitAlert?: boolean;
  progressIsComplete?: boolean;
  contracts?: ReadonlyArray<ProjectDirectionContractInput>;
}

export interface ProjectDirectionContractProgress {
  contractId: string;
  contractName: string;
  contractValue: Decimal;
  /** Progres kumulatif terakhir yang terisi; `null` bila belum ada. */
  latestCumulativeProgress: Decimal | null;
}

export interface ProjectDirectionSummary {
  contractValue: Decimal;
  cashInPlanned: Decimal;
  cashInRealized: Decimal;
  cashOutPlanned: Decimal;
  cashOutRealized: Decimal;
  cashOutTotal: Decimal;
  nettCashFlow: Decimal;
  closingCashBalance: Decimal;
  /** (Realisasi ÷ Rencana) × 100; 0 bila rencana Cash In masih 0. */
  cashInCollectionRate: Decimal;
  /** (Realisasi ÷ (Rencana + Realisasi)) × 100; 0 bila belum ada kewajiban. */
  cashOutPaymentRate: Decimal;
  /** Rencana − realisasi Cash In (negatif bila realisasi melampaui rencana). */
  remainingCashIn: Decimal;
  /** Termin/jadwal yang belum dibayar. */
  remainingCashOut: Decimal;
  /** Progres kumulatif tertimbang nilai kontrak (0–100). */
  cumulativeProgress: Decimal;
  progressIsComplete: boolean;
  hasDeficitAlert: boolean;
  contracts: ProjectDirectionContractProgress[];
}

/** Progres kumulatif terakhir dari daftar bulan kontrak (bila ada). */
export function latestCumulativeProgress(
  months: ReadonlyArray<ProjectDirectionContractMonthInput>,
): Decimal | null {
  for (let index = months.length - 1; index >= 0; index -= 1) {
    const value = months[index]?.cumulativeProgress;

    if (value !== null && value !== undefined) {
      return toDecimal(value, 'cumulativeProgress');
    }
  }

  return null;
}

/**
 * Rata-rata progres kumulatif tertimbang nilai kontrak.
 * Kontrak yang progresnya belum diisi dihitung 0% agar angka tidak
 * melebih-lebihkan posisi proyek (badge kelengkapan menjelaskan kondisinya).
 */
export function calculateWeightedCumulativeProgress(
  contracts: ReadonlyArray<ProjectDirectionContractInput>,
): Decimal {
  let weightedTotal = ZERO;
  let totalWeight = ZERO;
  let simpleTotal = ZERO;
  let contractCount = 0;

  for (const contract of contracts) {
    const progress = latestCumulativeProgress(contract.months) ?? ZERO;
    const weight = roundMoney(contract.contractValue, `contractValue ${contract.contractId}`);

    weightedTotal = weightedTotal.plus(progress.mul(weight));
    totalWeight = totalWeight.plus(weight);
    simpleTotal = simpleTotal.plus(progress);
    contractCount += 1;
  }

  if (totalWeight.gt(0)) {
    return roundPercent(weightedTotal.div(totalWeight), 'cumulativeProgress');
  }

  if (contractCount > 0) {
    return roundPercent(simpleTotal.div(contractCount), 'cumulativeProgress');
  }

  return ZERO;
}

function safeRate(numerator: Decimal, denominator: Decimal): Decimal {
  if (denominator.lte(0)) {
    return ZERO;
  }

  return roundPercent(numerator.div(denominator).mul(HUNDRED), 'rate');
}

/** Bangun ringkasan arah proyek dari angka DTO cash flow proyek. */
export function buildProjectDirectionSummary(
  input: ProjectDirectionSummaryInput,
): ProjectDirectionSummary {
  const cashInPlanned = roundMoney(input.cashInPlanned, 'cashInPlanned');
  const cashInRealized = roundMoney(input.cashInRealized, 'cashInRealized');
  const cashOutPlanned = roundMoney(input.cashOutPlanned, 'cashOutPlanned');
  const cashOutRealized = roundMoney(input.cashOutRealized, 'cashOutRealized');
  const cashOutTotal = roundMoney(cashOutPlanned.plus(cashOutRealized), 'cashOutTotal');
  const contractsInput = input.contracts ?? [];

  return {
    contractValue: roundMoney(input.contractValue, 'contractValue'),
    cashInPlanned,
    cashInRealized,
    cashOutPlanned,
    cashOutRealized,
    cashOutTotal,
    nettCashFlow: roundMoney(input.nettCashFlow, 'nettCashFlow'),
    closingCashBalance: roundMoney(input.closingCashBalance, 'closingCashBalance'),
    cashInCollectionRate: safeRate(cashInRealized, cashInPlanned),
    cashOutPaymentRate: safeRate(cashOutRealized, cashOutTotal),
    remainingCashIn: roundMoney(cashInPlanned.minus(cashInRealized), 'remainingCashIn'),
    remainingCashOut: cashOutPlanned,
    cumulativeProgress: calculateWeightedCumulativeProgress(contractsInput),
    progressIsComplete: input.progressIsComplete ?? false,
    hasDeficitAlert: input.hasDeficitAlert ?? false,
    contracts: contractsInput.map((contract) => ({
      contractId: contract.contractId,
      contractName: contract.contractName,
      contractValue: roundMoney(contract.contractValue, `contractValue ${contract.contractId}`),
      latestCumulativeProgress: latestCumulativeProgress(contract.months),
    })),
  };
}
