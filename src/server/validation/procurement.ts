import { z } from 'zod';

import {
  idString,
  isNonEmptyObject,
  isoDateString,
  moneyString,
  optionalText,
  percentageString,
} from './common';

export const PO_PAYMENT_METHOD_VALUES = ['TRANSFER', 'GIRO', 'CASH'] as const;
export const PO_PAYMENT_TERM_STATUS_VALUES = ['BELUM_BAYAR', 'GIRO_BEREDAR', 'LUNAS'] as const;

export const paymentTermInputSchema = z
  .object({
    id: idString.optional(),
    label: z
      .string()
      .trim()
      .min(1, 'Label termin wajib diisi.')
      .max(80, 'Label termin maksimal 80 karakter.'),
    sortOrder: z.number().int('Urutan harus bilangan bulat.').min(0).max(1000).optional(),
    percentage: percentageString('Persentase termin').nullish(),
    amount: moneyString('Nominal termin').nullish(),
    plannedDate: isoDateString.nullish(),
    paymentMethod: z.enum(PO_PAYMENT_METHOD_VALUES).optional(),
    status: z.enum(PO_PAYMENT_TERM_STATUS_VALUES).optional(),
    giroNumber: optionalText(100, 'Nomor giro').nullish(),
    giroDueDate: isoDateString.nullish(),
    paidDate: isoDateString.nullish(),
    notes: optionalText(300, 'Catatan').nullish(),
  })
  .refine(
    (term) =>
      (term.percentage !== undefined && term.percentage !== null) ||
      (term.amount !== undefined && term.amount !== null),
    'Setiap termin wajib memiliki persentase atau nominal.',
  )
  .refine(
    (term) =>
      !(
        term.percentage !== undefined &&
        term.percentage !== null &&
        term.amount !== undefined &&
        term.amount !== null
      ),
    'Pilih salah satu: persentase atau nominal termin, bukan keduanya.',
  );

export const budgetItemCreateSchema = z.object({
  divisionId: idString,
  itemCode: z.string().trim().min(1, 'Kode item wajib diisi.').max(40),
  description: z.string().trim().min(1, 'Deskripsi item wajib diisi.').max(300),
  specification: optionalText(500, 'Spesifikasi').nullish(),
  pbBudgetValue: moneyString('Nilai PB'),
  pnValue: moneyString('Nilai PN').nullish(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});

export type BudgetItemCreateInput = z.infer<typeof budgetItemCreateSchema>;

export const budgetItemUpdateSchema = budgetItemCreateSchema
  .partial()
  .refine(isNonEmptyObject, 'Tidak ada perubahan item anggaran yang dikirim.');

export type BudgetItemUpdateInput = z.infer<typeof budgetItemUpdateSchema>;

const purchaseOrderBaseSchema = z.object({
  poNumber: optionalText(100, 'Nomor PO').nullish(),
  isForecast: z.boolean().optional(),
  brand: optionalText(150, 'Merk').nullish(),
  supplierName: optionalText(150, 'Supplier').nullish(),
  poValue: moneyString('Nilai PO'),
  /** Penanda target material; tidak memengaruhi rencana bayar. */
  mosTargetDate: isoDateString.nullish(),
});

export const purchaseOrderCreateSchema = purchaseOrderBaseSchema.extend({
  budgetItemId: idString,
});

export type PurchaseOrderCreateInput = z.infer<typeof purchaseOrderCreateSchema>;

export const purchaseOrderUpdateSchema = purchaseOrderBaseSchema
  .partial()
  .extend({ id: idString })
  .refine(isNonEmptyObject, 'Tidak ada perubahan PO yang dikirim.');

export type PurchaseOrderUpdateInput = z.infer<typeof purchaseOrderUpdateSchema>;

export const purchaseOrderItemSchema = purchaseOrderBaseSchema;
export type PurchaseOrderItemInput = z.infer<typeof purchaseOrderItemSchema>;

export const purchaseOrderUpsertSchema = purchaseOrderBaseSchema
  .partial()
  .extend({
    id: idString.optional(),
    /** Wajib untuk PO baru; boleh dihilangkan saat mengubah PO lewat `id`. */
    budgetItemId: idString.optional(),
    poValue: moneyString('Nilai PO').optional(),
    /** Rencana bayar awal; hanya dipakai saat membuat PO baru. */
    paymentTerms: z
      .array(paymentTermInputSchema)
      .min(1, 'PO wajib memiliki minimal satu termin rencana bayar.')
      .max(20, 'Maksimal 20 termin pembayaran dalam satu PO.')
      .optional(),
  })
  .refine(
    (value) =>
      value.id !== undefined ||
      (value.budgetItemId !== undefined && value.poValue !== undefined),
    'Item anggaran dan Nilai PO wajib diisi untuk PO baru.',
  );

export type PurchaseOrderUpsertInput = z.infer<typeof purchaseOrderUpsertSchema>;

export const splitPurchaseOrderSchema = z.object({
  budgetItemId: idString,
  purchaseOrders: z
    .array(purchaseOrderBaseSchema)
    .min(1, 'Split PO minimal berisi satu PO.')
    .max(20, 'Split PO maksimal 20 PO dalam satu pengiriman.'),
});

export type SplitPurchaseOrderInput = z.infer<typeof splitPurchaseOrderSchema>;

export const deleteBudgetItemSchema = z.object({
  cascade: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Termin Pembayaran PO Fleksibel (`PoPaymentTerm`)
// ---------------------------------------------------------------------------

export const replacePoPaymentTermsSchema = z.object({
  terms: z
    .array(paymentTermInputSchema)
    .min(1, 'PO wajib memiliki minimal satu termin rencana bayar.')
    .max(20, 'Maksimal 20 termin pembayaran dalam satu PO.'),
});

export type ReplacePoPaymentTermsInput = z.infer<typeof replacePoPaymentTermsSchema>;

export const paymentTermActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('bayar'),
    paidDate: isoDateString.optional(),
    paymentMethod: z.enum(['TRANSFER', 'CASH']).optional(),
    notes: optionalText(300, 'Catatan').optional(),
  }),
  z.object({
    action: z.literal('serahkan-giro'),
    giroNumber: z
      .string()
      .trim()
      .min(1, 'Nomor giro wajib diisi.')
      .max(100, 'Nomor giro maksimal 100 karakter.'),
    giroDueDate: isoDateString,
    notes: optionalText(300, 'Catatan').optional(),
  }),
  z.object({
    action: z.literal('cairkan-giro'),
    paidDate: isoDateString.optional(),
    notes: optionalText(300, 'Catatan').optional(),
  }),
  z.object({
    action: z.literal('batalkan'),
  }),
]);

export type PaymentTermActionInput = z.infer<typeof paymentTermActionSchema>;
