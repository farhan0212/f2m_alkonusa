import { SystemRole } from '@prisma/client';

export const AUDIT_ENTITIES = [
  'Project',
  'Contract',
  'Division',
  'MaterialBudgetItem',
  'PurchaseOrderItem',
  'PoPaymentTerm',
  'CashOutSchedule',
  'MonthlyProgressPlan',
  'MonthlyProgressRealization',
  'ContractBilling',
  'PeriodSnapshot',
  'PeriodReopen',
  'ProjectMember',
  'User',
] as const;

export type AuditEntity = (typeof AUDIT_ENTITIES)[number];

export type PermissionAction = 'CREATE' | 'UPDATE' | 'DELETE';

/**
 * Field bisnis yang boleh ditulis per entitas.
 * Field di luar daftar ini (ID, FK, timestamp, nilai terhitung) selalu ditolak.
 */
export const ENTITY_FIELDS: Readonly<Record<AuditEntity, readonly string[]>> = Object.freeze({
  Project: [
    'code',
    'name',
    'location',
    'ownerName',
    'status',
    'startDate',
    'cashFlowStartYear',
    'cashFlowStartMonth',
    'cashFlowEndYear',
    'cashFlowEndMonth',
  ],
  Contract: [
    'type',
    'name',
    'contractValue',
    'dpPercentage',
    'retentionPercentage',
    'dpPaymentYear',
    'dpPaymentMonth',
    'signedDate',
    'sortOrder',
    'billingMethod',
    'billingTopDays',
    'retentionPeriodMonths',
  ],
  Division: ['code', 'name', 'sortOrder'],
  MaterialBudgetItem: [
    'divisionId',
    'itemCode',
    'description',
    'specification',
    'pbBudgetValue',
    'pnValue',
    'sortOrder',
  ],
  PurchaseOrderItem: [
    'poNumber',
    'isForecast',
    'brand',
    'supplierName',
    'poValue',
    'mosTargetDate',
  ],
  CashOutSchedule: ['isPaid'],
  PoPaymentTerm: [
    'label',
    'sortOrder',
    'percentage',
    'amount',
    'plannedDate',
    'paymentMethod',
    'status',
    'giroNumber',
    'giroDueDate',
    'paidDate',
    'notes',
  ],
  MonthlyProgressPlan: ['periodYear', 'periodMonth', 'cumulativeProgress'],
  MonthlyProgressRealization: ['periodYear', 'periodMonth', 'cumulativeProgress'],
  ContractBilling: [
    'periodYear',
    'periodMonth',
    'invoiceNumber',
    'submittedDate',
    'dueDate',
    'paidDate',
    'amountNetto',
    'billedProgressPct',
    'status',
    'notes',
  ],
  PeriodSnapshot: ['snapshotName', 'periodYear', 'periodMonth'],
  PeriodReopen: [],
  ProjectMember: ['userId', 'projectRole'],
  User: ['username', 'email', 'name', 'role', 'isActive', 'passwordHash'],
});

/**
 * Field sistem/nilai terhitung: tidak pernah boleh dikirim pengguna.
 *
 * Daftar ini berlaku GLOBAL lintas entity dan diperiksa sebelum policy role,
 * jadi jangan masukkan field yang sah untuk entity lain. Contohnya `amount`
 * (sah untuk `PoPaymentTerm`) dan `dueDate` (sah untuk `ContractBilling`):
 * penolakan untuk `CashOutSchedule` tetap terjadi karena `ENTITY_FIELDS`
 * entity tersebut hanya mengizinkan `isPaid`. Test invarian di
 * `permissions.test.ts` menjaga aturan ini.
 */
export const SYSTEM_MANAGED_FIELDS: readonly string[] = Object.freeze([
  'id',
  'createdAt',
  'updatedAt',
  'projectId',
  'contractId',
  'budgetItemId',
  'purchaseOrderItemId',
  'createdById',
  'payloadJson',
  'paidAt',
  'paymentType',
  'periodYear_schedule',
]);

type EntityPolicy = 'all' | readonly string[];

const ALL_ACTIONS: readonly PermissionAction[] = ['CREATE', 'UPDATE', 'DELETE'];

function adminPolicy(): Readonly<Record<AuditEntity, EntityPolicy>> {
  return Object.fromEntries(AUDIT_ENTITIES.map((entity) => [entity, 'all'])) as Record<
    AuditEntity,
    EntityPolicy
  >;
}

function adminActions(): Readonly<Record<AuditEntity, readonly PermissionAction[]>> {
  return Object.fromEntries(AUDIT_ENTITIES.map((entity) => [entity, ALL_ACTIONS])) as Record<
    AuditEntity,
    readonly PermissionAction[]
  >;
}

