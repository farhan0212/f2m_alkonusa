import Decimal from 'decimal.js';
import { z } from 'zod';

import {
  idString,
  percentageString,
  periodMonthSchema,
  periodYearSchema,
} from './common';

export const progressPlanEntrySchema = z.object({
  periodYear: periodYearSchema,
  periodMonth: periodMonthSchema,
  cumulativeProgress: percentageString('Progres kumulatif'),
});

export type ProgressPlanEntryInput = z.infer<typeof progressPlanEntrySchema>;

export const saveProgressPlansSchema = z
  .object({
    contractId: idString,
    plans: z
      .array(progressPlanEntrySchema)
      .min(1, 'Minimal satu baris progres harus dikirim.')
      .max(240, 'Terlalu banyak baris progres dalam satu permintaan.'),
    replaceMissing: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    const sorted = [...value.plans].sort(
      (a, b) => a.periodYear * 12 + a.periodMonth - (b.periodYear * 12 + b.periodMonth),
    );

    let previous: Decimal | null = null;

    for (const plan of sorted) {
      const key = `${plan.periodYear}-${String(plan.periodMonth).padStart(2, '0')}`;

      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['plans'],
          message: `Periode progres ${key} duplikat dalam satu permintaan.`,
        });
      }
      seen.add(key);

      const valueDecimal = new Decimal(plan.cumulativeProgress);

      if (previous !== null && valueDecimal.lt(previous)) {
        ctx.addIssue({
          code: 'custom',
          path: ['plans'],
          message: `Progres kumulatif menurun pada periode ${key}.`,
        });
      }

      previous = valueDecimal;
    }
  });

export type SaveProgressPlansInput = z.infer<typeof saveProgressPlansSchema>;

export const createSnapshotSchema = z.object({
  snapshotName: z.string().trim().min(1, 'Nama snapshot wajib diisi.').max(100),
  periodYear: periodYearSchema,
  periodMonth: periodMonthSchema,
});

export type CreateSnapshotInput = z.infer<typeof createSnapshotSchema>;

export const reopenPeriodSchema = z.object({
  periodYear: periodYearSchema,
  periodMonth: periodMonthSchema,
  reason: z
    .string()
    .trim()
    .min(5, 'Alasan pembukaan kembali wajib diisi (minimal 5 karakter).')
    .max(500, 'Alasan pembukaan kembali maksimal 500 karakter.'),
});

export type ReopenPeriodInput = z.infer<typeof reopenPeriodSchema>;
