import Decimal from 'decimal.js';
import { z } from 'zod';

import {
  CONTRACT_TYPES,
  idString,
  isNonEmptyObject,
  isoDateString,
  moneyString,
  optionalText,
  percentageString,
  periodMonthSchema,
  periodYearSchema,
  PROJECT_STATUSES,
  SYSTEM_ROLES,
} from './common';

const contractBaseSchema = z.object({
  id: idString.optional(),
  type: z.enum(CONTRACT_TYPES).optional(),
  name: z.string().trim().min(1, 'Nama kontrak wajib diisi.').max(150),
  contractValue: moneyString('Nilai kontrak'),
  dpPercentage: percentageString('Persentase DP').optional(),
  retentionPercentage: percentageString('Persentase retensi').optional(),
  dpPaymentYear: periodYearSchema.nullish(),
  dpPaymentMonth: periodMonthSchema.nullish(),
  signedDate: isoDateString.nullish(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  billingMethod: z.enum(['PROGRES_BULANAN', 'TERMIN_MILESTONE']).optional(),
  billingTopDays: z
    .number()
    .int('TOP harus bilangan bulat.')
    .min(0, 'TOP tidak boleh negatif.')
    .max(365, 'TOP maksimal 365 hari.')
    .optional(),
  retentionPeriodMonths: z
    .number()
    .int('Periode retensi harus bilangan bulat.')
    .min(0, 'Periode retensi tidak boleh negatif.')
    .max(120, 'Periode retensi maksimal 120 bulan.')
    .nullish(),
});

type ContractValidationValue = z.infer<typeof contractBaseSchema>;

function validateContractValue(value: ContractValidationValue, ctx: z.RefinementCtx): void {
  const dp = new Decimal(value.dpPercentage ?? '20');
  const retention = new Decimal(value.retentionPercentage ?? '5');

  if (dp.plus(retention).gt(100)) {
    ctx.addIssue({
      code: 'custom',
      path: ['retentionPercentage'],
      message: 'Total persentase DP dan Retensi tidak boleh melebihi 100%.',
    });
  }

  const hasYear = value.dpPaymentYear !== null && value.dpPaymentYear !== undefined;
  const hasMonth = value.dpPaymentMonth !== null && value.dpPaymentMonth !== undefined;

  if (hasYear !== hasMonth) {
    ctx.addIssue({
      code: 'custom',
      path: [hasYear ? 'dpPaymentMonth' : 'dpPaymentYear'],
      message: 'Bulan dan tahun pembayaran DP harus diisi bersama-sama.',
    });
  }
}

export const contractInputSchema = contractBaseSchema.superRefine(validateContractValue);
export type ContractInput = z.infer<typeof contractInputSchema>;

/** Skema upsert kontrak memakai aturan yang sama persis dengan kontrak saat create. */
export const contractUpsertSchema = contractInputSchema;
export type ContractUpsertInput = z.infer<typeof contractUpsertSchema>;

const projectBaseSchema = z.object({
  code: z.string().trim().min(1, 'Kode proyek wajib diisi.').max(40),
  name: z.string().trim().min(2, 'Nama proyek minimal 2 karakter.').max(200),
  location: optionalText(200, 'Lokasi').nullish(),
  ownerName: optionalText(200, 'Nama owner').nullish(),
  status: z.enum(PROJECT_STATUSES).optional(),
  startDate: isoDateString.nullish(),
  cashFlowStartYear: periodYearSchema,
  cashFlowStartMonth: periodMonthSchema,
  cashFlowEndYear: periodYearSchema,
  cashFlowEndMonth: periodMonthSchema,
});

const projectRoleSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.enum(SYSTEM_ROLES).nullish(),
);

const projectMemberSchema = z.object({
  userId: idString,
  projectRole: projectRoleSchema,
});

export const projectCreateSchema = projectBaseSchema
  .extend({
    contracts: z.array(contractInputSchema).min(1, 'Minimal satu kontrak harus dibuat.').max(10),
    members: z.array(projectMemberSchema).max(100).optional(),
  })
  .superRefine((value, ctx) => {
    const startIndex = value.cashFlowStartYear * 12 + value.cashFlowStartMonth;
    const endIndex = value.cashFlowEndYear * 12 + value.cashFlowEndMonth;

    if (endIndex < startIndex) {
      ctx.addIssue({
        code: 'custom',
        path: ['cashFlowEndMonth'],
        message: 'Periode akhir cash flow tidak boleh mendahului periode awal.',
      });
    }

    const mainContracts = value.contracts.filter(
      (contract) => (contract.type ?? 'UTAMA') === 'UTAMA',
    );

    if (mainContracts.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['contracts'],
        message: 'Tepat satu kontrak bertipe UTAMA wajib disertakan.',
      });
    }
  });

export type ProjectCreateInput = z.infer<typeof projectCreateSchema>;

export const projectUpdateSchema = projectBaseSchema
  .partial()
  .refine(isNonEmptyObject, 'Tidak ada perubahan proyek yang dikirim.');

export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;

export const projectMemberSchemaInput = projectMemberSchema;
export type ProjectMemberInput = z.infer<typeof projectMemberSchema>;
