import { Prisma } from "@prisma/client";
import Decimal from "decimal.js";

import { db, withTransaction, type DbClient } from "../db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import {
  assertFieldPermissions,
  authorizeProjectAccess,
  logActivity,
} from "../rbac";
import {
  decimalToMoneyString,
  decimalToString,
  omitKeys,
  pickDefined,
} from "../serializers";
import {
  formatDatabaseDate,
  toDatabaseDate,
} from "../validation/dates";
import {
  budgetItemCreateSchema,
  budgetItemUpdateSchema,
  deleteBudgetItemSchema,
  purchaseOrderUpsertSchema,
  splitPurchaseOrderSchema,
  type BudgetItemCreateInput,
  type BudgetItemUpdateInput,
  type PurchaseOrderUpsertInput,
  type SplitPurchaseOrderInput,
} from "../validation";
import {
  aggregateBudgetVsPo,
  buildReconciledPaymentTerms,
  reconcileCashOut,
  resolvePoCashOutView,
} from "../../core/engine";
import {
  getClosedPeriodKeys,
  LOCKED_PERIOD_MESSAGE,
} from "./periodLock";
import {
  isPaymentTermLocked,
  mapPaymentTermDto,
  type PaymentTermDTO,
} from "./paymentTermService";

export interface HeldSchedulesInfo {
  held: boolean;
  reason: string | null;
  unassignedAmount: string;
}

export interface PurchaseOrderDTO {
  id: string;
  budgetItemId: string;
  poNumber: string | null;
  isForecast: boolean;
  brand: string | null;
  supplierName: string | null;
  poValue: string;
  /** Penanda target material; tidak menurunkan milestone atau jadwal bayar. */
  mosTargetDate: string | null;
  /** Rencana bayar PO (1..n termin, sumber tunggal Cash Out). */
  paymentTerms: PaymentTermDTO[];
  hasPaymentTerms: boolean;
  heldSchedules: HeldSchedulesInfo;
  budget: {
    id: string;
    itemCode: string;
    description: string;
    pbBudgetValue: string;
    totalPoValue: string;
    variance: string;
    variancePercentage: string | null;
    isOverBudget: boolean;
    isFullyAllocated: boolean;
  };
  reconciliation: {
    poValue: string;
    distributedTotal: string;
    variance: string;
    isBalanced: boolean;
    scheduleCount: number;
  };
}

export interface ProcurementBudgetItemDTO {
  id: string;
  divisionId: string;
  divisionCode: string;
  divisionName: string;
  itemCode: string;
  description: string;
  specification: string | null;
  pbBudgetValue: string;
  pnValue: string | null;
  sortOrder: number;
  purchaseOrders: PurchaseOrderDTO[];
  aggregate: {
    totalPoValue: string;
    actualPoValue: string;
    forecastPoValue: string;
    variance: string;
    variancePercentage: string | null;
    isOverBudget: boolean;
    isFullyAllocated: boolean;
    poCount: number;
    actualPoCount: number;
    forecastPoCount: number;
  };
}

export interface ProcurementMatrixDTO {
  projectId: string;
  items: ProcurementBudgetItemDTO[];
  totals: {
    budgetItemCount: number;
    poCount: number;
    totalPbBudgetValue: string;
    totalPoValue: string;
    totalActualPoValue: string;
    totalForecastPoValue: string;
    totalVariance: string;
    overBudgetItemCount: number;
  };
  warnings: string[];
}

type PurchaseOrderWithSchedules = Prisma.PurchaseOrderItemGetPayload<{
  include: { paymentTerms: true };
}>;

type BudgetItemWithOrders = Prisma.MaterialBudgetItemGetPayload<{
  include: {
    division: true;
    purchaseOrders: { include: { paymentTerms: true } };
  };
}>;

