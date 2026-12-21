import Decimal from "decimal.js";
import { getMonth, getYear } from "date-fns";

import { db, withTransaction } from "../db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import {
  assertFieldPermissions,
  authorizeGlobalAccess,
  authorizeProjectAccess,
  logActivity,
} from "../rbac";
import {
  asJsonValue,
  decimalToMoneyString,
  decimalToPercentString,
  decimalToString,
} from "../serializers";
import {
  createSnapshotSchema,
  reopenPeriodSchema,
  saveProgressPlansSchema,
  type CreateSnapshotInput,
  type ReopenPeriodInput,
  type SaveProgressPlansInput,
} from "../validation";
import {
  aggregateBudgetVsPo,
  buildCashFlowSeriesAmounts,
  buildPortfolioCashFlowMatrix,
  calculateContractCashInRealization,
  calculateLiquidityMatrix,
  calculatePortfolioCashIn,
  calculateProgressDeltas,
  formatIsoDate,
  reconcileCashOutBatch,
  resolvePoCashOutView,
  toCashInPeriodAmounts,
  sumMoney,
  type CashFlowSeriesAmountRow,
  type ContractCashInConfig,
  type Period,
} from "../../core/engine";
import { formatDatabaseDate } from "../validation/dates";
import {
  CLOSED_PROGRESS_MESSAGE,
  getClosedPeriodKeys,
  isDateInClosedPeriod,
  isPeriodClosed,
  LOCKED_PERIOD_MESSAGE,
  periodLockKey,
} from "./periodLock";

export interface CashFlowMonthDTO {
  periodYear: number;
  periodMonth: number;
  openingBalance: string;
  totalCashIn: string;
  totalCashOut: string;
  nettCashFlow: string;
  cumulativeCashBalance: string;
  hasNegativeNett: boolean;
  isCumulativeDeficit: boolean;
}

export interface CashFlowContractMonthDTO {
  periodYear: number;
  periodMonth: number;
  cumulativeProgress: string | null;
  /** Realisasi progres kumulatif (0–100); null bila belum dilaporkan. */
  realizationProgress: string | null;
  deltaProgress: string;
  /** Delta progres realisasi (persen) pada bulan ini. */
  realizedDeltaProgress: string;
  dpInitialAmount: string;
  grossProgressAmount: string;
  dpRecoveryAmount: string;
  retentionAmount: string;
  netProgressAmount: string;
  totalCashIn: string;
  /** Bruto realisasi = nilai kontrak × delta realisasi. */
  realizedGrossProgressAmount: string;
  realizedDpRecoveryAmount: string;
  realizedRetentionAmount: string;
  realizedNetProgressAmount: string;
  /**
   * Cash In terealisasi pada bulan ini dari Realisasi Progres Kumulatif
   * (neto progres tanpa DP awal). Bernilai "0.00" bila belum ada realisasi.
   */
  realizedCashIn: string;
}

export interface CashFlowContractDTO {
  contractId: string;
  contractName: string;
  contractType: string;
  contractValue: string;
  dpPercentage: string;
  retentionPercentage: string;
  dpInitialTotal: string;
  dpPaymentPeriod: Period | null;
  totalCashIn: string;
  totalGrossProgress: string;
  totalDpRecovery: string;
  totalRetention: string;
  totalNetProgress: string;
  totalDpInitialScheduled: string;
  pendingDpInitial: string;
  monthCount: number;
  months: CashFlowContractMonthDTO[];
  /** Total realisasi: bruto, potongan DP, retensi, neto, dan Cash In. */
  totalRealizedGrossProgress: string;
  totalRealizedDpRecovery: string;
  totalRealizedRetention: string;
  totalRealizedNetProgress: string;
  /** Total Cash In realisasi (neto progres) seluruh bulan kontrak. */
  totalRealizedCashIn: string;
}

export interface CashFlowItemPeriodDTO {
  scheduleId: string;
  paymentType: string;
  /** ID termin fleksibel (`PoPaymentTerm.id`) bila baris berasal dari termin. */
  termId?: string | null;
  /** Label termin ("DP", "Pelunasan Produksi", "On Site / MOS", ...). */
  label?: string | null;
  /** Metode bayar termin (`TRANSFER` / `GIRO` / `CASH`). */
  paymentMethod?: string | null;
  /** Status termin (`BELUM_BAYAR` / `GIRO_BEREDAR` / `LUNAS`). */
  termStatus?: string | null;
  /** Nomor bilyet giro (bila termin memakai giro). */
  giroNumber?: string | null;
  /** Tanggal jatuh tempo / cair giro. */
  giroDueDate?: string | null;
  dueDate: string | null;
  periodYear: number;
  periodMonth: number;
  amount: string;
  isPaid: boolean;
  paidAt: string | null;
  /** True bila termin sudah lunas di periode yang ditutup (Snapshot). */
  isLocked: boolean;
  /** True bila periode jadwal berada pada bulan yang berstatus tertutup. */
  isClosedPeriod: boolean;
}

export interface CashFlowItemDTO {
  purchaseOrderItemId: string;
  budgetItemId: string;
  divisionCode: string;
  divisionName: string;
  itemCode: string;
  description: string;
  poNumber: string | null;
  isForecast: boolean;
  poValue: string;
  mosTargetDate: string | null;
  periods: CashFlowItemPeriodDTO[];
}

export interface CashFlowReconciliationDTO {
  isBalanced: boolean;
  totalPoValue: string;
  totalDistributed: string;
  totalVariance: string;
  unbalancedCount: number;
  items: Array<{
    purchaseOrderItemId: string;
    poNumber: string | null;
    poValue: string;
    distributedTotal: string;
    variance: string;
    isBalanced: boolean;
    scheduleCount: number;
  }>;
}

export interface CashFlowDTO {
  project: {
    id: string;
    code: string;
    name: string;
    status: string;
    cashFlowStartYear: number;
    cashFlowStartMonth: number;
    cashFlowEndYear: number;
    cashFlowEndMonth: number;
  };
  openingBalance: string;
  months: CashFlowMonthDTO[];
  totals: {
    totalCashIn: string;
    totalCashOut: string;
    /** Cash In realisasi (neto progres) dari Realisasi Progres Kumulatif. */
    totalCashInRealized: string;
    /** Cash Out rencana (termin belum dibayar + jadwal legacy belum lunas). */
    totalCashOutPlanned: string;
    /** Cash Out realisasi (termin LUNAS + jadwal legacy lunas). */
    totalCashOutRealized: string;
    totalNettCashFlow: string;
    closingCashBalance: string;
  };
  contracts: CashFlowContractDTO[];
  items: CashFlowItemDTO[];
  procurement: {
    budgetItemCount: number;
    poCount: number;
    actualPoCount: number;
    forecastPoCount: number;
    totalPbBudgetValue: string;
    totalPoValue: string;
    totalActualPoValue: string;
    totalForecastPoValue: string;
    totalVariance: string;
    overBudgetItemCount: number;
  };
  reconciliation: CashFlowReconciliationDTO;
  progress: {
    isComplete: boolean;
    incompleteContracts: string[];
  };
  hasDeficitAlert: boolean;
  firstDeficitPeriod: Period | null;
  warnings: string[];
  /** Bulan yang sudah ditutup (Snapshot aktif) dan masih terkunci. */
  closedPeriods: Period[];
  generatedAt: string;
}

