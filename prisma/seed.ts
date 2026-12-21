import { PrismaClient, type SystemRole } from '@prisma/client';
import { compare, hash } from 'bcryptjs';
import Decimal from 'decimal.js';
import { addDays } from 'date-fns';

import {
  calculateLiquidityMatrix,
  calculatePortfolioCashIn,
  calculateProgressDeltas,
  periodFromDate,
  reconcileCashOutBatch,
  toCashInPeriodAmounts,
} from '../src/core/engine/index';

const prisma = new PrismaClient();

const DEMO_PASSWORD = process.env.DEMO_ACCOUNT_PASSWORD?.trim() || 'f2m12345';
const BCRYPT_COST = resolveBcryptCost();
const PROJECT_CODE = 'F2M-FMR-001';

const ADMIN_USERNAME = process.env.ADMIN_USERNAME?.trim() || 'admin';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL?.trim() || 'admin@f2m.co.id';
const ADMIN_NAME = process.env.ADMIN_NAME?.trim() || 'Administrator Sistem';

function resolveBcryptCost(): number {
  const raw = process.env.BCRYPT_COST?.trim();
  const parsed = raw === undefined || raw === '' ? Number.NaN : Number.parseInt(raw, 10);

  return Number.isInteger(parsed) && parsed >= 8 && parsed <= 15 ? parsed : 10;
}

interface DemoUser {
  username: string;
  email: string;
  name: string;
  role: SystemRole;
}

const DEMO_USERS: readonly DemoUser[] = [
  { username: 'admin', email: 'admin@f2m.co.id', name: 'Administrator Sistem', role: 'ADMIN' },
  { username: 'direksi', email: 'direksi@f2m.co.id', name: 'Direksi F2M', role: 'DIREKSI' },
  { username: 'pic', email: 'pic@f2m.co.id', name: 'PIC Proyek', role: 'PIC_PROYEK' },
  { username: 'pm', email: 'pm@f2m.co.id', name: 'PM Proyek', role: 'PM_PROYEK' },
  { username: 'purchasing', email: 'purchasing@f2m.co.id', name: 'Staf Purchasing', role: 'PURCHASING' },
  { username: 'keuangan', email: 'keuangan@f2m.co.id', name: 'Staf Keuangan', role: 'KEUANGAN' },
];

const DIVISIONS = [
  { code: 'A', name: 'PEKERJAAN PERSIAPAN', sortOrder: 1 },
  { code: 'B', name: 'PEKERJAAN SIPIL & STRUKTUR', sortOrder: 2 },
  { code: 'C', name: 'PEKERJAAN ARSITEKTUR', sortOrder: 3 },
  { code: 'D', name: 'PEKERJAAN MEP', sortOrder: 4 },
  { code: 'E', name: 'PEKERJAAN LUAR & PENUNJANG', sortOrder: 5 },
] as const;

interface SeedContract {
  type: 'UTAMA' | 'ADDENDUM';
  name: string;
  contractValue: string;
  dpPercentage: string;
  retentionPercentage: string;
  dpPaymentYear: number;
  dpPaymentMonth: number;
  signedDate: string;
  sortOrder: number;
}

const CONTRACTS: readonly SeedContract[] = [
  {
    type: 'UTAMA',
    name: 'Kontrak Utama',
    contractValue: '68376899600.00',
    dpPercentage: '20.00',
    retentionPercentage: '5.00',
    dpPaymentYear: 2026,
    dpPaymentMonth: 4,
    signedDate: '2026-03-30',
    sortOrder: 0,
  },
  {
    type: 'ADDENDUM',
    name: 'Addendum I',
    contractValue: '14600000000.00',
    dpPercentage: '20.00',
    retentionPercentage: '5.00',
    dpPaymentYear: 2026,
    dpPaymentMonth: 9,
    signedDate: '2026-09-01',
    sortOrder: 1,
  },
];

interface SeedPurchaseOrder {
  poNumber: string | null;
  isForecast: boolean;
  brand: string | null;
  supplierName: string | null;
  poValue: string;
  /** Hanya untuk data demo: membagi termin awal menjadi DP dan pelunasan. */
  dpPercentage: string;
  mosTargetDate: string | null;
}

interface SeedBudgetItem {
  divisionCode: string;
  itemCode: string;
  description: string;
  specification: string;
  pbBudgetValue: string;
  pnValue: string;
  sortOrder: number;
  purchaseOrders: readonly SeedPurchaseOrder[];
}

