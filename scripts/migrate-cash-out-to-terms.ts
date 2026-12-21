/**
 * Migrasi jadwal Cash Out lama (`CashOutSchedule`) menjadi rencana bayar
 * (`PoPaymentTerm`).
 *
 * Aturan:
 * - Hanya PO yang BELUM memiliki `PoPaymentTerm` yang diproses.
 * - Nominal, status lunas, dan tanggal bayar dipertahankan.
 * - `plannedDate` diambil dari `dueDate`; bila kosong dipakai tanggal 1 dari
 *   periode jadwal lama dan dicatat sebagai temuan.
 * - Bila SUM(jadwal) != nilai PO, PO dilewati (tidak ada data yang ditulis).
 * - Default dry-run. Gunakan `--apply` untuk menulis.
 *
 * Contoh:
 *   npx tsx --env-file=.env scripts/migrate-cash-out-to-terms.ts
 *   npx tsx --env-file=.env scripts/migrate-cash-out-to-terms.ts --apply
 */
import { PrismaClient } from '@prisma/client';
import Decimal from 'decimal.js';

const prisma = new PrismaClient();
const apply = process.argv.includes('--apply');

interface Finding {
  purchaseOrderId: string;
  poNumber: string | null;
  reason: string;
}

function dateOnly(value: Date | null): Date | null {
  if (value === null) return null;
  return new Date(
    `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(
      value.getUTCDate(),
    ).padStart(2, '0')}T00:00:00.000Z`,
  );
}

function periodFallback(periodYear: number, periodMonth: number): Date {
  return new Date(Date.UTC(periodYear, periodMonth - 1, 1));
}

async function main(): Promise<void> {
  const orders = await prisma.purchaseOrderItem.findMany({
    include: {
      cashOutSchedules: { orderBy: { paymentType: 'asc' } },
      paymentTerms: { select: { id: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  const findings: Finding[] = [];
  let migrated = 0;
  let skippedExisting = 0;
  let withoutSchedules = 0;
  let totalTerms = 0;

  for (const order of orders) {
    if (order.cashOutSchedules.length === 0) {
      withoutSchedules += 1;
      continue;
    }

    if (order.paymentTerms.length > 0) {
      skippedExisting += 1;
      findings.push({
        purchaseOrderId: order.id,
        poNumber: order.poNumber,
        reason: 'Sudah memiliki rencana bayar/termin; jadwal lama dibiarkan sebagai arsip.',
      });
      continue;
    }

    const scheduledTotal = order.cashOutSchedules.reduce(
      (total, schedule) => total.plus(schedule.amount.toString()),
      new Decimal(0),
    );

    if (!scheduledTotal.eq(order.poValue.toString())) {
      findings.push({
        purchaseOrderId: order.id,
        poNumber: order.poNumber,
        reason: `SUM jadwal ${scheduledTotal.toFixed(2)} != nilai PO ${order.poValue.toFixed(2)}; dilewati.`,
      });
      continue;
    }

    const data = order.cashOutSchedules.map((schedule, index) => {
      const plannedDate =
        dateOnly(schedule.dueDate) ??
        periodFallback(schedule.periodYear, schedule.periodMonth);
      const paidDate = schedule.isPaid
        ? (dateOnly(schedule.paidAt) ?? plannedDate)
        : null;

      if (schedule.dueDate === null) {
        findings.push({
          purchaseOrderId: order.id,
          poNumber: order.poNumber,
          reason: `dueDate ${schedule.paymentType} kosong; plannedDate memakai tanggal 1 periode ${schedule.periodYear}-${schedule.periodMonth}.`,
        });
      }

      if (schedule.isPaid && schedule.paidAt === null) {
        findings.push({
          purchaseOrderId: order.id,
          poNumber: order.poNumber,
          reason: `paidAt ${schedule.paymentType} kosong; paidDate memakai plannedDate.`,
        });
      }

      return {
        purchaseOrderItemId: order.id,
        sortOrder: index,
        label: schedule.paymentType === 'DP' ? 'DP' : 'Pelunasan',
        percentage: null,
        amount: schedule.amount.toFixed(2),
        plannedDate,
        paymentMethod: 'TRANSFER' as const,
        status: schedule.isPaid ? ('LUNAS' as const) : ('BELUM_BAYAR' as const),
        paidDate,
        notes: 'Migrasi dari jadwal MOS lama.',
      };
    });

    if (apply) {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.poPaymentTerm.count({
          where: { purchaseOrderItemId: order.id },
        });

        if (existing > 0) {
          return;
        }

        await tx.poPaymentTerm.createMany({ data });
      });
    }

    migrated += 1;
    totalTerms += data.length;
  }

  console.log(apply ? 'MODE: APPLY' : 'MODE: DRY-RUN (tidak ada data ditulis)');
  console.log(`PO dipindai          : ${orders.length}`);
  console.log(`PO tanpa jadwal lama : ${withoutSchedules}`);
  console.log(`PO sudah bertermin   : ${skippedExisting}`);
  console.log(`PO dimigrasikan      : ${migrated}`);
  console.log(`Termin dibuat        : ${totalTerms}`);

  if (findings.length > 0) {
    console.log('Temuan:');
    for (const finding of findings) {
      console.log(
        `- ${finding.poNumber ?? finding.purchaseOrderId}: ${finding.reason}`,
      );
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error('Migrasi gagal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