function resolvePeriodBoundaries(project: {
  cashFlowStartYear: number;
  cashFlowStartMonth: number;
  cashFlowEndYear: number;
  cashFlowEndMonth: number;
}): { start: Period; end: Period } {
  return {
    start: {
      periodYear: project.cashFlowStartYear,
      periodMonth: project.cashFlowStartMonth,
    },
    end: {
      periodYear: project.cashFlowEndYear,
      periodMonth: project.cashFlowEndMonth,
    },
  };
}

/**
 * Membangun matriks arus kas proyek dari data terkini (tanpa tabel cache).
 * Seluruh nominal dihitung oleh pure calculation engine.
 */
export async function computeProjectCashFlow(
  projectId: string,
  openingBalanceInput = "0",
): Promise<CashFlowDTO> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      contracts: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          progressPlans: {
            orderBy: [{ periodYear: "asc" }, { periodMonth: "asc" }],
          },
          progressRealizations: {
            orderBy: [{ periodYear: "asc" }, { periodMonth: "asc" }],
          },
        },
      },
    },
  });

  if (!project) {
    throw new NotFoundError("Proyek tidak ditemukan.");
  }

  const [budgets, closedPeriodKeys] = await Promise.all([
    db.materialBudgetItem.findMany({
      where: { projectId },
      orderBy: [
        { division: { sortOrder: "asc" } },
        { sortOrder: "asc" },
        { itemCode: "asc" },
      ],
      include: {
        division: true,
        purchaseOrders: {
          include: {
            paymentTerms: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
          },
        },
      },
    }),
    getClosedPeriodKeys(projectId),
  ]);

  const contractConfigs: ContractCashInConfig[] = project.contracts.map(
    (contract) => ({
      contractId: contract.id,
      contractName: contract.name,
      contractValue: contract.contractValue.toString(),
      dpPercentage: contract.dpPercentage.toString(),
      retentionPercentage: contract.retentionPercentage.toString(),
      dpPaymentPeriod:
        contract.dpPaymentYear !== null && contract.dpPaymentMonth !== null
          ? {
              periodYear: contract.dpPaymentYear,
              periodMonth: contract.dpPaymentMonth,
            }
          : null,
      progressPlans: contract.progressPlans.map((plan) => ({
        periodYear: plan.periodYear,
        periodMonth: plan.periodMonth,
        cumulativeProgress: plan.cumulativeProgress.toString(),
      })),
    }),
  );

  let cashInResult: ReturnType<typeof calculatePortfolioCashIn>;

  try {
    cashInResult = calculatePortfolioCashIn(contractConfigs);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ValidationError(
        `Data progres rencana tidak valid: ${error.message}`,
      );
    }

    throw error;
  }

  // Realisasi progres memakai rumus Cash In yang sama (tanpa DP awal) agar
  // DP tidak dihitung dua kali pada seri rencana.
  const realizationConfigs: ContractCashInConfig[] = project.contracts.map(
    (contract, index) => ({
      ...contractConfigs[index],
      progressPlans: contract.progressRealizations.map((plan) => ({
        periodYear: plan.periodYear,
        periodMonth: plan.periodMonth,
        cumulativeProgress: plan.cumulativeProgress.toString(),
      })),
    }),
  );

  let realizationResults: ReturnType<typeof calculateContractCashInRealization>[];

  try {
    realizationResults = realizationConfigs.map((config) =>
      calculateContractCashInRealization(config),
    );
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ValidationError(
        `Data realisasi progres tidak valid: ${error.message}`,
      );
    }

    throw error;
  }

  const realizationByContract = new Map(
    realizationResults.map((result) => [result.contractId, result]),
  );
  const totalCashInRealized = realizationResults.reduce(
    (total, result) => total.plus(result.totalNetProgress),
    new Decimal(0),
  );

  // Baris cash out efektif per PO: termin fleksibel bila ada, atau fallback
  // jadwal MOS legacy. Satu sumber kebenaran untuk matriks & rekonsiliasi.
  const budgetCashOutViews = budgets.map((budget) => ({
    budget,
    orders: budget.purchaseOrders.map((order) => {
      const view = resolvePoCashOutView({
        poValue: order.poValue.toString(),
        paymentTerms: order.paymentTerms.map((term) => ({
          ...term,
          plannedDate: formatDatabaseDate(term.plannedDate),
          giroDueDate: formatDatabaseDate(term.giroDueDate),
          paidDate: formatDatabaseDate(term.paidDate),
        })),
      });

      return { order, view };
    }),
  }));

  const cashOutTotals = budgetCashOutViews.reduce(
    (accumulator, entry) => {
      for (const { view } of entry.orders) {
        for (const row of view.rows) {
          if (row.status === "LUNAS") {
            accumulator.realized = accumulator.realized.plus(row.amount);
          } else {
            accumulator.planned = accumulator.planned.plus(row.amount);
          }
        }
      }

      return accumulator;
    },
    { planned: new Decimal(0), realized: new Decimal(0) },
  );

  const cashOutEntries = budgetCashOutViews.flatMap((entry) =>
    entry.orders.flatMap(({ order, view }) =>
      view.rows
        .filter((row) => row.periodYear !== null && row.periodMonth !== null)
        .map((row) => ({
          periodYear: row.periodYear as number,
          periodMonth: row.periodMonth as number,
          amount: row.amount.toString(),
          purchaseOrderItemId: order.id,
        })),
    ),
  );

  const boundaries = resolvePeriodBoundaries(project);
  const boundaryRows = [
    { ...boundaries.start, amount: "0.00" },
    { ...boundaries.end, amount: "0.00" },
  ];

  const liquidity = calculateLiquidityMatrix({
    cashIn: [
      ...toCashInPeriodAmounts(cashInResult).map((row) => ({
        periodYear: row.periodYear,
        periodMonth: row.periodMonth,
        amount: row.amount.toFixed(2),
      })),
      ...boundaryRows,
    ],
    cashOut: [...cashOutEntries, ...boundaryRows],
    openingBalance: openingBalanceInput,
  });

  const reconciliationItems = budgetCashOutViews.flatMap((entry) =>
    entry.orders.map(({ order, view }) => ({
      purchaseOrderItemId: order.id,
      poNumber: order.poNumber,
      poValue: order.poValue.toString(),
      schedules: view.rows.map((row) => ({
        amount: row.amount.toString(),
      })),
    })),
  );

  const reconciliationBatch = reconcileCashOutBatch(
    reconciliationItems.map((item) => ({
      purchaseOrderItemId: item.purchaseOrderItemId,
      poValue: item.poValue,
      schedules: item.schedules,
    })),
  );

  const procurement = budgets.reduce(
    (accumulator, budget) => {
      const aggregate = aggregateBudgetVsPo({
        pbBudgetValue: budget.pbBudgetValue.toString(),
        purchaseOrders: budget.purchaseOrders.map((order) => ({
          poValue: order.poValue.toString(),
          isForecast: order.isForecast,
        })),
      });

      return {
        budgetItemCount: accumulator.budgetItemCount + 1,
        poCount: accumulator.poCount + aggregate.poCount,
        actualPoCount: accumulator.actualPoCount + aggregate.actualPoCount,
        forecastPoCount:
          accumulator.forecastPoCount + aggregate.forecastPoCount,
        totalPbBudgetValue: accumulator.totalPbBudgetValue.plus(
          aggregate.pbBudgetValue,
        ),
        totalPoValue: accumulator.totalPoValue.plus(aggregate.totalPoValue),
        totalActualPoValue: accumulator.totalActualPoValue.plus(
          aggregate.actualPoValue,
        ),
        totalForecastPoValue: accumulator.totalForecastPoValue.plus(
          aggregate.forecastPoValue,
        ),
        totalVariance: accumulator.totalVariance.plus(aggregate.variance),
        overBudgetItemCount:
          accumulator.overBudgetItemCount + (aggregate.isOverBudget ? 1 : 0),
      };
    },
    {
      budgetItemCount: 0,
      poCount: 0,
      actualPoCount: 0,
      forecastPoCount: 0,
      totalPbBudgetValue: new Decimal(0),
      totalPoValue: new Decimal(0),
      totalActualPoValue: new Decimal(0),
      totalForecastPoValue: new Decimal(0),
      totalVariance: new Decimal(0),
      overBudgetItemCount: 0,
    },
  );

  const warnings: string[] = [];

  if (reconciliationBatch.unbalancedCount > 0) {
    warnings.push(
      `${reconciliationBatch.unbalancedCount} item PO belum seimbang (CQ ≠ 0).`,
    );
  }

  const ordersWithoutTerms = budgetCashOutViews.flatMap((entry) =>
    entry.orders.filter(({ order }) => order.paymentTerms.length === 0),
  );

  if (ordersWithoutTerms.length > 0) {
    warnings.push(
      `${ordersWithoutTerms.length} item PO belum memiliki rencana bayar/termin sehingga tidak masuk matriks arus kas.`,
    );
  }

  const unassignedTermRows = budgetCashOutViews.flatMap((entry) =>
    entry.orders.flatMap(({ view }) =>
      view.rows.filter(
        (row) => row.periodYear === null || row.periodMonth === null,
      ),
    ),
  );

  if (unassignedTermRows.length > 0) {
    warnings.push(
      `${unassignedTermRows.length} termin PO belum memiliki tanggal efektif/jatuh tempo sehingga belum masuk matriks arus kas.`,
    );
  }

  const incompleteContracts = cashInResult.contracts
    .filter((contract) => {
      const total = contract.months.reduce(
        (max, month) =>
          month.cumulativeProgress !== null && month.cumulativeProgress.gt(max)
            ? month.cumulativeProgress
            : max,
        new Decimal(0),
      );

      return total.lt(100);
    })
    .map((contract) => contract.contractName ?? contract.contractId);

  if (incompleteContracts.length > 0) {
    warnings.push(
      `Progres rencana belum mencapai 100%: ${incompleteContracts.join(", ")}.`,
    );
  }

  if (liquidity.hasDeficitAlert) {
    warnings.push(
      "Terdapat bulan dengan saldo kas kumulatif negatif (potensi defisit).",
    );
  }

  if (liquidity.months.length === 0) {
    warnings.push(
      "Belum ada data progres maupun pengadaan untuk membentuk matriks arus kas.",
    );
  }

  return {
    project: {
      id: project.id,
      code: project.code,
      name: project.name,
      status: project.status,
      cashFlowStartYear: project.cashFlowStartYear,
      cashFlowStartMonth: project.cashFlowStartMonth,
      cashFlowEndYear: project.cashFlowEndYear,
      cashFlowEndMonth: project.cashFlowEndMonth,
    },
    openingBalance: decimalToMoneyString(liquidity.openingBalance),
    months: liquidity.months.map((month) => ({
      periodYear: month.periodYear,
      periodMonth: month.periodMonth,
      openingBalance: decimalToMoneyString(month.openingBalance),
      totalCashIn: decimalToMoneyString(month.totalCashIn),
      totalCashOut: decimalToMoneyString(month.totalCashOut),
      nettCashFlow: decimalToMoneyString(month.nettCashFlow),
      cumulativeCashBalance: decimalToMoneyString(month.cumulativeCashBalance),
      hasNegativeNett: month.hasNegativeNett,
      isCumulativeDeficit: month.isCumulativeDeficit,
    })),
    totals: {
      totalCashIn: decimalToMoneyString(liquidity.totalCashIn),
      totalCashOut: decimalToMoneyString(liquidity.totalCashOut),
      totalCashInRealized: decimalToMoneyString(totalCashInRealized),
      totalCashOutPlanned: decimalToMoneyString(cashOutTotals.planned),
      totalCashOutRealized: decimalToMoneyString(cashOutTotals.realized),
      totalNettCashFlow: decimalToMoneyString(liquidity.totalNettCashFlow),
      closingCashBalance: decimalToMoneyString(liquidity.closingCashBalance),
    },
    contracts: cashInResult.contracts.map((contract) => {
      const source = project.contracts.find(
        (item) => item.id === contract.contractId,
      );
      const realization = realizationByContract.get(contract.contractId);
      const planMonths = new Map(
        contract.months.map((month) => [
          periodLockKey(month.periodYear, month.periodMonth),
          month,
        ]),
      );
      const realizationMonths = new Map(
        (realization?.months ?? []).map((month) => [
          periodLockKey(month.periodYear, month.periodMonth),
          month,
        ]),
      );
      const months = [
        ...new Set([...planMonths.keys(), ...realizationMonths.keys()]),
      ]
        .map((key) => {
          const planMonth = planMonths.get(key);
          const realizationMonth = realizationMonths.get(key);
          const periodYear =
            planMonth?.periodYear ?? realizationMonth?.periodYear ?? 0;
          const periodMonth =
            planMonth?.periodMonth ?? realizationMonth?.periodMonth ?? 0;

          return {
            periodYear,
            periodMonth,
            cumulativeProgress:
              planMonth?.cumulativeProgress === null ||
              planMonth?.cumulativeProgress === undefined
                ? null
                : decimalToPercentString(planMonth.cumulativeProgress),
            realizationProgress:
              realizationMonth === undefined
                ? null
                : decimalToPercentString(realizationMonth.cumulativeProgress),
            deltaProgress: decimalToPercentString(planMonth?.deltaProgress ?? 0),
            realizedDeltaProgress: decimalToPercentString(
              realizationMonth?.deltaProgress ?? 0,
            ),
            dpInitialAmount: decimalToMoneyString(planMonth?.dpInitialAmount ?? 0),
            grossProgressAmount: decimalToMoneyString(
              planMonth?.grossProgressAmount ?? 0,
            ),
            dpRecoveryAmount: decimalToMoneyString(
              planMonth?.dpRecoveryAmount ?? 0,
            ),
            retentionAmount: decimalToMoneyString(
              planMonth?.retentionAmount ?? 0,
            ),
            netProgressAmount: decimalToMoneyString(
              planMonth?.netProgressAmount ?? 0,
            ),
            totalCashIn: decimalToMoneyString(planMonth?.totalCashIn ?? 0),
            realizedGrossProgressAmount: decimalToMoneyString(
              realizationMonth?.grossProgressAmount ?? 0,
            ),
            realizedDpRecoveryAmount: decimalToMoneyString(
              realizationMonth?.dpRecoveryAmount ?? 0,
            ),
            realizedRetentionAmount: decimalToMoneyString(
              realizationMonth?.retentionAmount ?? 0,
            ),
            realizedNetProgressAmount: decimalToMoneyString(
              realizationMonth?.netProgressAmount ?? 0,
            ),
            realizedCashIn: decimalToMoneyString(
              realizationMonth?.netProgressAmount ?? 0,
            ),
          };
        })
        .sort(
          (left, right) =>
            left.periodYear * 12 +
            left.periodMonth -
            (right.periodYear * 12 + right.periodMonth),
        );

      return {
        contractId: contract.contractId,
        contractName: contract.contractName ?? "",
        contractType: source?.type ?? "UTAMA",
        contractValue: decimalToMoneyString(contract.contractValue),
        dpPercentage: decimalToMoneyString(contract.dpPercentage),
        retentionPercentage: decimalToMoneyString(contract.retentionPercentage),
        dpInitialTotal: decimalToMoneyString(contract.dpInitialTotal),
        totalCashIn: decimalToMoneyString(contract.totalCashIn),
        totalGrossProgress: decimalToMoneyString(contract.totalGrossProgress),
        totalDpRecovery: decimalToMoneyString(contract.totalDpRecovery),
        totalRetention: decimalToMoneyString(contract.totalRetention),
        totalNetProgress: decimalToMoneyString(contract.totalNetProgress),
        totalDpInitialScheduled: decimalToMoneyString(
          contract.totalDpInitialScheduled,
        ),
        pendingDpInitial: decimalToMoneyString(contract.pendingDpInitial),
        monthCount: months.length,
        dpPaymentPeriod:
          source !== undefined &&
          source.dpPaymentYear !== null &&
          source.dpPaymentMonth !== null
            ? {
                periodYear: source.dpPaymentYear,
                periodMonth: source.dpPaymentMonth,
              }
            : null,
        months,
        totalRealizedGrossProgress: decimalToMoneyString(
          realization?.totalGrossProgress ?? 0,
        ),
        totalRealizedDpRecovery: decimalToMoneyString(
          realization?.totalDpRecovery ?? 0,
        ),
        totalRealizedRetention: decimalToMoneyString(
          realization?.totalRetention ?? 0,
        ),
        totalRealizedNetProgress: decimalToMoneyString(
          realization?.totalNetProgress ?? 0,
        ),
        totalRealizedCashIn: decimalToMoneyString(
          realization?.totalNetProgress ?? 0,
        ),
      };
    }),
    items: budgetCashOutViews.flatMap((entry) =>
      entry.orders.map(({ order, view }) => {
        const budget = entry.budget;

        const periodsFromTerms = view.rows
          .filter(
            (row) => row.periodYear !== null && row.periodMonth !== null,
          )
          .map((row) => {
            const periodYear = row.periodYear as number;
            const periodMonth = row.periodMonth as number;
            const isLocked =
              row.isPaid &&
              (isPeriodClosed(periodYear, periodMonth, closedPeriodKeys) ||
                (row.paidDate !== null &&
                  isDateInClosedPeriod(row.paidDate, closedPeriodKeys)));

            return {
              scheduleId: row.termId ?? row.scheduleId ?? "",
              paymentType: row.label,
              termId: row.termId,
              label: row.label,
              paymentMethod: row.paymentMethod,
              termStatus: row.status,
              giroNumber: row.giroNumber,
              giroDueDate: formatIsoDate(row.giroDueDate),
              dueDate: formatIsoDate(row.effectiveDate),
              periodYear,
              periodMonth,
              amount: decimalToMoneyString(row.amount),
              isPaid: row.isPaid,
              paidAt: row.paidDate === null ? null : formatIsoDate(row.paidDate),
              isLocked,
              isClosedPeriod: isPeriodClosed(
                periodYear,
                periodMonth,
                closedPeriodKeys,
              ),
            };
          });

        return {
          purchaseOrderItemId: order.id,
          budgetItemId: budget.id,
          divisionCode: budget.division.code,
          divisionName: budget.division.name,
          itemCode: budget.itemCode,
          description: budget.description,
          poNumber: order.poNumber,
          isForecast: order.isForecast,
          poValue: decimalToMoneyString(order.poValue),
          mosTargetDate: formatDatabaseDate(order.mosTargetDate),
          periods: periodsFromTerms,
        };
      }),
    ),
    procurement: {
      budgetItemCount: procurement.budgetItemCount,
      poCount: procurement.poCount,
      actualPoCount: procurement.actualPoCount,
      forecastPoCount: procurement.forecastPoCount,
      totalPbBudgetValue: decimalToMoneyString(procurement.totalPbBudgetValue),
      totalPoValue: decimalToMoneyString(procurement.totalPoValue),
      totalActualPoValue: decimalToMoneyString(procurement.totalActualPoValue),
      totalForecastPoValue: decimalToMoneyString(
        procurement.totalForecastPoValue,
      ),
      totalVariance: decimalToMoneyString(procurement.totalVariance),
      overBudgetItemCount: procurement.overBudgetItemCount,
    },
    reconciliation: {
      isBalanced: reconciliationBatch.isBalanced,
      totalPoValue: decimalToMoneyString(reconciliationBatch.totalPoValue),
      totalDistributed: decimalToMoneyString(
        reconciliationBatch.totalDistributed,
      ),
      totalVariance: decimalToMoneyString(reconciliationBatch.totalVariance),
      unbalancedCount: reconciliationBatch.unbalancedCount,
      items: reconciliationBatch.items.map((item) => {
        const source = reconciliationItems.find(
          (candidate) =>
            candidate.purchaseOrderItemId === item.purchaseOrderItemId,
        );

        return {
          purchaseOrderItemId: item.purchaseOrderItemId ?? "",
          poNumber: source?.poNumber ?? null,
          poValue: decimalToMoneyString(item.poValue),
          distributedTotal: decimalToMoneyString(item.distributedTotal),
          variance: decimalToMoneyString(item.variance),
          isBalanced: item.isBalanced,
          scheduleCount: item.scheduleCount,
        };
      }),
    },
    progress: {
      isComplete: incompleteContracts.length === 0,
      incompleteContracts,
    },
    hasDeficitAlert: liquidity.hasDeficitAlert,
    firstDeficitPeriod: liquidity.firstDeficitPeriod,
    warnings,
    closedPeriods: [...closedPeriodKeys]
      .map((key) => {
        const [year, month] = key.split("-");
        return { periodYear: Number(year), periodMonth: Number(month) };
      })
      .sort(
        (left, right) =>
          left.periodYear * 12 +
          left.periodMonth -
          (right.periodYear * 12 + right.periodMonth),
      ),
    generatedAt: new Date().toISOString(),
  };
}