const BUDGET_ITEMS: readonly SeedBudgetItem[] = [
  {
    divisionCode: 'A',
    itemCode: 'A-01',
    description: 'Mobilisasi & Persiapan Lahan',
    specification: 'Mobilisasi alat berat, direksi keet, pagar proyek',
    pbBudgetValue: '850000000.00',
    pnValue: '860000000.00',
    sortOrder: 1,
    purchaseOrders: [
      {
        poNumber: 'PO/FMR/2026/001',
        isForecast: false,
        brand: 'Lokal',
        supplierName: 'PT. Mitra Konstruksi Papua',
        poValue: '845500000.00',
        dpPercentage: '20.00',
        mosTargetDate: '2026-06-15',
      },
    ],
  },
  {
    divisionCode: 'B',
    itemCode: 'B-01',
    description: 'Besi Beton Ulir D13',
    specification: 'BJTS 420B, panjang 12 m',
    pbBudgetValue: '1200000000.00',
    pnValue: '1250000000.00',
    sortOrder: 1,
    purchaseOrders: [
      {
        poNumber: 'PO/FMR/2026/011',
        isForecast: false,
        brand: 'Krakatau Steel',
        supplierName: 'PT. Baja Nusantara',
        poValue: '750000000.00',
        dpPercentage: '20.00',
        mosTargetDate: '2026-07-20',
      },
      {
        poNumber: 'PO/FMR/2026/012',
        isForecast: false,
        brand: 'Gunung Garuda',
        supplierName: 'CV. Sumber Logam',
        poValue: '450000000.00',
        dpPercentage: '15.00',
        mosTargetDate: '2026-08-05',
      },
    ],
  },
  {
    divisionCode: 'C',
    itemCode: 'C-01',
    description: 'Kusen Aluminium & Kaca Tempered',
    specification: 'Profil Alexindo 4 inci, kaca tempered 8 mm',
    pbBudgetValue: '1300000000.00',
    pnValue: '1350000000.00',
    sortOrder: 1,
    purchaseOrders: [
      {
        poNumber: null,
        isForecast: true,
        brand: 'Alexindo',
        supplierName: 'PT. Kaca Prima',
        poValue: '1234567890.00',
        dpPercentage: '20.00',
        mosTargetDate: '2026-11-10',
      },
    ],
  },
  {
    divisionCode: 'D',
    itemCode: 'D-01',
    description: 'Unit AC Cassette 5 PK',
    specification: 'Inverter R410A termasuk instalasi & commissioning',
    pbBudgetValue: '5000000000.00',
    pnValue: '5200000000.00',
    sortOrder: 1,
    purchaseOrders: [
      {
        poNumber: null,
        isForecast: true,
        brand: 'Daikin',
        supplierName: 'PT. Dingin Sejahtera',
        poValue: '4475852120.00',
        dpPercentage: '30.00',
        mosTargetDate: '2027-02-15',
      },
    ],
  },
  {
    divisionCode: 'E',
    itemCode: 'E-01',
    description: 'Equipment Fire Alarm',
    specification: 'Addressable fire alarm system + aksesori',
    pbBudgetValue: '900000000.00',
    pnValue: '950000000.00',
    sortOrder: 1,
    purchaseOrders: [
      {
        poNumber: 'PO/FMR/2026/021',
        isForecast: false,
        brand: 'Honeywell',
        supplierName: 'PT. Proteksi Api',
        poValue: '756881000.00',
        dpPercentage: '20.00',
        mosTargetDate: '2027-04-10',
      },
    ],
  },
];

