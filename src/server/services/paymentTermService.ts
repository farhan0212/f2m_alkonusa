import type { PoPaymentMethod, PoPaymentTermStatus, Prisma } from '@prisma/client';
import Decimal from 'decimal.js';

import {
  buildReconciledPaymentTerms,
  formatDateOnly,
  resolvePaymentTerms,
  type PaymentTermCalcInput,
  type ResolvedPaymentTerm,
} from '../../core/engine';
import { db, withTransaction } from '../db';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import {
  assertFieldPermissions,
  authorizeProjectAccess,
  logActivity,
} from '../rbac';
import {
  decimalToMoneyString,
  decimalToPercentString,
  pickDefined,
} from '../serializers';
import { formatDatabaseDate, toDatabaseDate } from '../validation/dates';
import {
  paymentTermActionSchema,
  replacePoPaymentTermsSchema,
  type PaymentTermActionInput,
  type ReplacePoPaymentTermsInput,
} from '../validation';
import {
  getClosedPeriodKeys,
  isPeriodClosed,
  LOCKED_PERIOD_MESSAGE,
} from './periodLock';

export interface PaymentTermDTO {
  id: string;
  label: string;
  sortOrder: number;
  percentage: string | null;
  amount: string;
  plannedDate: string | null;
  paymentMethod: PoPaymentMethod;
  status: PoPaymentTermStatus;
  giroNumber: string | null;
  giroDueDate: string | null;
  paidDate: string | null;
  notes: string | null;
}

interface PaymentTermRecord {
  id: string;
  label: string;
  sortOrder: number;
  percentage: Prisma.Decimal | null;
  amount: Prisma.Decimal;
  plannedDate: Date | null;
  paymentMethod: PoPaymentMethod;
  status: PoPaymentTermStatus;
  giroNumber: string | null;
  giroDueDate: Date | null;
  paidDate: Date | null;
  notes: string | null;
}

/** Mapping record `PoPaymentTerm` → DTO JSON-safe (nominal & tanggal string). */
export function mapPaymentTermDto(term: PaymentTermRecord): PaymentTermDTO {
  return {
    id: term.id,
    label: term.label,
    sortOrder: term.sortOrder,
    percentage:
      term.percentage === null ? null : decimalToPercentString(term.percentage),
    amount: decimalToMoneyString(term.amount),
    plannedDate: formatDatabaseDate(term.plannedDate),
    paymentMethod: term.paymentMethod,
    status: term.status,
    giroNumber: term.giroNumber,
    giroDueDate: formatDatabaseDate(term.giroDueDate),
    paidDate: formatDatabaseDate(term.paidDate),
    notes: term.notes,
  };
}

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function todayWibDateOnly(): string {
  return WIB_DATE_FORMATTER.format(new Date());
}

/** Format `YYYY-MM-DD` hari ini (WIB) sebagai Date UTC-tengah-malam untuk kolom `@db.Date`. */
function todayWibDatabaseDate(): Date {
  return new Date(`${todayWibDateOnly()}T00:00:00.000Z`);
}

function termDates(term: {
  plannedDate: Date | null;
  paidDate: Date | null;
  giroDueDate: Date | null;
}): Date[] {
  return [term.paidDate, term.giroDueDate, term.plannedDate].filter(
    (value): value is Date => value !== null,
  );
}

function isDatabaseDateInClosedPeriod(
  date: Date | null,
  closedPeriodKeys: ReadonlySet<string>,
): boolean {
  const formatted = formatDatabaseDate(date);

  if (formatted === null) {
    return false;
  }

  const [year, month] = formatted.split('-').map(Number);
  return isPeriodClosed(year, month, closedPeriodKeys);
}

/**
 * Termin terkunci bila sudah LUNAS dan tanggal efektif (bayar/cair giro)
 * berada pada periode yang sudah ditutup (Snapshot).
 */
