import Decimal from 'decimal.js';

import { ZERO } from './decimal';
import { comparePeriod, isValidPeriod, type Period } from './period';

/**
 * Pemetaan & agregasi 4 seri data grafik Cash Flow per periode bulanan:
 *
 * - `cashInRencana`    : tagihan/termin Cash In dari Rencana Progres Kumulatif
 *                        (`MonthlyProgressPlan` → `CashFlowContractMonthDTO.totalCashIn`).
 * - `cashInRealisasi`  : tagihan/termin Cash In dari Realisasi Progres Kumulatif.
 *                        Skema belum menyimpan realisasi progres, sehingga
 *                        sumber opsional ini bernilai 0 selama belum diisi.
 * - `cashOutRencana`   : baris `PoPaymentTerm` yang belum dibayar (status selain
 *                        `LUNAS`), ditempatkan pada `plannedDate` / jadwal MOS.
 * - `cashOutRealisasi` : baris `PoPaymentTerm` berstatus `LUNAS`, ditempatkan pada
 *                        `paidDate` (untuk Giro memakai tanggal jatuh tempo/cair).
 *
 * Aturan bisnis:
 * - Hanya dua status pembayaran: `BELUM_BAYAR` dan `LUNAS`. `LUNAS` = realisasi,
 *   status lain diperlakukan sebagai rencana tanpa menambah status baru.
 * - Cash Out dihitung per baris termin (bukan per PO utuh) agar PO parsial akurat.
 * - Tidak ada saldo kas akhir pada output; hanya flag `isDeficit` dari matriks.
 * - Baris PO lama tanpa `PoPaymentTerm` tetap dibaca melalui fallback
 *   `PoPaymentTerm` (`status`), sesuai logika termin.
 *
 * Modul ini murni: tanpa React/Next/Prisma/I/O.
 */

export interface CashFlowChartPeriodInput {
  periodYear?: number | null;
  periodMonth?: number | null;
}

export interface CashFlowChartContractMonthInput extends CashFlowChartPeriodInput {
  /** Total tagihan/termin Cash In yang direncanakan pada bulan progres. */
  totalCashIn?: string | number | null;
  /**
   * Kontrak data Realisasi Progres Kumulatif per bulan kontrak.
   *
   * TODO migrasi: `prisma/schema.prisma` belum memiliki tabel realisasi progres.
   * Selama field ini kosong, grafik memakai fallback aman `0` (bukan menebak
   * dari periode yang sudah ditutup).
   */
  realizedCashIn?: string | number | null;
}

export interface CashFlowChartContractInput {
  months?: readonly CashFlowChartContractMonthInput[] | null;
}

export interface CashFlowChartItemPeriodInput extends CashFlowChartPeriodInput {
  amount?: string | number | null;
  isPaid?: boolean | null;
  /** ID termin fleksibel; ada bila baris berasal dari `PoPaymentTerm`. */
  termId?: string | null;
  /** Status termin (`BELUM_BAYAR` / `LUNAS`); null untuk jadwal MOS legacy. */
  termStatus?: string | null;
}

export interface CashFlowChartItemInput {
  periods?: readonly CashFlowChartItemPeriodInput[] | null;
}

export interface CashFlowChartMonthInput extends CashFlowChartPeriodInput {
  totalCashIn?: string | number | null;
  totalCashOut?: string | number | null;
  isCumulativeDeficit?: boolean | null;
}

export interface CashFlowChartSeriesInput {
  months?: readonly CashFlowChartMonthInput[] | null;
  contracts?: readonly CashFlowChartContractInput[] | null;
  items?: readonly CashFlowChartItemInput[] | null;
}

export interface CashFlowChartSeriesPoint extends Period {
  cashInRencana: number;
  cashInRealisasi: number;
  cashOutRencana: number;
  cashOutRealisasi: number;
  /** Flag defisit dari matriks Cash Flow (bukan saldo kas akhir). */
  isDeficit: boolean;
}

const STATUS_LUNAS = 'LUNAS';

function keyOf(period: Period): string {
  return `${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}`;
}

function readPeriod(value: CashFlowChartPeriodInput): Period | null {
  if (!isValidPeriod(value)) {
    return null;
  }

  return { periodYear: value.periodYear, periodMonth: value.periodMonth };
}