function buildPurchaseOrderDto(
  po: PurchaseOrderWithSchedules,
  budget: BudgetItemWithOrders,
): PurchaseOrderDTO {
  const aggregate = aggregateBudgetVsPo({
    pbBudgetValue: budget.pbBudgetValue.toString(),
    purchaseOrders: budget.purchaseOrders.map((order) => ({
      poValue: order.poValue.toString(),
      isForecast: order.isForecast,
    })),
  });

  const paymentTerms = [...po.paymentTerms]
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map(mapPaymentTermDto);
  const hasPaymentTerms = paymentTerms.length > 0;

  const effectiveRows = resolvePoCashOutView({
    poValue: po.poValue.toString(),
    paymentTerms: po.paymentTerms.map((term) => ({
      ...term,
      plannedDate: formatDatabaseDate(term.plannedDate),
      giroDueDate: formatDatabaseDate(term.giroDueDate),
      paidDate: formatDatabaseDate(term.paidDate),
    })),
  }).rows;

  const reconciliation = reconcileCashOut({
    poValue: po.poValue.toString(),
    schedules: effectiveRows.map((row) => ({
      amount: row.amount.toString(),
    })),
  });

  const unassignedAmount = effectiveRows
    .filter((row) => row.periodYear === null || row.periodMonth === null)
    .reduce((total, row) => total.plus(row.amount), new Decimal(0));

  const heldTerm =
    hasPaymentTerms &&
    effectiveRows.some((row) => row.periodYear === null || row.periodMonth === null);

  return {
    id: po.id,
    budgetItemId: po.budgetItemId,
    poNumber: po.poNumber,
    isForecast: po.isForecast,
    brand: po.brand,
    supplierName: po.supplierName,
    poValue: decimalToMoneyString(po.poValue),
    mosTargetDate: formatDatabaseDate(po.mosTargetDate),
    paymentTerms,
    hasPaymentTerms,
    heldSchedules: {
      held: heldTerm,
      reason: heldTerm
        ? "Sebagian termin belum memiliki tanggal efektif/jatuh tempo sehingga belum masuk matriks arus kas."
        : null,
      unassignedAmount: decimalToMoneyString(unassignedAmount),
    },
    budget: {
      id: budget.id,
      itemCode: budget.itemCode,
      description: budget.description,
      pbBudgetValue: decimalToMoneyString(budget.pbBudgetValue),
      totalPoValue: decimalToMoneyString(aggregate.totalPoValue),
      variance: decimalToMoneyString(aggregate.variance),
      variancePercentage:
        aggregate.variancePercentage === null
          ? null
          : aggregate.variancePercentage.toFixed(4),
      isOverBudget: aggregate.isOverBudget,
      isFullyAllocated: aggregate.isFullyAllocated,
    },
    reconciliation: {
      poValue: decimalToMoneyString(reconciliation.poValue),
      distributedTotal: decimalToMoneyString(reconciliation.distributedTotal),
      variance: decimalToMoneyString(reconciliation.variance),
      isBalanced: reconciliation.isBalanced,
      scheduleCount: reconciliation.scheduleCount,
    },
  };
}

async function loadPurchaseOrder(
  client: DbClient,
  purchaseOrderItemId: string,
  projectId: string,
): Promise<{ po: PurchaseOrderWithSchedules; budget: BudgetItemWithOrders }> {
  const po = await client.purchaseOrderItem.findFirst({
    where: { id: purchaseOrderItemId, budgetItem: { projectId } },
    include: {
      paymentTerms: true,
    },
  });

  if (!po) {
    throw new NotFoundError("Item PO tidak ditemukan pada proyek ini.");
  }

  const budget = await client.materialBudgetItem.findUnique({
    where: { id: po.budgetItemId },
    include: {
      division: true,
      purchaseOrders: { include: { paymentTerms: true } },
    },
  });

  if (!budget) {
    throw new NotFoundError("Item anggaran dari PO tersebut tidak ditemukan.");
  }

  return { po, budget };
}

interface MutatePoOptions {
  allowCreate: boolean;
  requirePaymentTerms?: boolean;
}