/** Matriks arus kas proyek (read-only, dihitung on-the-fly). */
export async function getProjectCashFlow(
  userId: string,
  projectId: string,
  openingBalance = "0",
): Promise<CashFlowDTO> {
  await authorizeProjectAccess(userId, projectId, undefined, { mode: "read" });

  return computeProjectCashFlow(projectId, openingBalance);
}

function assertPeriodWithinProject(
  project: {
    cashFlowStartYear: number;
    cashFlowStartMonth: number;
    cashFlowEndYear: number;
    cashFlowEndMonth: number;
  },
  plan: { periodYear: number; periodMonth: number },
): void {
  const startIndex =
    project.cashFlowStartYear * 12 + project.cashFlowStartMonth;
  const endIndex = project.cashFlowEndYear * 12 + project.cashFlowEndMonth;
  const index = plan.periodYear * 12 + plan.periodMonth;

  if (index < startIndex || index > endIndex) {
    throw new ValidationError(
      `Periode ${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")} berada di luar rentang cash flow proyek (${project.cashFlowStartYear}-${String(project.cashFlowStartMonth).padStart(2, "0")} s.d. ${project.cashFlowEndYear}-${String(project.cashFlowEndMonth).padStart(2, "0")}).`,
    );
  }
}

export interface SaveProgressPlansResult {
  contractId: string;
  savedCount: number;
  deletedCount: number;
  firstPeriod: Period;
  lastPeriod: Period;
  finalCumulativeProgress: string;
}