const PROGRESS_PLANS: Readonly<Record<string, ReadonlyArray<{ year: number; month: number; cumulative: string }>>> = {
  'Kontrak Utama': [
    { year: 2026, month: 5, cumulative: '5.0000' },
    { year: 2026, month: 6, cumulative: '10.0000' },
    { year: 2026, month: 7, cumulative: '16.0000' },
    { year: 2026, month: 8, cumulative: '23.0000' },
    { year: 2026, month: 9, cumulative: '31.0000' },
    { year: 2026, month: 10, cumulative: '39.0000' },
    { year: 2026, month: 11, cumulative: '47.0000' },
    { year: 2026, month: 12, cumulative: '55.0000' },
    { year: 2027, month: 1, cumulative: '62.0000' },
    { year: 2027, month: 2, cumulative: '69.0000' },
    { year: 2027, month: 3, cumulative: '76.0000' },
    { year: 2027, month: 4, cumulative: '83.0000' },
    { year: 2027, month: 5, cumulative: '89.0000' },
    { year: 2027, month: 6, cumulative: '94.0000' },
    { year: 2027, month: 7, cumulative: '97.0000' },
    { year: 2027, month: 8, cumulative: '99.0000' },
    { year: 2027, month: 9, cumulative: '100.0000' },
  ],
  'Addendum I': [
    { year: 2026, month: 10, cumulative: '5.0000' },
    { year: 2026, month: 11, cumulative: '12.0000' },
    { year: 2026, month: 12, cumulative: '20.0000' },
    { year: 2027, month: 1, cumulative: '28.0000' },
    { year: 2027, month: 2, cumulative: '37.0000' },
    { year: 2027, month: 3, cumulative: '46.0000' },
    { year: 2027, month: 4, cumulative: '55.0000' },
    { year: 2027, month: 5, cumulative: '64.0000' },
    { year: 2027, month: 6, cumulative: '72.0000' },
    { year: 2027, month: 7, cumulative: '80.0000' },
    { year: 2027, month: 8, cumulative: '87.0000' },
    { year: 2027, month: 9, cumulative: '93.0000' },
    { year: 2027, month: 10, cumulative: '97.0000' },
    { year: 2027, month: 11, cumulative: '100.0000' },
  ],
};

function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function optionalDateOnly(value: string | null): Date | null {
  return value === null ? null : dateOnly(value);
}

/**
 * Mode produksi: hanya menyiapkan akun ADMIN awal.
 *
 * `upsert` menjaga seeder idempoten. Password hanya di-set saat akun dibuat
 * (atau saat `ADMIN_RESET_PASSWORD=true`) agar perubahan password dari UI tidak
 * tertimpa setiap container restart.
 */