async function upsertPurchaseOrderInTransaction(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    project: { id: string };
    input: PurchaseOrderUpsertInput;
    options: MutatePoOptions;
  },
): Promise<{ purchaseOrderItemId: string; created: boolean }> {
  const { userId, project, input, options } = params;

  if (input.budgetItemId === undefined && input.id === undefined) {
    throw new ValidationError(
      "Item anggaran wajib diisi untuk pembuatan PO baru.",
    );
  }

  const budgetWhere: Prisma.MaterialBudgetItemWhereInput =
    input.budgetItemId !== undefined
      ? { id: input.budgetItemId, projectId: project.id }
      : { projectId: project.id, purchaseOrders: { some: { id: input.id } } };

  const budget = await tx.materialBudgetItem.findFirst({
    where: budgetWhere,
    include: {
      division: true,
      purchaseOrders: {
        include: { paymentTerms: true },
      },
    },
  });

  if (!budget) {
    throw new NotFoundError("Item anggaran tidak ditemukan pada proyek ini.");
  }

  const existing = input.id
    ? budget.purchaseOrders.find((order) => order.id === input.id)
    : undefined;

  if (input.id && !existing) {
    throw new NotFoundError(
      "Item PO tidak ditemukan pada item anggaran tersebut.",
    );
  }

  if (!existing && !options.allowCreate) {
    throw new ForbiddenError("Anda tidak diizinkan membuat item PO baru.");
  }

  const merged = {
    poValue: input.poValue ?? existing?.poValue.toString(),
    mosTargetDate:
      input.mosTargetDate === undefined
        ? (existing?.mosTargetDate ?? null)
        : toDatabaseDate(input.mosTargetDate),
    isForecast: input.isForecast ?? existing?.isForecast ?? true,
    poNumber:
      input.poNumber === undefined
        ? (existing?.poNumber ?? null)
        : input.poNumber,
    brand: input.brand === undefined ? (existing?.brand ?? null) : input.brand,
    supplierName:
      input.supplierName === undefined
        ? (existing?.supplierName ?? null)
        : input.supplierName,
  };

  if (merged.poValue === undefined) {
    throw new ValidationError("Nilai PO wajib diisi untuk PO baru.");
  }

  const existingTerms = existing?.paymentTerms ?? [];
  const hasPaymentTerms = existingTerms.length > 0;

  if (
    hasPaymentTerms &&
    existing !== undefined &&
    new Decimal(merged.poValue).toString() !== existing.poValue.toString()
  ) {
    throw new ConflictError(
      "PO ini memakai rencana bayar/termin. Ubah Nilai PO melalui editor termin agar nominal termin ikut direkonsiliasi.",
      { purchaseOrderItemId: existing.id },
    );
  }

  if (input.paymentTerms !== undefined && existing !== undefined) {
    throw new ValidationError(
      "Gunakan editor termin untuk mengubah rencana bayar PO yang sudah tersimpan.",
    );
  }

  if (
    existing === undefined &&
    options.requirePaymentTerms &&
    (input.paymentTerms ?? []).length === 0
  ) {
    throw new ValidationError(
      "PO wajib memiliki minimal satu termin rencana bayar.",
    );
  }

  const poData = {
    poNumber: merged.poNumber,
    isForecast: merged.isForecast,
    brand: merged.brand,
    supplierName: merged.supplierName,
    poValue: merged.poValue,
    mosTargetDate: merged.mosTargetDate,
  };

  let purchaseOrderItemId: string;

  if (existing) {
    const updated = await tx.purchaseOrderItem.update({
      where: { id: existing.id },
      data: poData,
    });
    purchaseOrderItemId = updated.id;
  } else {
    const created = await tx.purchaseOrderItem.create({
      data: {
        ...poData,
        budgetItemId: budget.id,
      },
    });
    purchaseOrderItemId = created.id;
  }

  let initialTerms: ReturnType<typeof buildReconciledPaymentTerms> = [];

  if (input.paymentTerms !== undefined && input.paymentTerms.length > 0) {
    const normalized = input.paymentTerms.map((term, index) => ({
      ...term,
      sortOrder: term.sortOrder ?? index,
      status: "BELUM_BAYAR" as const,
      giroNumber: null,
      giroDueDate: null,
      paidDate: null,
    }));

    try {
      initialTerms = buildReconciledPaymentTerms(merged.poValue, normalized);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new ValidationError(`Rencana bayar tidak valid: ${error.message}`);
      }
      throw error;
    }

    for (const term of initialTerms) {
      if (term.plannedDate === null) {
        throw new ValidationError(
          `Tanggal rencana bayar termin "${term.label}" wajib diisi.`,
        );
      }
    }

    await tx.poPaymentTerm.createMany({
      data: initialTerms.map((term) => ({
        purchaseOrderItemId,
        sortOrder: term.sortOrder,
        label: term.label,
        percentage:
          term.percentage === null ? null : term.percentage.toFixed(4),
        amount: term.amount.toFixed(2),
        plannedDate: toDatabaseDate(term.plannedDate),
        paymentMethod: term.paymentMethod,
        status: term.status,
        notes: term.notes,
      })),
    });
  }

  await logActivity(
    {
      userId,
      action: existing ? "UPDATE" : "CREATE",
      entityName: "PurchaseOrderItem",
      entityId: purchaseOrderItemId,
      oldValue: existing
        ? {
            poNumber: existing.poNumber,
            isForecast: existing.isForecast,
            poValue: decimalToString(existing.poValue),
            mosTargetDate: formatDatabaseDate(existing.mosTargetDate),
            paymentTerms: existingTerms.map((term) => ({
              id: term.id,
              label: term.label,
              amount: decimalToString(term.amount),
              status: term.status,
            })),
          }
        : undefined,
      newValue: {
        budgetItemId: budget.id,
        poNumber: merged.poNumber,
        isForecast: merged.isForecast,
        poValue: merged.poValue,
        mosTargetDate: formatDatabaseDate(merged.mosTargetDate),
        paymentTerms:
          initialTerms.length > 0
            ? initialTerms.map((term) => ({
                label: term.label,
                amount: term.amount.toFixed(2),
                plannedDate: formatDatabaseDate(term.plannedDate),
              }))
            : existingTerms.map((term) => ({
                id: term.id,
                label: term.label,
                amount: decimalToString(term.amount),
                status: term.status,
              })),
      },
    },
    tx,
  );

  return { purchaseOrderItemId, created: existing === undefined };
}