export function isPaymentTermLocked(
  term: {
    status: PoPaymentTermStatus;
    paidDate: Date | null;
    giroDueDate: Date | null;
    plannedDate: Date | null;
  },
  closedPeriodKeys: ReadonlySet<string>,
): boolean {
  if (term.status !== 'LUNAS') {
    return false;
  }

  return (
    isDatabaseDateInClosedPeriod(term.paidDate, closedPeriodKeys) ||
    (term.paidDate === null &&
      isDatabaseDateInClosedPeriod(term.giroDueDate, closedPeriodKeys)) ||
    (term.paidDate === null &&
      term.giroDueDate === null &&
      isDatabaseDateInClosedPeriod(term.plannedDate, closedPeriodKeys))
  );
}

function normalizeTermState(term: {
  paymentMethod?: PoPaymentMethod | null;
  status?: PoPaymentTermStatus | null;
  giroNumber?: string | null;
  giroDueDate?: string | null;
  paidDate?: string | null;
}): {
  status: PoPaymentTermStatus;
  giroNumber: string | null;
  giroDueDate: string | null;
  paidDate: string | null;
} {
  const status = term.status ?? 'BELUM_BAYAR';
  const method = term.paymentMethod ?? 'TRANSFER';

  if (status === 'GIRO_BEREDAR') {
    if (method !== 'GIRO') {
      throw new ValidationError('Termin berstatus GIRO_BEREDAR wajib memakai metode GIRO.');
    }

    if (!term.giroNumber || !term.giroDueDate) {
      throw new ValidationError(
        'Termin berstatus GIRO_BEREDAR wajib memiliki nomor giro dan tanggal jatuh tempo giro.',
      );
    }

    return {
      status,
      giroNumber: term.giroNumber,
      giroDueDate: term.giroDueDate,
      paidDate: null,
    };
  }

  if (status === 'LUNAS') {
    if (!term.paidDate) {
      throw new ValidationError('Termin berstatus LUNAS wajib memiliki tanggal bayar efektif.');
    }

    return {
      status,
      giroNumber: term.giroNumber ?? null,
      giroDueDate: term.giroDueDate ?? null,
      paidDate: term.paidDate,
    };
  }

  return { status, giroNumber: null, giroDueDate: null, paidDate: null };
}

/**
 * Mengganti seluruh termin pembayaran satu PO (khusus ADMIN/PURCHASING).
 *
 * - PO wajib memiliki minimal satu termin; rencana bayar adalah satu-satunya
 *   sumber jadwal Cash Out.
 * - Nominal direkonsiliasi otomatis agar `SUM(amount) = poValue` (CQ = 0).
 * - Status pembayaran/giro milik termin lama tetap dipertahankan (dikelola KEUANGAN).
 * - Termin LUNAS pada periode tertutup (Snapshot) terkunci: tidak boleh dihapus/diubah.
 */