async function seedProductionAdmin(): Promise<void> {
  const plainPassword = process.env.ADMIN_PASSWORD ?? process.env.DEMO_ACCOUNT_PASSWORD ?? '';

  if (plainPassword.length < 8) {
    throw new Error(
      'ADMIN_PASSWORD wajib diisi minimal 8 karakter pada NODE_ENV=production (atau gunakan DEMO_ACCOUNT_PASSWORD).',
    );
  }

  const passwordHash = await hash(plainPassword, BCRYPT_COST);
  const resetPassword = process.env.ADMIN_RESET_PASSWORD?.trim().toLowerCase() === 'true';

  const admin = await prisma.user.upsert({
    where: { username: ADMIN_USERNAME },
    create: {
      username: ADMIN_USERNAME,
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
      passwordHash,
      role: 'ADMIN',
      isActive: true,
    },
    update: {
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
      role: 'ADMIN',
      isActive: true,
      ...(resetPassword ? { passwordHash } : {}),
    },
  });

  console.log('Seeder produksi selesai.');
  console.log(`Akun admin : ${admin.username} (${admin.email ?? 'tanpa email'})`);
  console.log(
    resetPassword
      ? 'Password admin diperbarui dari ADMIN_PASSWORD (ADMIN_RESET_PASSWORD=true).'
      : 'Password admin tidak diubah (set ADMIN_RESET_PASSWORD=true untuk memaksa pembaruan).',
  );
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    await seedProductionAdmin();
    return;
  }

  console.log('Mulai seeder demo Gelombang 2 — F2M Schedule MOS & Cash Flow');
  console.log('-----------------------------------------------------------');

  // Import bcryptjs secara statis; hash dihitung sekali untuk seluruh akun demo.
  const passwordHash = await hash(DEMO_PASSWORD, BCRYPT_COST);

  const seeded = await prisma.$transaction(
    async (tx) => {
      // 1. Akun demo per role
      const users = new Map<string, string>();

      for (const demoUser of DEMO_USERS) {
        const user = await tx.user.upsert({
          where: { username: demoUser.username },
          create: {
            username: demoUser.username,
            email: demoUser.email,
            name: demoUser.name,
            passwordHash,
            role: demoUser.role,
            isActive: true,
          },
          update: {
            email: demoUser.email,
            name: demoUser.name,
            passwordHash,
            role: demoUser.role,
            isActive: true,
          },
        });

        users.set(demoUser.username, user.id);
      }

      if (!(await compare(DEMO_PASSWORD, passwordHash))) {
        throw new Error('Hash password demo tidak konsisten.');
      }

      // 2. Proyek sampel
      const project = await tx.project.upsert({
        where: { code: PROJECT_CODE },
        create: {
          code: PROJECT_CODE,
          name: 'Fairfield Merauke - Sampel',
          location: 'Merauke, Papua Selatan',
          ownerName: 'PT. Alkonusa Teknik Inti',
          status: 'AKTIF',
          startDate: dateOnly('2026-01-05'),
          cashFlowStartYear: 2026,
          cashFlowStartMonth: 1,
          cashFlowEndYear: 2027,
          cashFlowEndMonth: 12,
        },
        update: {
          name: 'Fairfield Merauke - Sampel',
          location: 'Merauke, Papua Selatan',
          ownerName: 'PT. Alkonusa Teknik Inti',
          status: 'AKTIF',
          startDate: dateOnly('2026-01-05'),
          cashFlowStartYear: 2026,
          cashFlowStartMonth: 1,
          cashFlowEndYear: 2027,
          cashFlowEndMonth: 12,
        },
      });

      // 3. Lima divisi pekerjaan standar
      const divisions = new Map<string, string>();

      for (const division of DIVISIONS) {
        const created = await tx.division.upsert({
          where: { projectId_code: { projectId: project.id, code: division.code } },
          create: {
            projectId: project.id,
            code: division.code,
            name: division.name,
            sortOrder: division.sortOrder,
          },
          update: { name: division.name, sortOrder: division.sortOrder },
        });

        divisions.set(division.code, created.id);
      }

      // 4. Kontrak utama & addendum
      const contracts = new Map<string, string>();

      for (const contract of CONTRACTS) {
        const created = await tx.contract.upsert({
          where: {
            projectId_type_name: {
              projectId: project.id,
              type: contract.type,
              name: contract.name,
            },
          },
          create: {
            projectId: project.id,
            type: contract.type,
            name: contract.name,
            contractValue: contract.contractValue,
            dpPercentage: contract.dpPercentage,
            retentionPercentage: contract.retentionPercentage,
            dpPaymentYear: contract.dpPaymentYear,
            dpPaymentMonth: contract.dpPaymentMonth,
            signedDate: dateOnly(contract.signedDate),
            sortOrder: contract.sortOrder,
          },
          update: {
            contractValue: contract.contractValue,
            dpPercentage: contract.dpPercentage,
            retentionPercentage: contract.retentionPercentage,
            dpPaymentYear: contract.dpPaymentYear,
            dpPaymentMonth: contract.dpPaymentMonth,
            signedDate: dateOnly(contract.signedDate),
            sortOrder: contract.sortOrder,
          },
        });

        contracts.set(contract.name, created.id);
      }

      // 5. Keanggotaan tim operasional
      for (const username of ['lapangan', 'purchasing', 'keuangan']) {
        const userId = users.get(username);
        const demoUser = DEMO_USERS.find((candidate) => candidate.username === username);

        if (!userId || !demoUser) {
          throw new Error(`Pengguna demo ${username} gagal dibuat.`);
        }

        await tx.projectMember.upsert({
          where: { projectId_userId: { projectId: project.id, userId } },
          create: { projectId: project.id, userId, projectRole: demoUser.role },
          update: { projectRole: demoUser.role },
        });
      }

      // 6. Bersihkan PO, jadwal, dan progres milik proyek sampel agar seed deterministik
      await tx.purchaseOrderItem.deleteMany({
        where: { budgetItem: { projectId: project.id } },
      });
      await tx.monthlyProgressPlan.deleteMany({
        where: { contract: { projectId: project.id } },
      });

      // 7. Item anggaran + PO (termasuk Split PO & forecast) + jadwal cash out
      let scheduleCount = 0;
      const purchaseOrderIds: string[] = [];

      for (const item of BUDGET_ITEMS) {
        const divisionId = divisions.get(item.divisionCode);

        if (!divisionId) {
          throw new Error(`Divisi ${item.divisionCode} tidak ditemukan.`);
        }

        const budgetItem = await tx.materialBudgetItem.upsert({
          where: { projectId_itemCode: { projectId: project.id, itemCode: item.itemCode } },
          create: {
            projectId: project.id,
            divisionId,
            itemCode: item.itemCode,
            description: item.description,
            specification: item.specification,
            pbBudgetValue: item.pbBudgetValue,
            pnValue: item.pnValue,
            sortOrder: item.sortOrder,
          },
          update: {
            divisionId,
            description: item.description,
            specification: item.specification,
            pbBudgetValue: item.pbBudgetValue,
            pnValue: item.pnValue,
            sortOrder: item.sortOrder,
          },
        });

        for (const order of item.purchaseOrders) {
          const purchaseOrder = await tx.purchaseOrderItem.create({
            data: {
              budgetItemId: budgetItem.id,
              poNumber: order.poNumber,
              isForecast: order.isForecast,
              brand: order.brand,
              supplierName: order.supplierName,
              poValue: order.poValue,
              mosTargetDate: optionalDateOnly(order.mosTargetDate),
            },
          });

          purchaseOrderIds.push(purchaseOrder.id);

          const poValue = new Decimal(order.poValue);
          const dpPercent = new Decimal(order.dpPercentage);
          const dpAmount = poValue.mul(dpPercent).div(100).toDecimalPlaces(2);
          const settlementAmount = poValue.minus(dpAmount);
          const baseDate = optionalDateOnly(order.mosTargetDate) ?? dateOnly('2026-06-30');
          const terms: Array<{
            label: string;
            percentage: string;
            amount: string;
            plannedDate: Date;
          }> = [];

          if (dpAmount.gt(0)) {
            terms.push({
              label: 'DP',
              percentage: dpPercent.toFixed(4),
              amount: dpAmount.toFixed(2),
              plannedDate: baseDate,
            });
          }

          if (settlementAmount.gt(0)) {
            terms.push({
              label: 'Pelunasan',
              percentage: new Decimal(100).minus(dpPercent).toFixed(4),
              amount: settlementAmount.toFixed(2),
              plannedDate: addDays(baseDate, 30),
            });
          }

          if (terms.length === 0) {
            throw new Error(`PO ${order.poNumber ?? item.itemCode} tidak memiliki termin.`);
          }

          await tx.poPaymentTerm.createMany({
            data: terms.map((term, index) => ({
              purchaseOrderItemId: purchaseOrder.id,
              sortOrder: index,
              label: term.label,
              percentage: term.percentage,
              amount: term.amount,
              plannedDate: term.plannedDate,
              paymentMethod: 'TRANSFER',
              status: 'BELUM_BAYAR',
            })),
          });

          scheduleCount += terms.length;
        }
      }

      // 8. Progres rencana bulanan (divalidasi monoton oleh engine)
      let progressCount = 0;

      for (const [contractName, plans] of Object.entries(PROGRESS_PLANS)) {
        const contractId = contracts.get(contractName);

        if (!contractId) {
          throw new Error(`Kontrak ${contractName} tidak ditemukan.`);
        }

        const normalized = plans.map((plan) => ({
          periodYear: plan.year,
          periodMonth: plan.month,
          cumulativeProgress: plan.cumulative,
        }));

        calculateProgressDeltas(normalized);

        await tx.monthlyProgressPlan.createMany({
          data: normalized.map((plan) => ({ contractId, ...plan })),
        });

        progressCount += normalized.length;
      }

      // 9. Validasi rekonsiliasi CQ = 0 sebelum commit
      const orders = await tx.purchaseOrderItem.findMany({
        where: { budgetItem: { projectId: project.id } },
        include: { paymentTerms: true },
      });

      const reconciliation = reconcileCashOutBatch(
        orders.map((order) => ({
          purchaseOrderItemId: order.id,
          poValue: order.poValue.toString(),
          schedules: order.paymentTerms.map((term) => ({
            amount: term.amount.toString(),
          })),
        })),
      );

      if (!reconciliation.isBalanced) {
        throw new Error(
          `Rekonsiliasi demo gagal: ${reconciliation.unbalancedCount} item memiliki CQ ≠ 0 (total variance ${reconciliation.totalVariance.toFixed(2)}).`,
        );
      }

      return {
        projectId: project.id,
        userCount: users.size,
        divisionCount: divisions.size,
        contractCount: contracts.size,
        budgetItemCount: BUDGET_ITEMS.length,
        purchaseOrderCount: orders.length,
        scheduleCount,
        progressCount,
        reconciliation,
      };
    },
    { maxWait: 15_000, timeout: 60_000 },
  );

  // Ringkasan pasca-commit (dihitung dari data yang benar-benar tersimpan)
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: seeded.projectId },
    include: {
      contracts: { include: { progressPlans: true } },
      budgetItems: { include: { purchaseOrders: { include: { paymentTerms: true } } } },
    },
  });

  const contractsForEngine = project.contracts.map((contract) => ({
    contractId: contract.id,
    contractName: contract.name,
    contractValue: contract.contractValue.toString(),
    dpPercentage: contract.dpPercentage.toString(),
    retentionPercentage: contract.retentionPercentage.toString(),
    dpPaymentPeriod:
      contract.dpPaymentYear !== null && contract.dpPaymentMonth !== null
        ? { periodYear: contract.dpPaymentYear, periodMonth: contract.dpPaymentMonth }
        : null,
    progressPlans: contract.progressPlans.map((plan) => ({
      periodYear: plan.periodYear,
      periodMonth: plan.periodMonth,
      cumulativeProgress: plan.cumulativeProgress.toString(),
    })),
  }));

  const cashIn = calculatePortfolioCashIn(contractsForEngine);
  const cashOutRows = project.budgetItems.flatMap((item) =>
    item.purchaseOrders.flatMap((order) =>
      order.paymentTerms.flatMap((term) => {
        if (!term.plannedDate) {
          return [];
        }

        const period = periodFromDate(term.plannedDate);

        return [
          {
            periodYear: period.periodYear,
            periodMonth: period.periodMonth,
            amount: term.amount.toString(),
          },
        ];
      }),
    ),
  );

  const boundaries = [
    { periodYear: project.cashFlowStartYear, periodMonth: project.cashFlowStartMonth, amount: '0.00' },
    { periodYear: project.cashFlowEndYear, periodMonth: project.cashFlowEndMonth, amount: '0.00' },
  ];

  const liquidity = calculateLiquidityMatrix({
    cashIn: [
      ...toCashInPeriodAmounts(cashIn).map((row) => ({
        periodYear: row.periodYear,
        periodMonth: row.periodMonth,
        amount: row.amount.toFixed(2),
      })),
      ...boundaries,
    ],
    cashOut: [...cashOutRows, ...boundaries],
    openingBalance: '0.00',
  });

  const totalPb = project.budgetItems.reduce(
    (total, item) => total.plus(item.pbBudgetValue.toString()),
    new Decimal(0),
  );
  const totalPo = project.budgetItems.reduce(
    (total, item) =>
      total.plus(
        item.purchaseOrders.reduce(
          (subtotal, order) => subtotal.plus(order.poValue.toString()),
          new Decimal(0),
        ),
      ),
    new Decimal(0),
  );

  console.log(
    `Akun demo           : ${seeded.userCount} (${DEMO_USERS.map((user) => user.username).join(', ')}) — password: ${DEMO_PASSWORD}`,
  );
  console.log(`Proyek              : ${project.code} — ${project.name}`);
  console.log(`Divisi              : ${seeded.divisionCount}`);
  console.log(`Kontrak             : ${seeded.contractCount}`);
  console.log(`Item anggaran (PB)  : ${seeded.budgetItemCount}`);
  console.log(`Item PO             : ${seeded.purchaseOrderCount}`);
  console.log(`Jadwal cash out     : ${seeded.scheduleCount}`);
  console.log(`Baris progres       : ${seeded.progressCount}`);
  console.log(`Total PB            : Rp ${totalPb.toFixed(2)}`);
  console.log(`Total PO            : Rp ${totalPo.toFixed(2)}`);
  console.log(`Variance PB - PO    : Rp ${totalPb.minus(totalPo).toFixed(2)}`);
  console.log(`Total Cash In       : Rp ${cashIn.totalCashIn.toFixed(2)}`);
  console.log(`Total Cash Out      : Rp ${liquidity.totalCashOut.toFixed(2)}`);
  console.log(`Saldo kas akhir     : Rp ${liquidity.closingCashBalance.toFixed(2)}`);
  console.log(
    `Rekonsiliasi CQ     : ${seeded.reconciliation.isBalanced ? 'SEIMBANG (0)' : `TIDAK SEIMBANG (${seeded.reconciliation.totalVariance.toFixed(2)})`}`,
  );
  console.log('-----------------------------------------------------------');
  console.log('Seeder selesai. Login demo siap digunakan.');
}

main()
  .catch((error: unknown) => {
    console.error('Seeder gagal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