export interface UpsertPurchaseOrderResult {
  purchaseOrder: PurchaseOrderDTO;
  budget: ProcurementBudgetItemDTO["aggregate"];
  heldSchedules: HeldSchedulesInfo;
  warnings: string[];
}

/** Simpan/ubah satu item PO beserta rencana bayar (transaksional). */
export async function upsertPurchaseOrderItem(
  userId: string,
  projectId: string,
  input: PurchaseOrderUpsertInput,
): Promise<UpsertPurchaseOrderResult> {
  // Tim lapangan (PIC/PM Proyek) diizinkan masuk lewat field-level guard
  // (hanya `mosTargetDate`), sedangkan PURCHASING/ADMIN mengelola seluruh
  // atribut pengadaan dan rencana bayar.
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "PURCHASING", "PIC_PROYEK", "PM_PROYEK"],
    { mode: "write" },
  );
  const parsed = purchaseOrderUpsertSchema.parse(input);

  assertFieldPermissions(
    access.effectiveRole,
    "PurchaseOrderItem",
    omitKeys(pickDefined(parsed), ["id", "budgetItemId", "paymentTerms"]),
    parsed.id ? "UPDATE" : "CREATE",
  );

  for (const term of parsed.paymentTerms ?? []) {
    assertFieldPermissions(
      access.effectiveRole,
      "PoPaymentTerm",
      pickDefined({
        label: term.label,
        sortOrder: term.sortOrder,
        percentage: term.percentage,
        amount: term.amount,
        plannedDate: term.plannedDate,
        paymentMethod: term.paymentMethod,
        notes: term.notes,
      }),
      "CREATE",
    );
  }

  const purchaseOrderItemId = await withTransaction(async (tx) =>
    upsertPurchaseOrderInTransaction(tx, {
      userId,
      project: access.project,
      input: parsed,
      options: { allowCreate: true, requirePaymentTerms: true },
    }),
  );

  const { po, budget } = await loadPurchaseOrder(
    db,
    purchaseOrderItemId.purchaseOrderItemId,
    projectId,
  );
  const dto = buildPurchaseOrderDto(po, budget);
  const warnings: string[] = [];

  if (dto.budget.isOverBudget) {
    warnings.push(
      `Nilai PO melebihi anggaran PB sebesar Rp ${dto.budget.variance.replace("-", "")}.`,
    );
  }

  if (dto.heldSchedules.held) {
    warnings.push(
      "Sebagian termin belum memiliki tanggal efektif/jatuh tempo sehingga belum masuk matriks arus kas.",
    );
  }

  return {
    purchaseOrder: dto,
    budget: budgetItemAggregate(budget),
    heldSchedules: dto.heldSchedules,
    warnings,
  };
}