type ProgressTarget = "PLAN" | "REALIZATION";

/**
 * Menyimpan progres kumulatif bulanan (rencana atau realisasi) dan
 * memvalidasi monotonisitas. Kedua target memakai governance periode tertutup
 * dan activity log yang sama; hanya tabel tujuan yang berbeda.
 */
async function saveProgressRows(
  userId: string,
  projectId: string,
  input: SaveProgressPlansInput,
  target: ProgressTarget,
): Promise<SaveProgressPlansResult> {
  const entityName =
    target === "PLAN" ? "MonthlyProgressPlan" : "MonthlyProgressRealization";
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "KEUANGAN"],
    {
      mode: "write",
    },
  );
  const parsed = saveProgressPlansSchema.parse(input);

  const contract = await db.contract.findFirst({
    where: { id: parsed.contractId, projectId },
  });

  if (!contract) {
    throw new NotFoundError("Kontrak tidak ditemukan pada proyek ini.");
  }

  for (const plan of parsed.plans) {
    assertFieldPermissions(
      access.effectiveRole,
      entityName,
      {
        periodYear: plan.periodYear,
        periodMonth: plan.periodMonth,
        cumulativeProgress: plan.cumulativeProgress,
      },
      "UPDATE",
    );
    assertPeriodWithinProject(access.project, plan);
  }

  const existingPlans =
    target === "PLAN"
      ? await db.monthlyProgressPlan.findMany({
          where: { contractId: parsed.contractId },
          orderBy: [{ periodYear: "asc" }, { periodMonth: "asc" }],
        })
      : await db.monthlyProgressRealization.findMany({
          where: { contractId: parsed.contractId },
          orderBy: [{ periodYear: "asc" }, { periodMonth: "asc" }],
        });

  const payloadKeys = new Set(
    parsed.plans.map(
      (plan) =>
        `${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")}`,
    ),
  );

  const closedPeriodKeys = await getClosedPeriodKeys(projectId);
  const existingByKey = new Map(
    existingPlans.map((plan) => [
      `${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")}`,
      plan,
    ]),
  );

  // Governance: progres pada periode tertutup (Snapshot) bersifat immutable.
  // Hanya nilai yang persis sama (tidak berubah) yang boleh ikut dikirim ulang.
  for (const existing of existingPlans) {
    const key = `${existing.periodYear}-${String(existing.periodMonth).padStart(2, "0")}`;
    const incoming = parsed.plans.find(
      (plan) =>
        plan.periodYear === existing.periodYear &&
        plan.periodMonth === existing.periodMonth,
    );
    const unchanged =
      incoming !== undefined &&
      new Decimal(incoming.cumulativeProgress).eq(existing.cumulativeProgress);

    if (
      isPeriodClosed(
        existing.periodYear,
        existing.periodMonth,
        closedPeriodKeys,
      ) &&
      !unchanged
    ) {
      throw new ConflictError(CLOSED_PROGRESS_MESSAGE, {
        contractId: parsed.contractId,
        periodYear: existing.periodYear,
        periodMonth: existing.periodMonth,
        isClosedPeriod: true,
      });
    }
  }

  // Bulan baru yang belum punya baris progres tetap tidak boleh dibuat pada
  // periode yang sudah ditutup.
  for (const plan of parsed.plans) {
    if (
      isPeriodClosed(plan.periodYear, plan.periodMonth, closedPeriodKeys) &&
      !existingPlans.some(
        (existing) =>
          existing.periodYear === plan.periodYear &&
          existing.periodMonth === plan.periodMonth,
      )
    ) {
      throw new ConflictError(CLOSED_PROGRESS_MESSAGE, {
        contractId: parsed.contractId,
        periodYear: plan.periodYear,
        periodMonth: plan.periodMonth,
        isClosedPeriod: true,
      });
    }
  }

  const mergedPlans = new Map<
    string,
    { periodYear: number; periodMonth: number; cumulativeProgress: string }
  >();

  for (const existing of existingPlans) {
    const key = `${existing.periodYear}-${String(existing.periodMonth).padStart(2, "0")}`;

    if (parsed.replaceMissing === true && !payloadKeys.has(key)) {
      continue;
    }

    mergedPlans.set(key, {
      periodYear: existing.periodYear,
      periodMonth: existing.periodMonth,
      cumulativeProgress: existing.cumulativeProgress.toString(),
    });
  }

  for (const plan of parsed.plans) {
    mergedPlans.set(
      `${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")}`,
      {
        periodYear: plan.periodYear,
        periodMonth: plan.periodMonth,
        cumulativeProgress: plan.cumulativeProgress,
      },
    );
  }

  const mergedList = [...mergedPlans.values()];

  try {
    calculateProgressDeltas(mergedList);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ValidationError(
        target === "PLAN"
          ? `Rencana progres tidak valid: ${error.message}`
          : `Realisasi progres tidak valid: ${error.message}`,
      );
    }

    throw error;
  }

  const deletedCount = await withTransaction(async (tx) => {
    let removed = 0;

    if (parsed.replaceMissing === true) {
      const existingKeys = new Set(
        existingPlans.map(
          (plan) =>
            `${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")}`,
        ),
      );
      const toDelete = existingPlans.filter((plan) => {
        const key = `${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")}`;
        return existingKeys.has(key) && !payloadKeys.has(key);
      });

      if (toDelete.length > 0) {
        const ids = toDelete.map((plan) => plan.id);
        const result =
          target === "PLAN"
            ? await tx.monthlyProgressPlan.deleteMany({ where: { id: { in: ids } } })
            : await tx.monthlyProgressRealization.deleteMany({
                where: { id: { in: ids } },
              });
        removed = result.count;
      }
    }

    for (const plan of parsed.plans) {
      const existing = existingByKey.get(
        `${plan.periodYear}-${String(plan.periodMonth).padStart(2, "0")}`,
      );

      // Jangan menyentuh baris periode tertutup yang nilainya tidak berubah.
      if (
        existing &&
        isPeriodClosed(
          existing.periodYear,
          existing.periodMonth,
          closedPeriodKeys,
        ) &&
        new Decimal(plan.cumulativeProgress).eq(existing.cumulativeProgress)
      ) {
        continue;
      }

      const where = {
        contractId_periodYear_periodMonth: {
          contractId: parsed.contractId,
          periodYear: plan.periodYear,
          periodMonth: plan.periodMonth,
        },
      };
      const data = {
        contractId: parsed.contractId,
        periodYear: plan.periodYear,
        periodMonth: plan.periodMonth,
        cumulativeProgress: plan.cumulativeProgress,
      };

      if (target === "PLAN") {
        await tx.monthlyProgressPlan.upsert({
          where,
          create: data,
          update: { cumulativeProgress: plan.cumulativeProgress },
        });
      } else {
        await tx.monthlyProgressRealization.upsert({
          where,
          create: data,
          update: { cumulativeProgress: plan.cumulativeProgress },
        });
      }
    }

    await logActivity(
      {
        userId,
        action: "UPDATE",
        entityName,
        entityId: parsed.contractId,
        oldValue: {
          plans: existingPlans.map((plan) => ({
            periodYear: plan.periodYear,
            periodMonth: plan.periodMonth,
            cumulativeProgress: decimalToString(plan.cumulativeProgress),
          })),
        },
        newValue: {
          target,
          plans: parsed.plans.map((plan) => ({
            periodYear: plan.periodYear,
            periodMonth: plan.periodMonth,
            cumulativeProgress: plan.cumulativeProgress,
          })),
          replaceMissing: parsed.replaceMissing === true,
          deletedCount: removed,
        },
      },
      tx,
    );

    return removed;
  });

  const sorted = [...parsed.plans].sort(
    (a, b) =>
      a.periodYear * 12 + a.periodMonth - (b.periodYear * 12 + b.periodMonth),
  );

  return {
    contractId: parsed.contractId,
    savedCount: parsed.plans.length,
    deletedCount,
    firstPeriod: {
      periodYear: sorted[0].periodYear,
      periodMonth: sorted[0].periodMonth,
    },
    lastPeriod: {
      periodYear: sorted[sorted.length - 1].periodYear,
      periodMonth: sorted[sorted.length - 1].periodMonth,
    },
    finalCumulativeProgress: sorted[sorted.length - 1].cumulativeProgress,
  };
}

