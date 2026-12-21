import { PrismaClient, type SystemRole } from '@prisma/client';
import { compare } from 'bcryptjs';
import Decimal from 'decimal.js';

const prisma = new PrismaClient();

const DEMO_PASSWORD = 'f2m12345';
const PROJECT_CODE = 'F2M-FMR-001';

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

const checks: CheckResult[] = [];

function record(name: string, passed: boolean, detail: string): void {
  checks.push({ name, passed, detail });
  console.log(`${passed ? '[LULUS]' : '[GAGAL]'} ${name} — ${detail}`);
}

async function main(): Promise<void> {
  console.log('Verifikasi Gelombang 2 — F2M Schedule MOS & Cash Flow');
  console.log('-----------------------------------------------------');

  const expectedUsers: Array<{ username: string; role: SystemRole }> = [
    { username: 'admin', role: 'ADMIN' },
    { username: 'direksi', role: 'DIREKSI' },
    { username: 'pic', role: 'PIC_PROYEK' },
    { username: 'pm', role: 'PM_PROYEK' },
    { username: 'purchasing', role: 'PURCHASING' },
    { username: 'keuangan', role: 'KEUANGAN' },
  ];

  for (const expected of expectedUsers) {
    const user = await prisma.user.findUnique({ where: { username: expected.username } });

    if (!user) {
      record(`Akun ${expected.username}`, false, 'tidak ditemukan');
      continue;
    }

    const passwordValid = await compare(DEMO_PASSWORD, user.passwordHash);
    const roleValid = user.role === expected.role;

    record(
      `Akun ${expected.username}`,
      passwordValid && roleValid && user.isActive,
      `role=${user.role}, password=${passwordValid ? 'valid' : 'tidak valid'}, aktif=${user.isActive ? 'ya' : 'tidak'}`,
    );
  }

  const project = await prisma.project.findUnique({
    where: { code: PROJECT_CODE },
    include: {
      divisions: { orderBy: { sortOrder: 'asc' } },
      contracts: { include: { progressPlans: { orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }] } } },
      budgetItems: {
        orderBy: { itemCode: 'asc' },
        include: { purchaseOrders: { include: { paymentTerms: true } } },
      },
      members: true,
    },
  });

  if (!project) {
    record('Proyek sampel', false, `kode ${PROJECT_CODE} tidak ditemukan`);
    summarize();
    return;
  }

  record('Proyek sampel', true, `${project.code} — ${project.name} (status ${project.status})`);
  record(
    'Lima divisi pekerjaan',
    project.divisions.length === 5,
    `${project.divisions.length} divisi: ${project.divisions.map((division) => division.code).join(', ')}`,
  );
  record(
    'Keanggotaan tim operasional',
    project.members.length >= 3,
    `${project.members.length} anggota proyek`,
  );

  const budgetItems = project.budgetItems;
  record(
    'Item anggaran material',
    budgetItems.length === 5,
    `${budgetItems.length} item PB`,
  );

  const splitItem = budgetItems.find((item) => item.itemCode === 'B-01');
  const splitTotal = splitItem
    ? splitItem.purchaseOrders.reduce(
        (total, order) => total.plus(order.poValue.toString()),
        new Decimal(0),
      )
    : new Decimal(0);

  record(
    'Contoh Split PO (B-01)',
    splitItem !== undefined &&
      splitItem.purchaseOrders.length === 2 &&
      splitTotal.eq(splitItem.pbBudgetValue.toString()) &&
      new Decimal(splitItem.pbBudgetValue.toString()).eq('1200000000'),
    splitItem
      ? `${splitItem.purchaseOrders.length} PO, total PO Rp ${splitTotal.toFixed(2)}, PB Rp ${new Decimal(splitItem.pbBudgetValue.toString()).toFixed(2)}`
      : 'item B-01 tidak ditemukan',
  );

  const forecastOrders = budgetItems.flatMap((item) =>
    item.purchaseOrders.filter((order) => order.isForecast),
  );
  const actualOrders = budgetItems.flatMap((item) =>
    item.purchaseOrders.filter((order) => !order.isForecast),
  );

  record(
    'Contoh Forecast vs PO Resmi',
    forecastOrders.length >= 1 &&
      actualOrders.length >= 1 &&
      actualOrders.every((order) => order.poNumber !== null),
    `${forecastOrders.length} forecast, ${actualOrders.length} PO resmi bernomor`,
  );

  let unbalanced = 0;
  let totalPo = new Decimal(0);
  let totalDistributed = new Decimal(0);
  let scheduleCount = 0;
  let totalPb = new Decimal(0);

  for (const item of budgetItems) {
    totalPb = totalPb.plus(item.pbBudgetValue.toString());

    for (const order of item.purchaseOrders) {
      totalPo = totalPo.plus(order.poValue.toString());
      const distributed = order.paymentTerms.reduce(
        (total, term) => total.plus(term.amount.toString()),
        new Decimal(0),
      );
      totalDistributed = totalDistributed.plus(distributed);
      scheduleCount += order.paymentTerms.length;

      if (!distributed.eq(order.poValue.toString())) {
        unbalanced += 1;
        console.log(
          `  -> PO ${order.poNumber ?? order.id} variance ${distributed.minus(order.poValue.toString()).toFixed(2)}`,
        );
      }
    }
  }

  record(
    'Rekonsiliasi CQ per item PO',
    unbalanced === 0 && scheduleCount > 0,
    `${scheduleCount} jadwal, ${unbalanced} item tidak seimbang`,
  );

  record(
    'Total Cash Out = Total PO',
    totalDistributed.eq(totalPo),
    `PO Rp ${totalPo.toFixed(2)} vs terjadwal Rp ${totalDistributed.toFixed(2)}`,
  );

  record(
    'Deviasi agregat PB vs PO',
    true,
    `PB Rp ${totalPb.toFixed(2)}, PO Rp ${totalPo.toFixed(2)}, variance Rp ${totalPb.minus(totalPo).toFixed(2)}`,
  );

  for (const contract of project.contracts) {
    const lastPlan = contract.progressPlans[contract.progressPlans.length - 1];
    const finalProgress = lastPlan ? new Decimal(lastPlan.cumulativeProgress.toString()) : new Decimal(0);

    record(
      `Progres ${contract.name} mencapai 100%`,
      finalProgress.eq(100) && contract.progressPlans.length > 0,
      `${contract.progressPlans.length} baris, progres akhir ${finalProgress.toFixed(2)}%`,
    );
  }

  const termsComplete = budgetItems
    .flatMap((item) => item.purchaseOrders)
    .every(
      (order) =>
        order.paymentTerms.length > 0 &&
        order.paymentTerms.every((term) => term.plannedDate !== null),
    );

  record('Kelengkapan rencana bayar PO', termsComplete, 'seluruh PO memiliki termin dengan tanggal rencana');

  summarize();
}

function summarize(): void {
  const failed = checks.filter((check) => !check.passed);

  console.log('-----------------------------------------------------');
  console.log(`${checks.length - failed.length}/${checks.length} pemeriksaan lulus.`);

  if (failed.length > 0) {
    console.error('Pemeriksaan gagal:', failed.map((check) => check.name).join(', '));
    process.exitCode = 1;
    return;
  }

  console.log('Verifikasi Gelombang 2 selesai tanpa temuan.');
}

main()
  .catch((error: unknown) => {
    console.error('Verifikasi gagal dijalankan:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