function budgetItemAggregate(
  budget: BudgetItemWithOrders,
): ProcurementBudgetItemDTO["aggregate"] {
  const aggregate = aggregateBudgetVsPo({
    pbBudgetValue: budget.pbBudgetValue.toString(),
    purchaseOrders: budget.purchaseOrders.map((order) => ({
      poValue: order.poValue.toString(),
      isForecast: order.isForecast,
    })),
  });

  return {
    totalPoValue: decimalToMoneyString(aggregate.totalPoValue),
    actualPoValue: decimalToMoneyString(aggregate.actualPoValue),
    forecastPoValue: decimalToMoneyString(aggregate.forecastPoValue),
    variance: decimalToMoneyString(aggregate.variance),
    variancePercentage:
      aggregate.variancePercentage === null
        ? null
        : aggregate.variancePercentage.toFixed(4),
    isOverBudget: aggregate.isOverBudget,
    isFullyAllocated: aggregate.isFullyAllocated,
    poCount: aggregate.poCount,
    actualPoCount: aggregate.actualPoCount,
    forecastPoCount: aggregate.forecastPoCount,
  };
}

/** Simpan beberapa PO sekaligus untuk satu item anggaran (Split PO) secara atomik. */
export async function upsertSplitPurchaseOrder(
  userId: string,
  projectId: string,
  input: SplitPurchaseOrderInput,
): Promise<{
  purchaseOrders: PurchaseOrderDTO[];
  budget: ProcurementBudgetItemDTO["aggregate"];
}> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "PURCHASING"],
    {
      mode: "write",
    },
  );
  const parsed = splitPurchaseOrderSchema.parse(input);

  for (const order of parsed.purchaseOrders) {
    assertFieldPermissions(
      access.effectiveRole,
      "PurchaseOrderItem",
      omitKeys(pickDefined(order), ["budgetItemId"]),
      "CREATE",
    );
  }

  await withTransaction(async (tx) => {
    for (const order of parsed.purchaseOrders) {
      await upsertPurchaseOrderInTransaction(tx, {
        userId,
        project: access.project,
        input: { ...order, budgetItemId: parsed.budgetItemId },
        options: { allowCreate: true },
      });
    }
  });

  const budget = await db.materialBudgetItem.findFirst({
    where: { id: parsed.budgetItemId, projectId },
    include: {
      division: true,
      purchaseOrders: { include: { paymentTerms: true } },
    },
  });

  if (!budget) {
    throw new NotFoundError("Item anggaran tidak ditemukan pada proyek ini.");
  }

  return {
    purchaseOrders: budget.purchaseOrders.map((po) =>
      buildPurchaseOrderDto(po, budget),
    ),
    budget: budgetItemAggregate(budget),
  };
}

export async function deletePurchaseOrderItem(
  userId: string,
  projectId: string,
  purchaseOrderItemId: string,
): Promise<void> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "PURCHASING"],
    {
      mode: "write",
    },
  );

  assertFieldPermissions(
    access.effectiveRole,
    "PurchaseOrderItem",
    {},
    "DELETE",
  );

  const { po } = await loadPurchaseOrder(db, purchaseOrderItemId, projectId);
  const closedPeriodKeys = await getClosedPeriodKeys(projectId);

  if (po.paymentTerms.some((term) => isPaymentTermLocked(term, closedPeriodKeys))) {
    throw new ConflictError(LOCKED_PERIOD_MESSAGE, {
      purchaseOrderItemId: po.id,
    });
  }

  if (po.paymentTerms.some((term) => term.status !== "BELUM_BAYAR")) {
    throw new ConflictError(
      "PO ini memiliki termin yang sudah diproses pembayarannya sehingga tidak dapat dihapus.",
      { purchaseOrderItemId: po.id },
    );
  }

  await withTransaction(async (tx) => {
    await tx.purchaseOrderItem.delete({ where: { id: purchaseOrderItemId } });

    await logActivity(
      {
        userId,
        action: "DELETE",
        entityName: "PurchaseOrderItem",
        entityId: purchaseOrderItemId,
        oldValue: {
          budgetItemId: po.budgetItemId,
          poNumber: po.poNumber,
          isForecast: po.isForecast,
          poValue: decimalToString(po.poValue),
          paymentTerms: po.paymentTerms.map((term) => ({
            id: term.id,
            label: term.label,
            amount: decimalToString(term.amount),
            status: term.status,
          })),
        },
      },
      tx,
    );
  });
}