export async function replacePoPaymentTerms(
  userId: string,
  projectId: string,
  purchaseOrderItemId: string,
  input: unknown,
): Promise<PaymentTermDTO[]> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ['ADMIN', 'PURCHASING'],
    { mode: 'write' },
  );
  const parsed: ReplacePoPaymentTermsInput = replacePoPaymentTermsSchema.parse(input);

  if (parsed.terms.length === 0) {
    throw new ValidationError('PO wajib memiliki minimal satu termin rencana bayar.');
  }

  const po = await db.purchaseOrderItem.findFirst({
    where: { id: purchaseOrderItemId, budgetItem: { projectId } },
    include: {
      paymentTerms: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    },
  });

  if (!po) {
    throw new NotFoundError('Item PO tidak ditemukan pada proyek ini.');
  }

  const closedPeriodKeys = await getClosedPeriodKeys(projectId);
  const existingById = new Map(po.paymentTerms.map((term) => [term.id, term]));

  for (const term of parsed.terms) {
    assertFieldPermissions(
      access.effectiveRole,
      'PoPaymentTerm',
      pickDefined({
        label: term.label,
        sortOrder: term.sortOrder,
        percentage: term.percentage,
        amount: term.amount,
        plannedDate: term.plannedDate,
        paymentMethod: term.paymentMethod,
        notes: term.notes,
      }),
      term.id ? 'UPDATE' : 'CREATE',
    );
  }

  const payloadIds = new Set(
    parsed.terms.map((term) => term.id).filter((id): id is string => id !== undefined),
  );

  for (const id of payloadIds) {
    if (!existingById.has(id)) {
      throw new ValidationError(
        'Terdapat ID termin yang bukan milik PO ini.',
      );
    }
  }

  // Termin terkunci (LUNAS pada periode tertutup) wajib tetap ada dan tidak berubah.
  const lockedExisting = po.paymentTerms.filter((term) =>
    isPaymentTermLocked(term, closedPeriodKeys),
  );

  for (const locked of lockedExisting) {
    if (!payloadIds.has(locked.id)) {
      throw new ConflictError(LOCKED_PERIOD_MESSAGE, { termId: locked.id });
    }
  }

  const usesPercentage = parsed.terms.length > 0 &&
    parsed.terms.every((term) => term.percentage !== undefined && term.percentage !== null);

  if (usesPercentage) {
    const totalPercentage = parsed.terms.reduce(
      (sum, term) => sum.plus(new Decimal(term.percentage as string)),
      new Decimal(0),
    );

    if (totalPercentage.minus(100).abs().gt(new Decimal('0.0001'))) {
      throw new ValidationError(
        `Total persentase termin harus tepat 100% (saat ini ${totalPercentage.toFixed(4)}%).`,
      );
    }
  }

  // Gabungkan state pembayaran milik termin lama (id yang sama) sebelum rekonsiliasi.
  const mergedInputs: PaymentTermCalcInput[] = parsed.terms.map((term, index) => {
    const existing = term.id ? existingById.get(term.id) : undefined;
    const state = normalizeTermState({
      ...term,
      status: existing?.status ?? 'BELUM_BAYAR',
      giroNumber: existing?.giroNumber ?? null,
      giroDueDate: formatDatabaseDate(existing?.giroDueDate ?? null),
      paidDate: formatDatabaseDate(existing?.paidDate ?? null),
    });
    const plannedDate =
      term.plannedDate ?? formatDatabaseDate(existing?.plannedDate ?? null);

    if (state.status === 'BELUM_BAYAR' && !plannedDate) {
      throw new ValidationError(
        `Tanggal rencana bayar termin "${term.label}" wajib diisi.`,
      );
    }

    return {
      id: term.id ?? null,
      label: term.label,
      percentage: term.percentage ?? null,
      amount: term.amount ?? null,
      plannedDate,
      paymentMethod: term.paymentMethod ?? existing?.paymentMethod ?? 'TRANSFER',
      status: state.status,
      giroNumber: state.giroNumber,
      giroDueDate: state.giroDueDate,
      paidDate: state.paidDate,
      notes: term.notes ?? null,
      sortOrder: term.sortOrder ?? existing?.sortOrder ?? index,
    };
  });

  let resolvedTerms: ResolvedPaymentTerm[];

  try {
    resolvedTerms = buildReconciledPaymentTerms(
      po.poValue.toString(),
      mergedInputs,
    );
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ValidationError(`Termin pembayaran tidak valid: ${error.message}`);
    }
    throw error;
  }

  // Termin terkunci tidak boleh berubah nominal, label, jadwal, maupun state bayarnya.
  for (const locked of lockedExisting) {
    const next = resolvedTerms.find((term) => term.id === locked.id);

    if (!next) {
      throw new ConflictError(LOCKED_PERIOD_MESSAGE, { termId: locked.id });
    }

    const sameAmount = next.amount.eq(new Decimal(locked.amount.toString()));
    const samePaid =
      (next.paidDate === null ? null : toDatabaseDate(next.paidDate))?.getTime() ===
      locked.paidDate?.getTime();
    const sameGiroDue =
      (next.giroDueDate === null ? null : toDatabaseDate(next.giroDueDate))?.getTime() ===
      locked.giroDueDate?.getTime();
    const samePlanned =
      (next.plannedDate === null ? null : toDatabaseDate(next.plannedDate))?.getTime() ===
      locked.plannedDate?.getTime();

    const unchanged =
      sameAmount &&
      samePaid &&
      sameGiroDue &&
      samePlanned &&
      next.label === locked.label &&
      next.sortOrder === locked.sortOrder &&
      next.paymentMethod === locked.paymentMethod &&
      next.status === locked.status &&
      next.giroNumber === locked.giroNumber &&
      next.notes === locked.notes;

    if (!unchanged) {
      throw new ConflictError(LOCKED_PERIOD_MESSAGE, { termId: locked.id, locked: true });
    }
  }

  const oldSnapshot = po.paymentTerms.map((term) => ({
    id: term.id,
    label: term.label,
    amount: term.amount.toString(),
    status: term.status,
    paymentMethod: term.paymentMethod,
  }));

  const saved = await withTransaction(async (tx) => {
    const keepIds = new Set(
      resolvedTerms.map((term) => term.id).filter((id): id is string => id !== null),
    );
    const removeIds = po.paymentTerms
      .map((term) => term.id)
      .filter((id) => !keepIds.has(id));

    if (removeIds.length > 0) {
      await tx.poPaymentTerm.deleteMany({ where: { id: { in: removeIds } } });
    }

    for (const term of resolvedTerms) {
      const data = {
        label: term.label,
        sortOrder: term.sortOrder,
        percentage: term.percentage === null ? null : term.percentage.toFixed(4),
        amount: term.amount.toFixed(2),
        plannedDate: term.plannedDate === null ? null : toDatabaseDate(term.plannedDate),
        paymentMethod: term.paymentMethod,
        status: term.status,
        giroNumber: term.giroNumber,
        giroDueDate:
          term.giroDueDate === null ? null : toDatabaseDate(term.giroDueDate),
        paidDate: term.paidDate === null ? null : toDatabaseDate(term.paidDate),
        notes: term.notes,
      };

      if (term.id) {
        await tx.poPaymentTerm.update({ where: { id: term.id }, data });
      } else {
        await tx.poPaymentTerm.create({
          data: { ...data, purchaseOrderItemId },
        });
      }
    }

    await logActivity(
      {
        userId,
        action:
          po.paymentTerms.length === 0 && resolvedTerms.length > 0
            ? 'CREATE'
            : 'UPDATE',
        entityName: 'PoPaymentTerm',
        entityId: purchaseOrderItemId,
        oldValue: { purchaseOrderItemId, terms: oldSnapshot },
        newValue: {
          purchaseOrderItemId,
          poValue: decimalToMoneyString(po.poValue),
          terms: resolvedTerms.map((term) => ({
            id: term.id,
            label: term.label,
            amount: term.amount.toFixed(2),
            percentage:
              term.percentage === null ? null : term.percentage.toFixed(4),
            plannedDate: term.plannedDate === null ? null : formatDateOnly(term.plannedDate),
            paymentMethod: term.paymentMethod,
            status: term.status,
          })),
        },
      },
      tx,
    );

    return tx.poPaymentTerm.findMany({
      where: { purchaseOrderItemId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  });

  return saved.map(mapPaymentTermDto);
}

/**
 * Transisi status pembayaran satu termin (khusus ADMIN/KEUANGAN):
 * - `bayar` (TRANSFER/CASH) → LUNAS + paidDate.
 * - `serahkan-giro` → GIRO_BEREDAR + nomor & tanggal cair giro.
 * - `cairkan-giro` → LUNAS + paidDate (default tanggal cair giro).
 * - `batalkan` → kembali BELUM_BAYAR (hanya bila periode belum tertutup).
 */
export async function transitionPaymentTerm(
  userId: string,
  termId: string,
  input: unknown,
): Promise<PaymentTermDTO> {
  const term = await db.poPaymentTerm.findUnique({
    where: { id: termId },
    include: {
      purchaseOrderItem: {
        include: { budgetItem: { select: { projectId: true } } },
      },
    },
  });

  if (!term) {
    throw new NotFoundError('Termin pembayaran tidak ditemukan.');
  }

  const projectId = term.purchaseOrderItem.budgetItem.projectId;
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ['ADMIN', 'KEUANGAN'],
    { mode: 'write' },
  );
  const parsed: PaymentTermActionInput = paymentTermActionSchema.parse(input);
  const closedPeriodKeys = await getClosedPeriodKeys(projectId);

  if (isPaymentTermLocked(term, closedPeriodKeys)) {
    throw new ConflictError(LOCKED_PERIOD_MESSAGE, { termId, locked: true });
  }

  const nowDate = todayWibDatabaseDate();
  let data: Prisma.PoPaymentTermUpdateInput;

  if (parsed.action === 'bayar') {
    if (term.status === 'GIRO_BEREDAR') {
      throw new ConflictError(
        'Giro masih beredar. Gunakan aksi "Cairkan Giro" untuk menyelesaikan termin ini.',
        { termId, status: term.status },
      );
    }

    if (term.status === 'LUNAS') {
      throw new ConflictError('Termin sudah berstatus LUNAS dan tidak dapat dibayar ulang.', {
        termId,
        status: term.status,
      });
    }

    if (term.paymentMethod === 'GIRO') {
      throw new ConflictError(
        'Termin dijadwalkan melalui GIRO. Gunakan aksi "Serahkan Giro" untuk memproses pembayaran ini.',
        { termId, paymentMethod: term.paymentMethod },
      );
    }

    const paidDate = parsed.paidDate
      ? new Date(`${parsed.paidDate}T00:00:00.000Z`)
      : nowDate;
    const method =
      parsed.paymentMethod ?? (term.paymentMethod === 'CASH' ? 'CASH' : 'TRANSFER');

    data = {
      status: 'LUNAS',
      paymentMethod: method,
      paidDate,
      giroNumber: null,
      giroDueDate: null,
      ...(parsed.notes === undefined ? {} : { notes: parsed.notes }),
    };
  } else if (parsed.action === 'serahkan-giro') {
    if (term.status === 'LUNAS') {
      throw new ConflictError('Termin sudah lunas dan tidak dapat diserahkan sebagai giro baru.', {
        termId,
        status: term.status,
      });
    }

    if (term.status === 'GIRO_BEREDAR') {
      throw new ConflictError(
        'Giro untuk termin ini masih beredar. Gunakan aksi "Cairkan Giro" atau "Batalkan".',
        { termId, status: term.status },
      );
    }

    if (term.paymentMethod !== 'GIRO') {
      throw new ConflictError(
        'Termin tidak dijadwalkan melalui GIRO sehingga tidak dapat diserahkan sebagai giro.',
        { termId, paymentMethod: term.paymentMethod },
      );
    }

    data = {
      status: 'GIRO_BEREDAR',
      paymentMethod: 'GIRO',
      giroNumber: parsed.giroNumber,
      giroDueDate: new Date(`${parsed.giroDueDate}T00:00:00.000Z`),
      paidDate: null,
      ...(parsed.notes === undefined ? {} : { notes: parsed.notes }),
    };
  } else if (parsed.action === 'cairkan-giro') {
    if (term.status !== 'GIRO_BEREDAR' || term.giroDueDate === null) {
      throw new ConflictError(
        'Hanya termin berstatus Giro Beredar yang dapat dicairkan.',
        { termId, status: term.status },
      );
    }

    data = {
      status: 'LUNAS',
      paymentMethod: 'GIRO',
      paidDate: parsed.paidDate
        ? new Date(`${parsed.paidDate}T00:00:00.000Z`)
        : term.giroDueDate,
      ...(parsed.notes === undefined ? {} : { notes: parsed.notes }),
    };
  } else {
    if (term.status === 'BELUM_BAYAR') {
      throw new ConflictError('Termin sudah berstatus BELUM_BAYAR.', {
        termId,
        status: term.status,
      });
    }

    data = {
      status: 'BELUM_BAYAR',
      paidDate: null,
      giroNumber: null,
      giroDueDate: null,
      paymentMethod: term.paymentMethod === 'GIRO' ? 'TRANSFER' : term.paymentMethod,
    };
  }

  const targetPaidDate = 'paidDate' in data ? data.paidDate : null;
  const targetGiroDueDate = 'giroDueDate' in data ? data.giroDueDate : null;

  if (
    targetPaidDate instanceof Date &&
    isDatabaseDateInClosedPeriod(targetPaidDate, closedPeriodKeys)
  ) {
    throw new ConflictError(
      `${LOCKED_PERIOD_MESSAGE} Pilih tanggal bayar pada periode yang masih terbuka.`,
      { termId, paidDate: formatDatabaseDate(targetPaidDate) },
    );
  }

  if (
    targetGiroDueDate instanceof Date &&
    isDatabaseDateInClosedPeriod(targetGiroDueDate, closedPeriodKeys)
  ) {
    throw new ConflictError(
      `${LOCKED_PERIOD_MESSAGE} Pilih tanggal jatuh tempo giro pada periode yang masih terbuka.`,
      { termId, giroDueDate: formatDatabaseDate(targetGiroDueDate) },
    );
  }

  assertFieldPermissions(
    access.effectiveRole,
    'PoPaymentTerm',
    pickDefined({
      status: data.status,
      paymentMethod: data.paymentMethod,
      paidDate: targetPaidDate instanceof Date ? formatDatabaseDate(targetPaidDate) : null,
      giroNumber: 'giroNumber' in data ? data.giroNumber : undefined,
      giroDueDate:
        'giroDueDate' in data && data.giroDueDate instanceof Date
          ? formatDatabaseDate(data.giroDueDate)
          : undefined,
      notes: data.notes,
    }),
    'UPDATE',
  );

  const updated = await withTransaction(async (tx) => {
    const result = await tx.poPaymentTerm.update({
      where: { id: termId },
      data,
    });

    await logActivity(
      {
        userId,
        action: 'UPDATE',
        entityName: 'PoPaymentTerm',
        entityId: termId,
        oldValue: {
          status: term.status,
          paymentMethod: term.paymentMethod,
          giroNumber: term.giroNumber,
          giroDueDate: formatDatabaseDate(term.giroDueDate),
          paidDate: formatDatabaseDate(term.paidDate),
        },
        newValue: {
          status: result.status,
          paymentMethod: result.paymentMethod,
          giroNumber: result.giroNumber,
          giroDueDate: formatDatabaseDate(result.giroDueDate),
          paidDate: formatDatabaseDate(result.paidDate),
          action: parsed.action,
        },
      },
      tx,
    );

    return result;
  });

  return mapPaymentTermDto(updated);
}

/** Daftar termin milik satu PO (untuk editor PO & validasi). */
export async function listPurchaseOrderPaymentTerms(
  userId: string,
  projectId: string,
  purchaseOrderItemId: string,
): Promise<PaymentTermDTO[]> {
  await authorizeProjectAccess(userId, projectId, undefined, { mode: 'read' });

  const po = await db.purchaseOrderItem.findFirst({
    where: { id: purchaseOrderItemId, budgetItem: { projectId } },
    select: { id: true },
  });

  if (!po) {
    throw new NotFoundError('Item PO tidak ditemukan pada proyek ini.');
  }

  const terms = await db.poPaymentTerm.findMany({
    where: { purchaseOrderItemId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  return terms.map(mapPaymentTermDto);
}

/** Validasi cepat bentuk input termin (dipakai test/route). */
export function buildTermPreview(
  poValue: string,
  terms: readonly PaymentTermCalcInput[],
): PaymentTermCalcInput[] {
  return resolvePaymentTerms(poValue, terms).map((term) => ({
    label: term.label,
    amount: term.amount.toFixed(2),
    percentage: term.percentage === null ? null : term.percentage.toFixed(4),
    plannedDate: term.plannedDate === null ? null : formatDateOnly(term.plannedDate),
    paymentMethod: term.paymentMethod,
    status: term.status,
    sortOrder: term.sortOrder,
  }));
}
