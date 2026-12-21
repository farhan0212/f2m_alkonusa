import { Prisma } from '@prisma/client';

import {
  compareFinancePoRows,
  compareFinancePoTermRows,
  daysBetweenDateOnly,
  formatDateOnly,
  resolvePoCashOutView,
  summarizeFinancePo,
  summarizeFinancePoKpis,
  summarizeFinancePoTermKpis,
  type FinancePoKpiSummary,
  type FinancePoStatus,
  type FinancePoTermDisplayStatus,
  type PoCashOutRowView,
} from '../../core/engine';
import { FINANCE_PO_ROLES } from '../../lib/roles';
import { db } from '../db';
import { authorizeGlobalAccess } from '../rbac';
import { formatDatabaseDate } from '../validation/dates';
import {
  FINANCE_PO_FILTER_STATUSES,
  FINANCE_PO_METHOD_FILTERS,
  FINANCE_PO_VIEWS,
  financePoQuerySchema,
  type FinancePoQueryInput,
} from '../validation';
import type { AuthUser } from '../auth';
import { computeClosedPeriodKeys, isPeriodClosed } from './periodLock';

export interface FinancePoRowDTO {
  id: string;
  poNumber: string | null;
  isForecast: boolean;
  projectId: string;
  projectCode: string;
  projectName: string;
  projectStatus: string;
  vendor: string | null;
  brand: string | null;
  budgetItemCode: string;
  budgetItemDescription: string;
  poValue: string;
  paidAmount: string;
  remainingAmount: string;
  giroOutstandingAmount: string;
  nextDueDate: string | null;
  nextDuePaymentType: 'DP' | 'PELUNASAN' | null;
  nextDueLabel: string | null;
  daysUntilDue: number | null;
  dueSoonOrOverdueAmount: string;
  status: FinancePoStatus;
  paymentTermsCount: number;
}

export interface FinancePoTermRowDTO {
  id: string;
  termId: string | null;
  scheduleId: string | null;
  source: 'TERM' | 'SCHEDULE';
  projectId: string;
  projectCode: string;
  projectName: string;
  projectStatus: string;
  purchaseOrderItemId: string;
  poNumber: string | null;
  isForecast: boolean;
  vendor: string | null;
  brand: string | null;
  label: string;
  paymentMethod: string | null;
  status: string;
  displayStatus: FinancePoTermDisplayStatus;
  amount: string;
  plannedDate: string | null;
  paidDate: string | null;
  giroNumber: string | null;
  giroDueDate: string | null;
  effectiveDate: string | null;
  daysUntilDue: number | null;
  isLocked: boolean;
  notes: string | null;
}

export interface FinancePoFilterOptionsDTO {
  projects: Array<{ id: string; code: string; name: string }>;
  vendors: string[];
  statuses: readonly string[];
  methods: readonly string[];
  views: readonly string[];
}