/** Matriks anggaran PB vs PO (Split PO dihitung sekali per item anggaran). */
export async function listProcurementMatrix(
  userId: string,
  projectId: string,
): Promise<ProcurementMatrixDTO> {
  await authorizeProjectAccess(userId, projectId, undefined, { mode: "read" });

  const budgets = await db.materialBudgetItem.findMany({
    where: { projectId },
    orderBy: [
      { division: { sortOrder: "asc" } },
      { sortOrder: "asc" },
      { itemCode: "asc" },
    ],
    include: {
      division: true,
      purchaseOrders: { include: { paymentTerms: true } },
    },
  });

  const items: ProcurementBudgetItemDTO[] = budgets.map((budget) => ({
    id: budget.id,
    divisionId: budget.divisionId,
    divisionCode: budget.division.code,
    divisionName: budget.division.name,
    itemCode: budget.itemCode,
    description: budget.description,
    specification: budget.specification,
    pbBudgetValue: decimalToMoneyString(budget.pbBudgetValue),
    pnValue:
      budget.pnValue === null ? null : decimalToMoneyString(budget.pnValue),
    sortOrder: budget.sortOrder,
    purchaseOrders: budget.purchaseOrders.map((po) =>
      buildPurchaseOrderDto(po, budget),
    ),
    aggregate: budgetItemAggregate(budget),
  }));

  const totals = items.reduce(
    (accumulator, item) => ({
      budgetItemCount: accumulator.budgetItemCount + 1,
      poCount: accumulator.poCount + item.aggregate.poCount,
      totalPbBudgetValue: accumulator.totalPbBudgetValue.plus(
        item.pbBudgetValue,
      ),
      totalPoValue: accumulator.totalPoValue.plus(item.aggregate.totalPoValue),
      totalActualPoValue: accumulator.totalActualPoValue.plus(
        item.aggregate.actualPoValue,
      ),
      totalForecastPoValue: accumulator.totalForecastPoValue.plus(
        item.aggregate.forecastPoValue,
      ),
      totalVariance: accumulator.totalVariance.plus(item.aggregate.variance),
      overBudgetItemCount:
        accumulator.overBudgetItemCount + (item.aggregate.isOverBudget ? 1 : 0),
    }),
    {
      budgetItemCount: 0,
      poCount: 0,
      totalPbBudgetValue: new Decimal(0),
      totalPoValue: new Decimal(0),
      totalActualPoValue: new Decimal(0),
      totalForecastPoValue: new Decimal(0),
      totalVariance: new Decimal(0),
      overBudgetItemCount: 0,
    },
  );

  const warnings: string[] = [];

  for (const item of items) {
    if (item.aggregate.poCount === 0) {
      warnings.push(`Item ${item.itemCode} belum memiliki PO.`);
    }

    if (item.aggregate.isOverBudget) {
      warnings.push(`Item ${item.itemCode} melebihi anggaran PB.`);
    }
  }

  return {
    projectId,
    items,
    totals: {
      budgetItemCount: totals.budgetItemCount,
      poCount: totals.poCount,
      totalPbBudgetValue: decimalToMoneyString(totals.totalPbBudgetValue),
      totalPoValue: decimalToMoneyString(totals.totalPoValue),
      totalActualPoValue: decimalToMoneyString(totals.totalActualPoValue),
      totalForecastPoValue: decimalToMoneyString(totals.totalForecastPoValue),
      totalVariance: decimalToMoneyString(totals.totalVariance),
      overBudgetItemCount: totals.overBudgetItemCount,
    },
    warnings,
  };
}