/** Parse nominal aman: nilai kosong, bukan angka, atau non-finite menjadi 0. */
function safeMoney(value: string | number | null | undefined): Decimal {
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

function addAmount(map: Map<string, Decimal>, period: Period, amount: Decimal): void {
  const key = keyOf(period);
  map.set(key, (map.get(key) ?? ZERO).plus(amount));
}

/** Konversi ke number chart yang selalu finite (tidak pernah NaN/Infinity). */
function chartNumber(value: Decimal | undefined): number {
  if (value === undefined) {
    return 0;
  }

  const numeric = value.toNumber();
  return Number.isFinite(numeric) ? numeric : 0;
}

/**
 * Apakah baris period merupakan termin fleksibel (`PoPaymentTerm`)?
 * `termId`/`termStatus` hanya diisi untuk baris termin; baris jadwal MOS
 * legacy tidak memilikinya.
 */
function isPaymentTermRow(row: CashFlowChartItemPeriodInput): boolean {
  const hasTermId = typeof row.termId === 'string' && row.termId.length > 0;
  const hasTermStatus = typeof row.termStatus === 'string' && row.termStatus.length > 0;

  return hasTermId || hasTermStatus;
}

/**
 * Realisasi Cash Out satu baris:
 * - Baris termin: `LUNAS` = realisasi, selain itu rencana.
 * - Baris legacy: mengikuti `isPaid` jadwal MOS.
 */
function isRealizedCashOut(row: CashFlowChartItemPeriodInput): boolean {
  if (isPaymentTermRow(row) && typeof row.termStatus === 'string' && row.termStatus.length > 0) {
    return row.termStatus === STATUS_LUNAS;
  }

  return row.isPaid === true;
}

interface CashFlowSeriesAmountMaps {
  cashInRencana: Map<string, Decimal>;
  cashInRealisasi: Map<string, Decimal>;
  cashOutRencana: Map<string, Decimal>;
  cashOutRealisasi: Map<string, Decimal>;
}

/** Agregasi Decimal 4 seri per periode (kunci `YYYY-MM`). */
function aggregateCashFlowSeries(input: CashFlowChartSeriesInput): CashFlowSeriesAmountMaps {
  const months = input.months ?? [];
  const contracts = input.contracts;
  const items = input.items;

  const cashInRencana = new Map<string, Decimal>();
  const cashInRealisasi = new Map<string, Decimal>();

  if (contracts !== undefined && contracts !== null) {
    for (const contract of contracts) {
      for (const month of contract.months ?? []) {
        const period = readPeriod(month);

        if (period === null) {
          continue;
        }

        addAmount(cashInRencana, period, safeMoney(month.totalCashIn));
        addAmount(cashInRealisasi, period, safeMoney(month.realizedCashIn));
      }
    }
  } else {
    // Snapshot lama belum membekukan kontrak: pakai total bulanan sebagai
    // fallback rencana. Realisasi Cash In tetap 0 (tidak menebak).
    for (const month of months) {
      const period = readPeriod(month);

      if (period === null) {
        continue;
      }

      addAmount(cashInRencana, period, safeMoney(month.totalCashIn));
    }
  }

  const cashOutRencana = new Map<string, Decimal>();
  const cashOutRealisasi = new Map<string, Decimal>();

  if (items !== undefined && items !== null) {
    for (const item of items) {
      for (const row of item.periods ?? []) {
        const period = readPeriod(row);

        if (period === null) {
          continue;
        }

        addAmount(
          isRealizedCashOut(row) ? cashOutRealisasi : cashOutRencana,
          period,
          safeMoney(row.amount),
        );
      }
    }
  } else {
    // Snapshot lama belum membekukan item PO: rencana memakai total bulanan,
    // realisasi tidak dapat dipastikan sehingga 0.
    for (const month of months) {
      const period = readPeriod(month);

      if (period === null) {
        continue;
      }

      addAmount(cashOutRencana, period, safeMoney(month.totalCashOut));
    }
  }

  return { cashInRencana, cashInRealisasi, cashOutRencana, cashOutRealisasi };
}

export interface CashFlowSeriesAmountRow extends Period {
  amount: Decimal;
}

/**
 * Agregasi nominal 4 seri dalam `Decimal` per periode.
 *
 * Sumber tunggal untuk grafik proyek dan agregasi portofolio lintas proyek;
 * nominal tidak dikonversi ke `number` agar penjumlahan uang tetap presisi.
 */
export interface CashFlowSeriesAmounts {
  cashInRencana: CashFlowSeriesAmountRow[];
  cashInRealisasi: CashFlowSeriesAmountRow[];
  cashOutRencana: CashFlowSeriesAmountRow[];
  cashOutRealisasi: CashFlowSeriesAmountRow[];
}

function toAmountRows(map: Map<string, Decimal>): CashFlowSeriesAmountRow[] {
  return [...map.entries()]
    .map(([key, amount]) => {
      const [year, month] = key.split('-');

      return {
        periodYear: Number(year),
        periodMonth: Number(month),
        amount,
      };
    })
    .sort(comparePeriod);
}

export function buildCashFlowSeriesAmounts(
  input: CashFlowChartSeriesInput,
): CashFlowSeriesAmounts {
  const maps = aggregateCashFlowSeries(input);

  return {
    cashInRencana: toAmountRows(maps.cashInRencana),
    cashInRealisasi: toAmountRows(maps.cashInRealisasi),
    cashOutRencana: toAmountRows(maps.cashOutRencana),
    cashOutRealisasi: toAmountRows(maps.cashOutRealisasi),
  };
}

/**
 * Membangun 4 seri grafik Cash Flow untuk setiap bulan pada matriks.
 *
 * Bulan output mengikuti urutan `months` (matriks Proyek). Nilai agregasi
 * dihitung dengan `decimal.js` lalu dikonversi ke `number` finite agar aman
 * untuk Recharts; tidak ada `NaN`, `null`, atau saldo kas akhir.
 */
export function buildCashFlowChartSeries(
  input: CashFlowChartSeriesInput,
): CashFlowChartSeriesPoint[] {
  const maps = aggregateCashFlowSeries(input);

  return (input.months ?? []).flatMap((month) => {
    const period = readPeriod(month);

    if (period === null) {
      return [];
    }

    const key = keyOf(period);

    return [
      {
        periodYear: period.periodYear,
        periodMonth: period.periodMonth,
        cashInRencana: chartNumber(maps.cashInRencana.get(key)),
        cashInRealisasi: chartNumber(maps.cashInRealisasi.get(key)),
        cashOutRencana: chartNumber(maps.cashOutRencana.get(key)),
        cashOutRealisasi: chartNumber(maps.cashOutRealisasi.get(key)),
        isDeficit: month.isCumulativeDeficit === true,
      },
    ];
  });
}
