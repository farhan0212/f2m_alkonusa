import type {
  ActivityLogDTO,
  AdminActivityLogPageDTO,
  AdminUserDTO,
  CashFlowDTO,
  ContractBillingDTO,
  PeriodSnapshotDTO,
  PeriodSnapshotSummaryDTO,
  PortfolioSummaryDTO,
  ProcurementBudgetItemDTO,
  ProcurementMatrixDTO,
  ProjectDetailDTO,
  ProjectSummaryDTO,
} from '@/lib/dto';

export const ADMIN_USER = {
  id: 'user-admin',
  username: 'admin',
  email: 'admin@f2m.local',
  name: 'Administrator Sistem',
  role: 'ADMIN' as const,
};

export function makeProject(overrides: Partial<ProjectDetailDTO> = {}): ProjectDetailDTO {
  const summary: ProjectSummaryDTO = {
    id: 'project-1',
    code: 'F2M-001',
    name: 'Proyek Uji Coba',
    location: 'Merauke',
    ownerName: 'PT Owner',
    status: 'AKTIF',
    startDate: '2026-01-05',
    cashFlow: { startYear: 2026, startMonth: 1, endYear: 2026, endMonth: 12 },
    contractValue: '1000000000.00',
    contractCount: 1,
    divisionCount: 5,
    budgetItemCount: 1,
  };

  return {
    ...summary,
    contracts: [
      {
        id: 'contract-1',
        type: 'UTAMA',
        name: 'Kontrak Utama',
        contractValue: '1000000000.00',
        dpPercentage: '20.00',
        retentionPercentage: '5.00',
        dpPaymentYear: 2026,
        dpPaymentMonth: 1,
        signedDate: '2026-01-05',
        sortOrder: 0,
        billingMethod: 'PROGRES_BULANAN',
        billingTopDays: 30,
        retentionPeriodMonths: 6,
        progressPlanCount: 1,
      },
    ],
    divisions: [
      { id: 'division-a', code: 'A', name: 'PEKERJAAN HVAC', sortOrder: 1, itemCount: 1 },
      { id: 'division-b', code: 'B', name: 'PEKERJAAN MEKANIKAL', sortOrder: 2, itemCount: 0 },
      { id: 'division-c', code: 'C', name: 'PEKERJAAN ELEKTRIKAL', sortOrder: 3, itemCount: 0 },
      { id: 'division-d', code: 'D', name: 'PEKERJAAN ELEKTRONIK', sortOrder: 4, itemCount: 0 },
      { id: 'division-e', code: 'E', name: 'PEKERJAAN LAIN-LAIN', sortOrder: 5, itemCount: 0 },
    ],
    members: [
      {
        id: 'member-1',
        userId: 'user-pic',
        name: 'PIC Proyek',
        username: 'pic',
        email: 'pic@f2m.local',
        role: 'PIC_PROYEK',
        projectRole: null,
      },
    ],
    purchaseOrderCount: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeProcurement(
  overrides: Partial<ProcurementMatrixDTO> = {},
): ProcurementMatrixDTO {
  const budgetItem: ProcurementBudgetItemDTO = {
    id: 'budget-1',
    divisionId: 'division-a',
    divisionCode: 'A',
    divisionName: 'PEKERJAAN HVAC',
    itemCode: 'A-01',
    description: 'Unit AC Split',
    specification: '2 PK',
    pbBudgetValue: '10000000.00',
    pnValue: null,
    sortOrder: 0,
    purchaseOrders: [
      {
        id: 'po-1',
        budgetItemId: 'budget-1',
        poNumber: 'PO/001',
        isForecast: false,
        brand: 'Daikin',
        supplierName: 'Supplier A',
        poValue: '10000000.00',
        mosTargetDate: '2026-03-01',
        paymentTerms: [
          {
            id: 'term-dp',
            label: 'DP',
            sortOrder: 0,
            percentage: '20.0000',
            amount: '2000000.00',
            plannedDate: '2026-01-31',
            paymentMethod: 'TRANSFER',
            status: 'BELUM_BAYAR',
            giroNumber: null,
            giroDueDate: null,
            paidDate: null,
            notes: null,
          },
          {
            id: 'term-settlement',
            label: 'Pelunasan',
            sortOrder: 1,
            percentage: '80.0000',
            amount: '8000000.00',
            plannedDate: '2026-03-29',
            paymentMethod: 'TRANSFER',
            status: 'BELUM_BAYAR',
            giroNumber: null,
            giroDueDate: null,
            paidDate: null,
            notes: null,
          },
        ],
        hasPaymentTerms: true,
        heldSchedules: { held: false, reason: null, unassignedAmount: '0.00' },
        budget: {
          id: 'budget-1',
          itemCode: 'A-01',
          description: 'Unit AC Split',
          pbBudgetValue: '10000000.00',
          totalPoValue: '10000000.00',
          variance: '0.00',
          variancePercentage: '0.00',
          isOverBudget: false,
          isFullyAllocated: true,
        },
        reconciliation: {
          poValue: '10000000.00',
          distributedTotal: '10000000.00',
          variance: '0.00',
          isBalanced: true,
          scheduleCount: 2,
        },
      },
    ],
    aggregate: {
      totalPoValue: '10000000.00',
      actualPoValue: '10000000.00',
      forecastPoValue: '0.00',
      variance: '0.00',
      variancePercentage: '0.00',
      isOverBudget: false,
      isFullyAllocated: true,
      poCount: 1,
      actualPoCount: 1,
      forecastPoCount: 0,
    },
  };

  return {
    projectId: 'project-1',
    items: [budgetItem],
    totals: {
      budgetItemCount: 1,
      poCount: 1,
      totalPbBudgetValue: '10000000.00',
      totalPoValue: '10000000.00',
      totalActualPoValue: '10000000.00',
      totalForecastPoValue: '0.00',
      totalVariance: '0.00',
      overBudgetItemCount: 0,
    },
    warnings: [],
    ...overrides,
  };
}

export function makeCashFlow(overrides: Partial<CashFlowDTO> = {}): CashFlowDTO {
  return {
    project: {
      id: 'project-1',
      code: 'F2M-001',
      name: 'Proyek Uji Coba',
      status: 'AKTIF',
      cashFlowStartYear: 2026,
      cashFlowStartMonth: 1,
      cashFlowEndYear: 2026,
      cashFlowEndMonth: 3,
    },
    openingBalance: '0.00',
    months: [
      {
        periodYear: 2026,
        periodMonth: 1,
        openingBalance: '0.00',
        totalCashIn: '200000000.00',
        totalCashOut: '2000000.00',
        nettCashFlow: '198000000.00',
        cumulativeCashBalance: '198000000.00',
        hasNegativeNett: false,
        isCumulativeDeficit: false,
      },
      {
        periodYear: 2026,
        periodMonth: 2,
        openingBalance: '198000000.00',
        totalCashIn: '0.00',
        totalCashOut: '0.00',
        nettCashFlow: '0.00',
        cumulativeCashBalance: '198000000.00',
        hasNegativeNett: false,
        isCumulativeDeficit: false,
      },
      {
        periodYear: 2026,
        periodMonth: 3,
        openingBalance: '198000000.00',
        totalCashIn: '0.00',
        totalCashOut: '8000000.00',
        nettCashFlow: '-8000000.00',
        cumulativeCashBalance: '190000000.00',
        hasNegativeNett: true,
        isCumulativeDeficit: false,
      },
    ],
    totals: {
      totalCashIn: '200000000.00',
      totalCashOut: '10000000.00',
      totalCashInRealized: '0.00',
      totalCashOutPlanned: '10000000.00',
      totalCashOutRealized: '0.00',
      totalNettCashFlow: '190000000.00',
      closingCashBalance: '190000000.00',
    },
    contracts: [
      {
        contractId: 'contract-1',
        contractName: 'Kontrak Utama',
        contractType: 'UTAMA',
        contractValue: '1000000000.00',
        dpPercentage: '20.00',
        retentionPercentage: '5.00',
        dpInitialTotal: '200000000.00',
        dpPaymentPeriod: { periodYear: 2026, periodMonth: 1 },
        totalCashIn: '200000000.00',
        totalGrossProgress: '0.00',
        totalDpRecovery: '0.00',
        totalRetention: '0.00',
        totalNetProgress: '0.00',
        totalDpInitialScheduled: '200000000.00',
        pendingDpInitial: '0.00',
        monthCount: 1,
        months: [
          {
            periodYear: 2026,
            periodMonth: 1,
            cumulativeProgress: '0.00',
            realizationProgress: null,
            deltaProgress: '0.00',
            realizedDeltaProgress: '0.00',
            dpInitialAmount: '200000000.00',
            grossProgressAmount: '0.00',
            dpRecoveryAmount: '0.00',
            retentionAmount: '0.00',
            netProgressAmount: '0.00',
            totalCashIn: '200000000.00',
            realizedGrossProgressAmount: '0.00',
            realizedDpRecoveryAmount: '0.00',
            realizedRetentionAmount: '0.00',
            realizedNetProgressAmount: '0.00',
            realizedCashIn: '0.00',
          },
        ],
        totalRealizedGrossProgress: '0.00',
        totalRealizedDpRecovery: '0.00',
        totalRealizedRetention: '0.00',
        totalRealizedNetProgress: '0.00',
        totalRealizedCashIn: '0.00',
      },
    ],
    items: [
      {
        purchaseOrderItemId: 'po-1',
        budgetItemId: 'budget-1',
        divisionCode: 'A',
        divisionName: 'PEKERJAAN HVAC',
        itemCode: 'A-01',
        description: 'Unit AC Split',
        poNumber: 'PO/001',
        isForecast: false,
        poValue: '10000000.00',
        mosTargetDate: '2026-03-01',
        periods: [
          {
            scheduleId: 'schedule-dp',
            paymentType: 'DP',
            dueDate: '2026-01-31',
            periodYear: 2026,
            periodMonth: 1,
            amount: '2000000.00',
            isPaid: false,
            paidAt: null,
            isLocked: false,
            isClosedPeriod: false,
          },
          {
            scheduleId: 'schedule-settlement',
            paymentType: 'PELUNASAN',
            dueDate: '2026-03-29',
            periodYear: 2026,
            periodMonth: 3,
            amount: '8000000.00',
            isPaid: false,
            paidAt: null,
            isLocked: false,
            isClosedPeriod: false,
          },
        ],
      },
    ],
    procurement: {
      budgetItemCount: 1,
      poCount: 1,
      actualPoCount: 1,
      forecastPoCount: 0,
      totalPbBudgetValue: '10000000.00',
      totalPoValue: '10000000.00',
      totalActualPoValue: '10000000.00',
      totalForecastPoValue: '0.00',
      totalVariance: '0.00',
      overBudgetItemCount: 0,
    },
    reconciliation: {
      isBalanced: true,
      totalPoValue: '10000000.00',
      totalDistributed: '10000000.00',
      totalVariance: '0.00',
      unbalancedCount: 0,
      items: [],
    },
    progress: { isComplete: false, incompleteContracts: ['Kontrak Utama'] },
    hasDeficitAlert: false,
    firstDeficitPeriod: null,
    warnings: [],
    closedPeriods: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeContractBilling(
  overrides: Partial<ContractBillingDTO> = {},
): ContractBillingDTO {
  return {
    id: 'billing-1',
    contractId: 'contract-1',
    contractName: 'Kontrak Utama',
    invoiceNumber: 'INV/001/2026',
    periodYear: 2026,
    periodMonth: 1,
    submittedDate: '2026-01-15',
    dueDate: '2026-02-14',
    paidDate: null,
    amountNetto: '300000000.00',
    billedProgressPct: null,
    status: 'DIAJUKAN',
    notes: null,
    isOverdue: false,
    createdAt: '2026-01-15T00:00:00.000Z',
    updatedAt: '2026-01-15T00:00:00.000Z',
    ...overrides,
  };
}

export function makeSnapshot(
  overrides: Partial<PeriodSnapshotSummaryDTO> = {},
): PeriodSnapshotSummaryDTO {
  return {
    id: 'snapshot-1',
    snapshotName: 'Tutup Buku Januari 2026',
    periodYear: 2026,
    periodMonth: 1,
    createdBy: 'user-admin',
    createdAt: '2026-02-01T00:00:00.000Z',
    validation: { isBalancedCq: true, hasDeficitAlert: false },
    ...overrides,
  };
}

export function makeSnapshotDetail(
  overrides: Partial<PeriodSnapshotDTO> = {},
): PeriodSnapshotDTO {
  return {
    id: 'snapshot-1',
    projectId: 'project-1',
    snapshotName: 'Tutup Buku Januari 2026',
    periodYear: 2026,
    periodMonth: 1,
    createdBy: 'user-admin',
    createdAt: '2026-02-01T00:00:00.000Z',
    payload: {
      snapshotName: 'Tutup Buku Januari 2026',
      periodYear: 2026,
      periodMonth: 1,
      totals: {
        totalCashIn: '200000000.00',
        totalCashOut: '2000000.00',
        closingCashBalance: '198000000.00',
      },
      reconciliation: { isBalanced: true, unbalancedCount: 0 },
      validation: { isBalancedCq: true, progressComplete: true, hasDeficitAlert: false },
      warnings: [],
    },
    ...overrides,
  };
}

export function makeProjectActivityLog(overrides: Partial<ActivityLogDTO> = {}): ActivityLogDTO {
  return {
    id: 'log-1',
    action: 'UPDATE',
    entityName: 'Project',
    entityId: 'project-1',
    userId: 'user-admin',
    userName: 'Administrator Sistem',
    userRole: 'ADMIN',
    oldValue: { name: 'Lama' },
    newValue: { name: 'Baru' },
    createdAt: '2026-02-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeAdminUser(overrides: Partial<AdminUserDTO> = {}): AdminUserDTO {
  return {
    id: 'user-pic',
    name: 'PIC Proyek',
    username: 'pic',
    email: 'pic@f2m.local',
    role: 'PIC_PROYEK',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    projects: [{ id: 'project-1', code: 'F2M-001', name: 'Proyek Uji Coba', projectRole: null }],
    isSelf: false,
    ...overrides,
  };
}

export function makeAdminActivityPage(
  overrides: Partial<AdminActivityLogPageDTO> = {},
): AdminActivityLogPageDTO {
  return {
    logs: [
      {
        ...makeProjectActivityLog(),
        userUsername: 'admin',
        projectId: 'project-1',
        projectCode: 'F2M-001',
        projectName: 'Proyek Uji Coba',
      },
    ],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    filters: {
      projects: [{ id: 'project-1', code: 'F2M-001', name: 'Proyek Uji Coba' }],
      users: [
        {
          id: 'user-admin',
          name: 'Administrator Sistem',
          username: 'admin',
          role: 'ADMIN',
        },
      ],
    },
    ...overrides,
  };
}

export function makePortfolio(overrides: Partial<PortfolioSummaryDTO> = {}): PortfolioSummaryDTO {
  return {
    projects: [
      {
        projectId: 'project-1',
        code: 'F2M-001',
        name: 'Proyek Uji Coba',
        status: 'AKTIF',
        contractValue: '1000000000.00',
        totalPbBudgetValue: '10000000.00',
        totalPoValue: '10000000.00',
        budgetItemCount: 1,
        poCount: 1,
        totalCashIn: '200000000.00',
        totalCashOut: '10000000.00',
        closingCashBalance: '190000000.00',
        hasDeficitAlert: false,
        isBalancedCq: true,
        totalCashInRealized: '120000000.00',
        totalCashOutPlanned: '4000000.00',
        totalCashOutRealized: '6000000.00',
        closingCashBalanceRealized: '114000000.00',
      },
    ],
    months: [
      {
        periodYear: 2026,
        periodMonth: 1,
        totalCashIn: '200000000.00',
        totalCashOut: '10000000.00',
        nettCashFlow: '190000000.00',
        cumulativeCashBalance: '190000000.00',
        isCumulativeDeficit: false,
        cashInRealized: '120000000.00',
        cashOutPlanned: '4000000.00',
        cashOutRealized: '6000000.00',
        nettCashFlowRealized: '114000000.00',
        cumulativeCashBalanceRealized: '114000000.00',
        isRealizedDeficit: false,
      },
    ],
    totals: {
      projectCount: 1,
      contractValue: '1000000000.00',
      totalPbBudgetValue: '10000000.00',
      totalPoValue: '10000000.00',
      totalCashIn: '200000000.00',
      totalCashOut: '10000000.00',
      closingCashBalance: '190000000.00',
      deficitProjectCount: 0,
      unbalancedProjectCount: 0,
      totalCashInRealized: '120000000.00',
      totalCashOutPlanned: '4000000.00',
      totalCashOutRealized: '6000000.00',
      nettCashFlowRealized: '114000000.00',
      closingCashBalanceRealized: '114000000.00',
      undatedCashOut: '0.00',
    },
    generatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export const ASSIGNABLE_USERS = [
  {
    id: 'user-pic',
    name: 'PIC Proyek',
    username: 'pic',
    email: 'pic@f2m.local',
    role: 'PIC_PROYEK' as const,
  },
  {
    id: 'user-purchasing',
    name: 'Staf Purchasing',
    username: 'purchasing',
    email: 'purchasing@f2m.local',
    role: 'PURCHASING' as const,
  },
];