export async function createBudgetItem(
  userId: string,
  projectId: string,
  input: BudgetItemCreateInput,
): Promise<ProcurementBudgetItemDTO> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "PURCHASING"],
    {
      mode: "write",
    },
  );
  const parsed = budgetItemCreateSchema.parse(input);

  assertFieldPermissions(
    access.effectiveRole,
    "MaterialBudgetItem",
    pickDefined(parsed),
    "CREATE",
  );

  const division = await db.division.findFirst({
    where: { id: parsed.divisionId, projectId },
  });

  if (!division) {
    throw new NotFoundError("Divisi tidak ditemukan pada proyek ini.");
  }

  const duplicate = await db.materialBudgetItem.findFirst({
    where: { projectId, itemCode: parsed.itemCode },
  });

  if (duplicate) {
    throw new ConflictError(
      `Kode item "${parsed.itemCode}" sudah digunakan pada proyek ini.`,
    );
  }

  const created = await withTransaction(async (tx) => {
    const item = await tx.materialBudgetItem.create({
      data: {
        projectId,
        divisionId: parsed.divisionId,
        itemCode: parsed.itemCode,
        description: parsed.description,
        specification: parsed.specification ?? null,
        pbBudgetValue: parsed.pbBudgetValue,
        pnValue: parsed.pnValue ?? null,
        sortOrder: parsed.sortOrder ?? 0,
      },
    });

    await logActivity(
      {
        userId,
        action: "CREATE",
        entityName: "MaterialBudgetItem",
        entityId: item.id,
        newValue: {
          projectId,
          divisionId: item.divisionId,
          itemCode: item.itemCode,
          description: item.description,
          pbBudgetValue: decimalToString(item.pbBudgetValue),
        },
      },
      tx,
    );

    return item;
  });

  const budget = await db.materialBudgetItem.findUnique({
    where: { id: created.id },
    include: {
      division: true,
      purchaseOrders: { include: { paymentTerms: true } },
    },
  });

  if (!budget) {
    throw new NotFoundError("Item anggaran gagal dimuat setelah dibuat.");
  }

  return {
    id: budget.id,
    divisionId: budget.divisionId,
    divisionCode: budget.division.code,
    divisionName: budget.division.name,
    itemCode: budget.itemCode,
    description: budget.description,
    specification: budget.specification,
    pbBudgetValue: decimalToMoneyString(budget.pbBudgetValue),
    pnValue:
      budget.pnValue === null ? null : decimalToMoneyString(budget.pnValue),
    sortOrder: budget.sortOrder,
    purchaseOrders: [],
    aggregate: budgetItemAggregate(budget),
  };
}