export interface FinancePoPaginationDTO {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface FinancePoDatasetDTO {
  view: 'po' | 'termin';
  rows: FinancePoRowDTO[];
  terms: FinancePoTermRowDTO[];
  kpis: FinancePoKpiSummary;
  filters: FinancePoFilterOptionsDTO;
  today: string;
}

export interface FinancePoPageDTO extends FinancePoDatasetDTO {
  pagination: FinancePoPaginationDTO;
  generatedAt: string;
}

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Tanggal hari ini menurut kalender WIB dalam format `YYYY-MM-DD`. */
export function todayWibDateOnly(now: Date = new Date()): string {
  return WIB_DATE_FORMATTER.format(now);
}

function contains(value: string): { contains: string; mode: 'insensitive' } {
  return { contains: value, mode: 'insensitive' };
}

/**
 * Scope proyek yang boleh dibaca: ADMIN/DIREKSI seluruh proyek, role lain
 * hanya proyek tempat ia terdaftar sebagai `ProjectMember`.
 */
async function accessibleProjectWhere(user: AuthUser): Promise<Prisma.ProjectWhereInput> {
  if (user.role === 'ADMIN' || user.role === 'DIREKSI') {
    return {};
  }

  const memberships = await db.projectMember.findMany({
    where: { userId: user.id },
    select: { projectId: true },
  });

  return { id: { in: memberships.map((member) => member.projectId) } };
}

function termStatusDisplay(
  row: PoCashOutRowView,
  effectiveDate: string | null,
  today: string,
): FinancePoTermDisplayStatus {
  if (row.status === 'LUNAS') {
    return 'LUNAS';
  }

  if (row.status === 'GIRO_BEREDAR') {
    return 'GIRO_BEREDAR';
  }

  return effectiveDate !== null && effectiveDate < today ? 'OVERDUE' : 'BELUM_BAYAR';
}

async function collectFinancePoDataset(
  user: AuthUser,
  query: FinancePoQueryInput,
): Promise<FinancePoDatasetDTO> {
  const today = todayWibDateOnly();
  const projectWhere = await accessibleProjectWhere(user);

  const budgetWhere: Prisma.MaterialBudgetItemWhereInput = { project: projectWhere };

  if (query.projectId) {
    budgetWhere.projectId = query.projectId;
  }

  const orderWhere: Prisma.PurchaseOrderItemWhereInput = { budgetItem: budgetWhere };

  if (query.vendor) {
    orderWhere.supplierName = contains(query.vendor);
  }

  if (query.q) {
    orderWhere.OR = [
      { poNumber: contains(query.q) },
      { supplierName: contains(query.q) },
      { brand: contains(query.q) },
      { budgetItem: { description: contains(query.q) } },
      { budgetItem: { itemCode: contains(query.q) } },
      { budgetItem: { project: { name: contains(query.q) } } },
      { budgetItem: { project: { code: contains(query.q) } } },
      {
        paymentTerms: {
          some: {
            OR: [{ giroNumber: contains(query.q) }, { label: contains(query.q) }],
          },
        },
      },
    ];
  }

  const [orders, projects, vendorRows, snapshots, reopens] = await Promise.all([
    db.purchaseOrderItem.findMany({
      where: orderWhere,
      include: {
        budgetItem: {
          select: {
            id: true,
            itemCode: true,
            description: true,
            project: { select: { id: true, code: true, name: true, status: true } },
          },
        },
        paymentTerms: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
    }),
    db.project.findMany({
      where: projectWhere,
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    db.purchaseOrderItem.findMany({
      where: {
        budgetItem: { project: projectWhere },
        supplierName: { not: null },
      },
      select: { supplierName: true },
      distinct: ['supplierName'],
      orderBy: { supplierName: 'asc' },
    }),
    db.periodSnapshot.findMany({
      where: { project: projectWhere },
      select: { projectId: true, periodYear: true, periodMonth: true, createdAt: true },
    }),
    db.periodReopen.findMany({
      where: { project: projectWhere },
      select: { projectId: true, periodYear: true, periodMonth: true, reopenedAt: true },
    }),
  ]);

  // Kunci periode tertutup per proyek untuk menandai termin terkunci (Snapshot).
  const snapshotsByProject = new Map<string, typeof snapshots>();
  const reopensByProject = new Map<string, typeof reopens>();

  for (const snapshot of snapshots) {
    const list = snapshotsByProject.get(snapshot.projectId) ?? [];
    list.push(snapshot);
    snapshotsByProject.set(snapshot.projectId, list);
  }

  for (const reopen of reopens) {
    const list = reopensByProject.get(reopen.projectId) ?? [];
    list.push(reopen);
    reopensByProject.set(reopen.projectId, list);
  }

  const closedByProject = new Map<string, Set<string>>();

  function closedKeysFor(projectId: string): Set<string> {
    const cached = closedByProject.get(projectId);

    if (cached) {
      return cached;
    }

    const computed = computeClosedPeriodKeys(
      (snapshotsByProject.get(projectId) ?? []).map((snapshot) => ({
        periodYear: snapshot.periodYear,
        periodMonth: snapshot.periodMonth,
        at: snapshot.createdAt,
      })),
      (reopensByProject.get(projectId) ?? []).map((reopen) => ({
        periodYear: reopen.periodYear,
        periodMonth: reopen.periodMonth,
        at: reopen.reopenedAt,
      })),
    );
    closedByProject.set(projectId, computed);

    return computed;
  }

  const allRows: Array<{ row: FinancePoRowDTO; matchesTermFilters: boolean }> = [];
  const allTerms: FinancePoTermRowDTO[] = [];

  for (const order of orders) {
    const project = order.budgetItem.project;
    const closedKeys = closedKeysFor(project.id);

    const view = resolvePoCashOutView({
      poValue: order.poValue.toString(),
      paymentTerms: order.paymentTerms.map((term) => ({
        ...term,
        plannedDate: formatDatabaseDate(term.plannedDate),
        giroDueDate: formatDatabaseDate(term.giroDueDate),
        paidDate: formatDatabaseDate(term.paidDate),
      })),
    });

    const termRows: FinancePoTermRowDTO[] = view.rows.map((row, index) => {
      const effectiveDate =
        row.effectiveDate === null ? null : formatDateOnly(row.effectiveDate);
      const displayStatus = termStatusDisplay(row, effectiveDate, today);
      const daysUntilDue =
        effectiveDate === null ? null : daysBetweenDateOnly(today, effectiveDate);
      const isLocked =
        row.isPaid &&
        row.periodYear !== null &&
        row.periodMonth !== null &&
        (isPeriodClosed(row.periodYear, row.periodMonth, closedKeys) ||
          (effectiveDate !== null && isPeriodClosed(...periodFromIso(effectiveDate), closedKeys)));

      return {
        id: `${order.id}:${row.termId ?? row.scheduleId ?? `row-${index}`}`,
        termId: row.termId,
        scheduleId: row.scheduleId,
        source: row.source,
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        projectStatus: project.status,
        purchaseOrderItemId: order.id,
        poNumber: order.poNumber,
        isForecast: order.isForecast,
        vendor: order.supplierName,
        brand: order.brand,
        label: row.label,
        paymentMethod: row.paymentMethod,
        status: row.status,
        displayStatus,
        amount: row.amount.toFixed(2),
        plannedDate: row.plannedDate === null ? null : formatDateOnly(row.plannedDate),
        paidDate: row.paidDate === null ? null : formatDateOnly(row.paidDate),
        giroNumber: row.giroNumber,
        giroDueDate: row.giroDueDate === null ? null : formatDateOnly(row.giroDueDate),
        effectiveDate,
        daysUntilDue,
        isLocked,
        notes: row.notes,
      };
    });

    allTerms.push(...termRows);

    const summary = summarizeFinancePo(
      {
        poValue: order.poValue,
        isForecast: order.isForecast,
        schedules: view.rows.map((row) => ({
          paymentType: 'PELUNASAN' as const,
          amount: row.amount.toString(),
          isPaid: row.isPaid,
          dueDate: row.effectiveDate === null ? null : formatDateOnly(row.effectiveDate),
          label: row.label,
          paymentMethod: row.paymentMethod,
          termStatus: row.status,
        })),
      },
      today,
    );

    const matchesTermFilters = termRows.some((termRow) => {
      if (query.method && termRow.paymentMethod !== query.method) {
        return false;
      }

      if (query.dateFrom || query.dateTo) {
        if (termRow.effectiveDate === null) {
          return false;
        }

        if (query.dateFrom && termRow.effectiveDate < query.dateFrom) {
          return false;
        }

        if (query.dateTo && termRow.effectiveDate > query.dateTo) {
          return false;
        }
      }

      return true;
    });

    allRows.push({
      row: {
        id: order.id,
        poNumber: order.poNumber,
        isForecast: order.isForecast,
        projectId: project.id,
        projectCode: project.code,
        projectName: project.name,
        projectStatus: project.status,
        vendor: order.supplierName,
        brand: order.brand,
        budgetItemCode: order.budgetItem.itemCode,
        budgetItemDescription: order.budgetItem.description,
        poValue: summary.poValue,
        paidAmount: summary.paidAmount,
        remainingAmount: summary.remainingAmount,
        giroOutstandingAmount: summary.giroOutstandingAmount,
        nextDueDate: summary.nextDueDate,
        nextDuePaymentType: summary.nextDuePaymentType,
        nextDueLabel: summary.nextDueLabel,
        daysUntilDue: summary.daysUntilDue,
        dueSoonOrOverdueAmount: summary.dueSoonOrOverdueAmount,
        status: summary.status,
        paymentTermsCount: order.paymentTerms.length,
      },
      matchesTermFilters,
    });
  }

  const termFiltersActive = Boolean(query.method || query.dateFrom || query.dateTo);

  let filteredPo = allRows
    .map((entry) => entry.row)
    .filter((row) => {
      if (query.status === 'SEMUA') {
        return true;
      }

      return row.status === query.status;
    });

  if (termFiltersActive) {
    const matchingIds = new Set(
      allRows.filter((entry) => entry.matchesTermFilters).map((entry) => entry.row.id),
    );
    filteredPo = filteredPo.filter((row) => matchingIds.has(row.id));
  }

  filteredPo.sort(compareFinancePoRows);

  const filteredTerms = allTerms
    .filter((row) => {
      if (query.status === 'SEMUA') {
        return true;
      }

      // Filter status mode termin memakai status tampilan (termasuk OVERDUE).
      return row.displayStatus === query.status || row.status === query.status;
    })
    .filter((row) => {
      if (query.method && row.paymentMethod !== query.method) {
        return false;
      }

      if (query.dateFrom || query.dateTo) {
        if (row.effectiveDate === null) {
          return false;
        }

        if (query.dateFrom && row.effectiveDate < query.dateFrom) {
          return false;
        }

        if (query.dateTo && row.effectiveDate > query.dateTo) {
          return false;
        }
      }

      return true;
    });

  filteredTerms.sort(compareFinancePoTermRows);

  const view = query.view;

  const kpis =
    view === 'termin'
      ? summarizeFinancePoTermKpis(
          filteredTerms.map((row) => ({
            poId: row.purchaseOrderItemId,
            poNumber: row.poNumber,
            isForecast: row.isForecast,
            projectStatus: row.projectStatus,
            displayStatus: row.displayStatus,
            amount: row.amount,
            daysUntilDue: row.daysUntilDue,
          })),
        )
      : summarizeFinancePoKpis(
          filteredPo
            .filter((row) => row.projectStatus !== 'ARSIP')
            .map((row) => ({
              isForecast: row.isForecast,
              status: row.status,
              poValue: row.poValue,
              paidAmount: row.paidAmount,
              remainingAmount: row.remainingAmount,
              dueSoonOrOverdueAmount: row.dueSoonOrOverdueAmount,
              giroOutstandingAmount: row.giroOutstandingAmount,
            })),
        );

  const vendors = vendorRows
    .map((row) => row.supplierName)
    .filter((value): value is string => value !== null && value.trim() !== '');

  return {
    view,
    rows: filteredPo,
    terms: filteredTerms,
    kpis,
    filters: {
      projects,
      vendors: Array.from(new Set(vendors)),
      statuses: FINANCE_PO_FILTER_STATUSES,
      methods: FINANCE_PO_METHOD_FILTERS,
      views: FINANCE_PO_VIEWS,
    },
    today,
  };
}

/** Konversi `YYYY-MM-DD` menjadi pasangan [tahun, bulan] untuk cek periode tertutup. */
function periodFromIso(isoDate: string): [number, number] {
  const [year, month] = isoDate.split('-').map(Number);
  return [year, month];
}

async function resolveQuery(userId: string, input: unknown) {
  const user = await authorizeGlobalAccess(userId, FINANCE_PO_ROLES);
  const query = financePoQuerySchema.parse(input ?? {});

  return { user, query };
}

/** Daftar PO lintas proyek + KPI, dengan filter, mode tampilan, dan paginasi. */
export async function listFinancePurchaseOrders(
  userId: string,
  input: unknown,
): Promise<FinancePoPageDTO> {
  const { user, query } = await resolveQuery(userId, input);
  const dataset = await collectFinancePoDataset(user, query);

  const total = query.view === 'termin' ? dataset.terms.length : dataset.rows.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const start = (page - 1) * query.pageSize;

  const activeRows =
    query.view === 'termin' ? [] : dataset.rows.slice(start, start + query.pageSize);
  const activeTerms =
    query.view === 'termin' ? dataset.terms.slice(start, start + query.pageSize) : [];

  return {
    ...dataset,
    rows: activeRows,
    terms: activeTerms,
    pagination: { page, pageSize: query.pageSize, total, totalPages },
    generatedAt: new Date().toISOString(),
  };
}

/** Seluruh baris terfilter (tanpa paginasi) untuk laporan Excel. */
export async function collectFinancePurchaseOrders(
  userId: string,
  input: unknown,
): Promise<FinancePoDatasetDTO> {
  const { user, query } = await resolveQuery(userId, input);

  return collectFinancePoDataset(user, query);
}