/** Menyimpan rencana progres kumulatif bulanan dan memvalidasi monotonisitas. */
export async function saveMonthlyProgressPlans(
  userId: string,
  projectId: string,
  input: SaveProgressPlansInput,
): Promise<SaveProgressPlansResult> {
  return saveProgressRows(userId, projectId, input, "PLAN");
}

/** Menyimpan realisasi progres kumulatif bulanan dan memvalidasi monotonisitas. */
export async function saveMonthlyProgressRealizations(
  userId: string,
  projectId: string,
  input: SaveProgressPlansInput,
): Promise<SaveProgressPlansResult> {
  return saveProgressRows(userId, projectId, input, "REALIZATION");
}

export interface PeriodSnapshotDTO {
  id: string;
  projectId: string;
  snapshotName: string;
  periodYear: number;
  periodMonth: number;
  createdBy: string;
  createdAt: string;
  payload?: unknown;
}

export interface PeriodSnapshotSummaryDTO {
  id: string;
  snapshotName: string;
  periodYear: number;
  periodMonth: number;
  createdBy: string;
  createdAt: string;
  validation: unknown;
}

function readValidation(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }

  return (payload as { validation?: unknown }).validation ?? null;
}

/** Tutup periode: membekukan matriks cash flow & pengadaan ke `PeriodSnapshot`. */
export async function createPeriodSnapshot(
  userId: string,
  projectId: string,
  input: CreateSnapshotInput,
): Promise<PeriodSnapshotDTO> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "KEUANGAN"],
    {
      mode: "write",
    },
  );
  const parsed = createSnapshotSchema.parse(input);

  assertFieldPermissions(
    access.effectiveRole,
    "PeriodSnapshot",
    parsed,
    "CREATE",
  );

  const duplicate = await db.periodSnapshot.findUnique({
    where: {
      projectId_snapshotName: { projectId, snapshotName: parsed.snapshotName },
    },
  });

  if (duplicate) {
    throw new ConflictError(
      `Snapshot dengan nama "${parsed.snapshotName}" sudah ada.`,
    );
  }

  const cashFlow = await computeProjectCashFlow(projectId);
  const procurement = cashFlow.procurement;

  const payload = {
    snapshotName: parsed.snapshotName,
    periodYear: parsed.periodYear,
    periodMonth: parsed.periodMonth,
    frozenAt: new Date().toISOString(),
    project: cashFlow.project,
    months: cashFlow.months,
    totals: cashFlow.totals,
    contracts: cashFlow.contracts,
    items: cashFlow.items,
    closedPeriods: cashFlow.closedPeriods,
    procurement,
    reconciliation: cashFlow.reconciliation,
    liquidity: {
      openingBalance: cashFlow.openingBalance,
      hasDeficitAlert: cashFlow.hasDeficitAlert,
      firstDeficitPeriod: cashFlow.firstDeficitPeriod,
    },
    validation: {
      isBalancedCq: cashFlow.reconciliation.isBalanced,
      unbalancedItemIds: cashFlow.reconciliation.items
        .filter((item) => !item.isBalanced)
        .map((item) => item.purchaseOrderItemId),
      progressComplete: cashFlow.progress.isComplete,
      incompleteContracts: cashFlow.progress.incompleteContracts,
      hasDeficitAlert: cashFlow.hasDeficitAlert,
    },
    warnings: cashFlow.warnings,
  };

  const snapshot = await withTransaction(async (tx) => {
    const created = await tx.periodSnapshot.create({
      data: {
        projectId,
        snapshotName: parsed.snapshotName,
        periodYear: parsed.periodYear,
        periodMonth: parsed.periodMonth,
        payloadJson: asJsonValue(payload),
        createdById: userId,
      },
    });

    await logActivity(
      {
        userId,
        action: "CREATE",
        entityName: "PeriodSnapshot",
        entityId: created.id,
        newValue: {
          projectId,
          snapshotName: created.snapshotName,
          periodYear: created.periodYear,
          periodMonth: created.periodMonth,
          totals: cashFlow.totals,
          reconciliation: {
            isBalanced: cashFlow.reconciliation.isBalanced,
            totalVariance: cashFlow.reconciliation.totalVariance,
          },
        },
      },
      tx,
    );

    return created;
  });

  return {
    id: snapshot.id,
    projectId: snapshot.projectId,
    snapshotName: snapshot.snapshotName,
    periodYear: snapshot.periodYear,
    periodMonth: snapshot.periodMonth,
    createdBy: snapshot.createdById,
    createdAt: snapshot.createdAt.toISOString(),
    payload,
  };
}