export async function updateBudgetItem(
  userId: string,
  projectId: string,
  budgetItemId: string,
  input: BudgetItemUpdateInput,
): Promise<ProcurementBudgetItemDTO> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "PURCHASING"],
    {
      mode: "write",
    },
  );
  const parsed = budgetItemUpdateSchema.parse(input);

  assertFieldPermissions(
    access.effectiveRole,
    "MaterialBudgetItem",
    pickDefined(parsed),
    "UPDATE",
  );

  const existing = await db.materialBudgetItem.findFirst({
    where: { id: budgetItemId, projectId },
  });

  if (!existing) {
    throw new NotFoundError("Item anggaran tidak ditemukan pada proyek ini.");
  }

  if (parsed.divisionId !== undefined) {
    const division = await db.division.findFirst({
      where: { id: parsed.divisionId, projectId },
    });

    if (!division) {
      throw new NotFoundError("Divisi tidak ditemukan pada proyek ini.");
    }
  }

  if (parsed.itemCode !== undefined && parsed.itemCode !== existing.itemCode) {
    const duplicate = await db.materialBudgetItem.findFirst({
      where: {
        projectId,
        itemCode: parsed.itemCode,
        NOT: { id: budgetItemId },
      },
    });

    if (duplicate) {
      throw new ConflictError(
        `Kode item "${parsed.itemCode}" sudah digunakan pada proyek ini.`,
      );
    }
  }

  await withTransaction(async (tx) => {
    const updated = await tx.materialBudgetItem.update({
      where: { id: budgetItemId },
      data: {
        ...(parsed.divisionId === undefined
          ? {}
          : { divisionId: parsed.divisionId }),
        ...(parsed.itemCode === undefined ? {} : { itemCode: parsed.itemCode }),
        ...(parsed.description === undefined
          ? {}
          : { description: parsed.description }),
        ...(parsed.specification === undefined
          ? {}
          : { specification: parsed.specification }),
        ...(parsed.pbBudgetValue === undefined
          ? {}
          : { pbBudgetValue: parsed.pbBudgetValue }),
        ...(parsed.pnValue === undefined ? {} : { pnValue: parsed.pnValue }),
        ...(parsed.sortOrder === undefined
          ? {}
          : { sortOrder: parsed.sortOrder }),
      },
    });

    await logActivity(
      {
        userId,
        action: "UPDATE",
        entityName: "MaterialBudgetItem",
        entityId: budgetItemId,
        oldValue: {
          itemCode: existing.itemCode,
          description: existing.description,
          specification: existing.specification,
          pbBudgetValue: decimalToString(existing.pbBudgetValue),
          pnValue:
            existing.pnValue === null
              ? null
              : decimalToString(existing.pnValue),
        },
        newValue: {
          itemCode: updated.itemCode,
          description: updated.description,
          specification: updated.specification,
          pbBudgetValue: decimalToString(updated.pbBudgetValue),
          pnValue:
            updated.pnValue === null ? null : decimalToString(updated.pnValue),
        },
      },
      tx,
    );
  });

  const budget = await db.materialBudgetItem.findUnique({
    where: { id: budgetItemId },
    include: {
      division: true,
      purchaseOrders: { include: { paymentTerms: true } },
    },
  });

  if (!budget) {
    throw new NotFoundError(
      "Item anggaran tidak ditemukan setelah diperbarui.",
    );
  }

  return {
    id: budget.id,
    divisionId: budget.divisionId,
    divisionCode: budget.division.code,
    divisionName: budget.division.name,
    itemCode: budget.itemCode,
    description: budget.description,
    specification: budget.specification,
    pbBudgetValue: decimalToMoneyString(budget.pbBudgetValue),
    pnValue:
      budget.pnValue === null ? null : decimalToMoneyString(budget.pnValue),
    sortOrder: budget.sortOrder,
    purchaseOrders: budget.purchaseOrders.map((po) =>
      buildPurchaseOrderDto(po, budget),
    ),
    aggregate: budgetItemAggregate(budget),
  };
}

export async function deleteBudgetItem(
  userId: string,
  projectId: string,
  budgetItemId: string,
  input: unknown = {},
): Promise<void> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "PURCHASING"],
    {
      mode: "write",
    },
  );
  const parsed = deleteBudgetItemSchema.parse(input);

  assertFieldPermissions(
    access.effectiveRole,
    "MaterialBudgetItem",
    {},
    "DELETE",
  );

  const existing = await db.materialBudgetItem.findFirst({
    where: { id: budgetItemId, projectId },
    include: {
      purchaseOrders: { include: { paymentTerms: true } },
    },
  });

  if (!existing) {
    throw new NotFoundError("Item anggaran tidak ditemukan pada proyek ini.");
  }

  const purchaseOrderCount = existing.purchaseOrders.length;

  if (purchaseOrderCount > 0 && parsed.cascade !== true) {
    throw new ConflictError(
      `Item anggaran masih memiliki ${purchaseOrderCount} PO. Kirim cascade=true untuk menghapus beserta PO dan jadwalnya.`,
      { purchaseOrderCount },
    );
  }

  const closedPeriodKeys = await getClosedPeriodKeys(projectId);
  const hasLockedTerm = existing.purchaseOrders.some((order) =>
    order.paymentTerms.some((term) =>
      isPaymentTermLocked(term, closedPeriodKeys),
    ),
  );

  if (hasLockedTerm) {
    throw new ConflictError(LOCKED_PERIOD_MESSAGE, { budgetItemId });
  }

  await withTransaction(async (tx) => {
    await tx.materialBudgetItem.delete({ where: { id: budgetItemId } });

    await logActivity(
      {
        userId,
        action: "DELETE",
        entityName: "MaterialBudgetItem",
        entityId: budgetItemId,
        oldValue: {
          projectId,
          itemCode: existing.itemCode,
          description: existing.description,
          pbBudgetValue: decimalToString(existing.pbBudgetValue),
          purchaseOrderCount,
        },
      },
      tx,
    );
  });
}