/**
 * Tim lapangan dipecah menjadi PIC Proyek dan PM Proyek. Untuk saat ini
 * kebijakan keduanya identik (setara LAPANGAN sebelumnya); pisahkan konstanta
 * ini saat hak akses masing-masing role ditetapkan.
 */
const FIELD_TEAM_FIELD_POLICY = Object.freeze({
  PurchaseOrderItem: ['mosTargetDate'],
});

/** Kebijakan field yang boleh ditulis per role. */
export const ROLE_FIELD_POLICIES: Readonly<Record<SystemRole, Readonly<Record<string, EntityPolicy>>>> =
  Object.freeze({
    [SystemRole.ADMIN]: adminPolicy(),
    [SystemRole.DIREKSI]: Object.freeze({}),
    [SystemRole.PIC_PROYEK]: FIELD_TEAM_FIELD_POLICY,
    [SystemRole.PM_PROYEK]: FIELD_TEAM_FIELD_POLICY,
    [SystemRole.PURCHASING]: Object.freeze({
      MaterialBudgetItem: [
        'divisionId',
        'itemCode',
        'description',
        'specification',
        'pbBudgetValue',
        'pnValue',
        'sortOrder',
      ],
      PurchaseOrderItem: [
        'poNumber',
        'isForecast',
        'brand',
        'supplierName',
        'poValue',
      ],
      PoPaymentTerm: [
        'label',
        'sortOrder',
        'percentage',
        'amount',
        'plannedDate',
        'paymentMethod',
        'notes',
      ],
    }),
    [SystemRole.KEUANGAN]: Object.freeze({
      MonthlyProgressPlan: ['periodYear', 'periodMonth', 'cumulativeProgress'],
      MonthlyProgressRealization: ['periodYear', 'periodMonth', 'cumulativeProgress'],
      ContractBilling: [
        'periodYear',
        'periodMonth',
        'invoiceNumber',
        'submittedDate',
        'dueDate',
        'paidDate',
        'amountNetto',
        'billedProgressPct',
        'status',
        'notes',
      ],
      CashOutSchedule: ['isPaid'],
      PoPaymentTerm: [
        'status',
        'paymentMethod',
        'giroNumber',
        'giroDueDate',
        'paidDate',
        'notes',
      ],
      PeriodSnapshot: ['snapshotName', 'periodYear', 'periodMonth'],
    }),
  });

function typeSafeActions(...values: PermissionAction[]): readonly PermissionAction[] {
  return values;
}

/** Aksi tim lapangan sementara: sama untuk PIC Proyek dan PM Proyek. */
const FIELD_TEAM_ACTION_POLICY = Object.freeze({
  PurchaseOrderItem: typeSafeActions('UPDATE'),
});

/** Aksi (CREATE/UPDATE/DELETE) yang diizinkan per role per entitas. */
export const ROLE_ACTION_POLICIES: Readonly<
  Record<SystemRole, Readonly<Record<string, readonly PermissionAction[]>>>
> = Object.freeze({
  [SystemRole.ADMIN]: adminActions(),
  [SystemRole.DIREKSI]: Object.freeze({}),
  [SystemRole.PIC_PROYEK]: FIELD_TEAM_ACTION_POLICY,
  [SystemRole.PM_PROYEK]: FIELD_TEAM_ACTION_POLICY,
  [SystemRole.PURCHASING]: Object.freeze({
    MaterialBudgetItem: typeSafeActions('CREATE', 'UPDATE', 'DELETE'),
    PurchaseOrderItem: typeSafeActions('CREATE', 'UPDATE', 'DELETE'),
    PoPaymentTerm: typeSafeActions('CREATE', 'UPDATE', 'DELETE'),
  }),
  [SystemRole.KEUANGAN]: Object.freeze({
    MonthlyProgressPlan: typeSafeActions('CREATE', 'UPDATE', 'DELETE'),
    MonthlyProgressRealization: typeSafeActions('CREATE', 'UPDATE', 'DELETE'),
    ContractBilling: typeSafeActions('CREATE', 'UPDATE'),
    CashOutSchedule: typeSafeActions('UPDATE'),
    PoPaymentTerm: typeSafeActions('UPDATE'),
    // Snapshot periode bersifat immutable: tidak ada edit/hapus untuk role mana pun.
    PeriodSnapshot: typeSafeActions('CREATE'),
  }),
});

/** Role yang boleh membaca seluruh proyek tanpa keanggotaan. */
export const GLOBAL_READ_ROLES: readonly SystemRole[] = [SystemRole.ADMIN, SystemRole.DIREKSI];

export const PROJECT_MANAGEMENT_ROLES: readonly SystemRole[] = [
  SystemRole.ADMIN,
  SystemRole.PURCHASING,
];

export const FINANCE_ROLES: readonly SystemRole[] = [SystemRole.ADMIN, SystemRole.KEUANGAN];