export async function listPeriodSnapshots(
  userId: string,
  projectId: string,
): Promise<PeriodSnapshotSummaryDTO[]> {
  await authorizeProjectAccess(userId, projectId, undefined, { mode: "read" });

  const snapshots = await db.periodSnapshot.findMany({
    where: { projectId },
    orderBy: [
      { periodYear: "desc" },
      { periodMonth: "desc" },
      { createdAt: "desc" },
    ],
    select: {
      id: true,
      snapshotName: true,
      periodYear: true,
      periodMonth: true,
      createdById: true,
      createdAt: true,
      payloadJson: true,
    },
  });

  return snapshots.map((snapshot) => ({
    id: snapshot.id,
    snapshotName: snapshot.snapshotName,
    periodYear: snapshot.periodYear,
    periodMonth: snapshot.periodMonth,
    createdBy: snapshot.createdById,
    createdAt: snapshot.createdAt.toISOString(),
    validation: readValidation(snapshot.payloadJson),
  }));
}

export async function getPeriodSnapshot(
  userId: string,
  projectId: string,
  snapshotId: string,
): Promise<PeriodSnapshotDTO> {
  await authorizeProjectAccess(userId, projectId, undefined, { mode: "read" });

  const snapshot = await db.periodSnapshot.findFirst({
    where: { id: snapshotId, projectId },
  });

  if (!snapshot) {
    throw new NotFoundError("Snapshot periode tidak ditemukan.");
  }

  return {
    id: snapshot.id,
    projectId: snapshot.projectId,
    snapshotName: snapshot.snapshotName,
    periodYear: snapshot.periodYear,
    periodMonth: snapshot.periodMonth,
    createdBy: snapshot.createdById,
    createdAt: snapshot.createdAt.toISOString(),
    payload: snapshot.payloadJson,
  };
}

export interface PeriodReopenDTO {
  id: string;
  projectId: string;
  periodYear: number;
  periodMonth: number;
  reason: string;
  reopenedBy: string;
  reopenedAt: string;
}

/**
 * Prosedur darurat buka kembali periode yang sudah ditutup (Snapshot).
 * Hanya ADMIN dan DIREKSI yang diizinkan; alasan wajib diisi dan tercatat di
 * ActivityLog. Payload snapshot lama tetap immutable (tidak diubah/dihapus).
 */
export async function reopenPeriod(
  userId: string,
  projectId: string,
  input: ReopenPeriodInput,
): Promise<PeriodReopenDTO> {
  const access = await authorizeProjectAccess(
    userId,
    projectId,
    ["ADMIN", "DIREKSI"],
    { mode: "write", allowDireksiWrite: true },
  );

  // Prosedur darurat ini khusus role global ADMIN atau DIREKSI.
  if (access.user.role !== "ADMIN" && access.user.role !== "DIREKSI") {
    throw new ForbiddenError(
      "Hanya ADMIN atau DIREKSI yang dapat membuka kembali periode tertutup.",
      { role: access.user.role },
    );
  }

  const parsed = reopenPeriodSchema.parse(input);

  const reopened = await withTransaction(async (tx) => {
    const closedPeriodKeys = await getClosedPeriodKeys(projectId, tx);

    if (!isPeriodClosed(parsed.periodYear, parsed.periodMonth, closedPeriodKeys)) {
      throw new ConflictError(
        "Periode yang dipilih tidak sedang ditutup (tidak ada Snapshot aktif).",
        { periodYear: parsed.periodYear, periodMonth: parsed.periodMonth },
      );
    }

    const created = await tx.periodReopen.create({
      data: {
        projectId,
        periodYear: parsed.periodYear,
        periodMonth: parsed.periodMonth,
        reason: parsed.reason,
        reopenedById: userId,
      },
    });

    await logActivity(
      {
        userId,
        action: "CREATE",
        entityName: "PeriodReopen",
        entityId: created.id,
        oldValue: {
          projectId,
          periodKey: periodLockKey(parsed.periodYear, parsed.periodMonth),
          status: "CLOSED",
        },
        newValue: {
          projectId,
          periodYear: created.periodYear,
          periodMonth: created.periodMonth,
          periodKey: periodLockKey(created.periodYear, created.periodMonth),
          reason: created.reason,
          reopenedByRole: access.user.role,
          status: "OPEN",
        },
      },
      tx,
    );

    return created;
  });

  return {
    id: reopened.id,
    projectId: reopened.projectId,
    periodYear: reopened.periodYear,
    periodMonth: reopened.periodMonth,
    reason: reopened.reason,
    reopenedBy: reopened.reopenedById,
    reopenedAt: reopened.reopenedAt.toISOString(),
  };
}

export interface PortfolioMonthDTO {
  periodYear: number;
  periodMonth: number;
  totalCashIn: string;
  totalCashOut: string;
  nettCashFlow: string;
  cumulativeCashBalance: string;
  isCumulativeDeficit: boolean;
  /** Cash In realisasi (neto progres) dari Realisasi Progres Kumulatif. */
  cashInRealized: string;
  /** Cash Out rencana: termin/jadwal belum dibayar yang sudah bertanggal. */
  cashOutPlanned: string;
  /** Cash Out realisasi: termin/jadwal LUNAS yang sudah bertanggal. */
  cashOutRealized: string;
  /** Nett Cash Flow realisasi = Cash In realisasi − Cash Out realisasi. */
  nettCashFlowRealized: string;
  /** Saldo kas kumulatif realisasi (mulai 0). */
  cumulativeCashBalanceRealized: string;
  /** Saldo kas kumulatif realisasi negatif pada bulan ini. */
  isRealizedDeficit: boolean;
}

export interface PortfolioProjectSummaryDTO {
  projectId: string;
  code: string;
  name: string;
  status: string;
  contractValue: string;
  totalPbBudgetValue: string;
  totalPoValue: string;
  budgetItemCount: number;
  poCount: number;
  totalCashIn: string;
  totalCashOut: string;
  closingCashBalance: string;
  hasDeficitAlert: boolean;
  isBalancedCq: boolean;
  /** Cash In realisasi dari Realisasi Progres Kumulatif. */
  totalCashInRealized: string;
  /** Cash Out rencana (termin belum dibayar + jadwal legacy belum lunas). */
  totalCashOutPlanned: string;
  /** Cash Out realisasi (termin LUNAS + jadwal legacy lunas). */
  totalCashOutRealized: string;
  /** Saldo kas realisasi = Cash In realisasi − Cash Out realisasi. */
  closingCashBalanceRealized: string;
}

export interface PortfolioSummaryDTO {
  projects: PortfolioProjectSummaryDTO[];
  months: PortfolioMonthDTO[];
  totals: {
    projectCount: number;
    contractValue: string;
    totalPbBudgetValue: string;
    totalPoValue: string;
    /** Cash In rencana. */
    totalCashIn: string;
    /** Cash Out total (rencana + realisasi) yang sudah bertanggal. */
    totalCashOut: string;
    /** Saldo kas akhir proyeksi = Cash In rencana − Cash Out total. */
    closingCashBalance: string;
    deficitProjectCount: number;
    unbalancedProjectCount: number;
    /** Cash In realisasi. */
    totalCashInRealized: string;
    /** Cash Out rencana yang sudah bertanggal. */
    totalCashOutPlanned: string;
    /** Cash Out realisasi yang sudah bertanggal. */
    totalCashOutRealized: string;
    /** Nett Cash Flow realisasi = Cash In realisasi − Cash Out realisasi. */
    nettCashFlowRealized: string;
    /** Saldo kas akhir realisasi = Cash In realisasi − Cash Out realisasi. */
    closingCashBalanceRealized: string;
    /** Kewajiban bayar yang belum memiliki tanggal efektif (di luar kurva). */
    undatedCashOut: string;
  };
  generatedAt: string;
}

/**
 * Ringkasan portofolio lintas proyek untuk Dashboard eksekutif.
 * ADMIN/DIREKSI melihat seluruh proyek; role lain hanya proyek yang ditugaskan.
 */
export async function getPortfolioSummary(
  userId: string,
): Promise<PortfolioSummaryDTO> {
  const user = await authorizeGlobalAccess(userId, []);
  const isGlobal = user.role === "ADMIN" || user.role === "DIREKSI";

  const projects = await db.project.findMany({
    where: isGlobal ? {} : { members: { some: { userId } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
    include: { contracts: { select: { contractValue: true } } },
  });

  const summaries: PortfolioProjectSummaryDTO[] = [];
  let totalContractValue = new Decimal(0);
  let totalPb = new Decimal(0);
  let totalPo = new Decimal(0);
  // Total seluruh termin (termasuk yang belum bertanggal) untuk deteksi selisih kurva.
  let totalCashOutAllTerms = new Decimal(0);

  const monthMap = new Map<
    number,
    {
      periodYear: number;
      periodMonth: number;
      cashInPlanned: Decimal;
      cashInRealized: Decimal;
      cashOutPlanned: Decimal;
      cashOutRealized: Decimal;
    }
  >();

  const applySeries = (
    rows: readonly CashFlowSeriesAmountRow[],
    field:
      | "cashInPlanned"
      | "cashInRealized"
      | "cashOutPlanned"
      | "cashOutRealized",
  ): void => {
    for (const row of rows) {
      const index = row.periodYear * 12 + row.periodMonth;
      const existing = monthMap.get(index) ?? {
        periodYear: row.periodYear,
        periodMonth: row.periodMonth,
        cashInPlanned: new Decimal(0),
        cashInRealized: new Decimal(0),
        cashOutPlanned: new Decimal(0),
        cashOutRealized: new Decimal(0),
      };

      existing[field] = existing[field].plus(row.amount);
      monthMap.set(index, existing);
    }
  };

  for (const project of projects) {
    const cashFlow = await computeProjectCashFlow(project.id);
    const contractValue = sumMoney(
      project.contracts.map((contract) => contract.contractValue.toString()),
    );

    totalContractValue = totalContractValue.plus(contractValue);
    totalPb = totalPb.plus(cashFlow.procurement.totalPbBudgetValue);
    totalPo = totalPo.plus(cashFlow.procurement.totalPoValue);
    totalCashOutAllTerms = totalCashOutAllTerms
      .plus(cashFlow.totals.totalCashOutPlanned)
      .plus(cashFlow.totals.totalCashOutRealized);

    const series = buildCashFlowSeriesAmounts({
      months: cashFlow.months,
      contracts: cashFlow.contracts,
      items: cashFlow.items,
    });

    applySeries(series.cashInRencana, "cashInPlanned");
    applySeries(series.cashInRealisasi, "cashInRealized");
    applySeries(series.cashOutRencana, "cashOutPlanned");
    applySeries(series.cashOutRealisasi, "cashOutRealized");

    const closingCashBalanceRealized = new Decimal(
      cashFlow.totals.totalCashInRealized,
    ).minus(cashFlow.totals.totalCashOutRealized);

    summaries.push({
      projectId: project.id,
      code: project.code,
      name: project.name,
      status: project.status,
      contractValue: decimalToMoneyString(contractValue),
      totalPbBudgetValue: cashFlow.procurement.totalPbBudgetValue,
      totalPoValue: cashFlow.procurement.totalPoValue,
      budgetItemCount: cashFlow.procurement.budgetItemCount,
      poCount: cashFlow.procurement.poCount,
      totalCashIn: cashFlow.totals.totalCashIn,
      totalCashOut: cashFlow.totals.totalCashOut,
      closingCashBalance: cashFlow.totals.closingCashBalance,
      hasDeficitAlert: cashFlow.hasDeficitAlert,
      isBalancedCq: cashFlow.reconciliation.isBalanced,
      totalCashInRealized: cashFlow.totals.totalCashInRealized,
      totalCashOutPlanned: cashFlow.totals.totalCashOutPlanned,
      totalCashOutRealized: cashFlow.totals.totalCashOutRealized,
      closingCashBalanceRealized:
        decimalToMoneyString(closingCashBalanceRealized),
    });
  }

  const portfolioCashFlow = buildPortfolioCashFlowMatrix(
    [...monthMap.values()].map((row) => ({
      periodYear: row.periodYear,
      periodMonth: row.periodMonth,
      cashInPlanned: row.cashInPlanned,
      cashInRealized: row.cashInRealized,
      cashOutPlanned: row.cashOutPlanned,
      cashOutRealized: row.cashOutRealized,
    })),
  );

  // Termin tanpa tanggal efektif tidak masuk kurva; tampilkan selisihnya agar
  // angka KPI Cash Out tidak tampak berbeda tanpa penjelasan.
  const undatedCashOut = Decimal.max(
    totalCashOutAllTerms.minus(portfolioCashFlow.totals.cashOutTotal),
    new Decimal(0),
  );

  const months: PortfolioMonthDTO[] = portfolioCashFlow.months.map(
    (month) => ({
      periodYear: month.periodYear,
      periodMonth: month.periodMonth,
      totalCashIn: decimalToMoneyString(month.cashInPlanned),
      totalCashOut: decimalToMoneyString(month.cashOutTotal),
      nettCashFlow: decimalToMoneyString(month.nettProjected),
      cumulativeCashBalance: decimalToMoneyString(
        month.cumulativeBalanceProjected,
      ),
      isCumulativeDeficit: month.isCumulativeDeficit,
      cashInRealized: decimalToMoneyString(month.cashInRealized),
      cashOutPlanned: decimalToMoneyString(month.cashOutPlanned),
      cashOutRealized: decimalToMoneyString(month.cashOutRealized),
      nettCashFlowRealized: decimalToMoneyString(month.nettRealized),
      cumulativeCashBalanceRealized: decimalToMoneyString(
        month.cumulativeBalanceRealized,
      ),
      isRealizedDeficit: month.isRealizedDeficit,
    }),
  );

  return {
    projects: summaries,
    months,
    totals: {
      projectCount: projects.length,
      contractValue: decimalToMoneyString(totalContractValue),
      totalPbBudgetValue: decimalToMoneyString(totalPb),
      totalPoValue: decimalToMoneyString(totalPo),
      totalCashIn: decimalToMoneyString(portfolioCashFlow.totals.cashInPlanned),
      totalCashOut: decimalToMoneyString(portfolioCashFlow.totals.cashOutTotal),
      closingCashBalance: decimalToMoneyString(
        portfolioCashFlow.totals.closingBalanceProjected,
      ),
      deficitProjectCount: summaries.filter(
        (summary) => summary.hasDeficitAlert,
      ).length,
      unbalancedProjectCount: summaries.filter(
        (summary) => !summary.isBalancedCq,
      ).length,
      totalCashInRealized: decimalToMoneyString(
        portfolioCashFlow.totals.cashInRealized,
      ),
      totalCashOutPlanned: decimalToMoneyString(
        portfolioCashFlow.totals.cashOutPlanned,
      ),
      totalCashOutRealized: decimalToMoneyString(
        portfolioCashFlow.totals.cashOutRealized,
      ),
      nettCashFlowRealized: decimalToMoneyString(
        portfolioCashFlow.totals.nettRealized,
      ),
      closingCashBalanceRealized: decimalToMoneyString(
        portfolioCashFlow.totals.closingBalanceRealized,
      ),
      undatedCashOut: decimalToMoneyString(undatedCashOut),
    },
    generatedAt: new Date().toISOString(),
  };
}
