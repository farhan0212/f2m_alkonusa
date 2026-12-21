import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import type { DbClient } from '../../db';
import {
  buildBillingDueReminderPlan,
  buildOverdueReminderPlan,
  computeOverdueCycle,
  dispatchOverduePaymentReminders,
  markAllNotificationsRead,
  markNotificationRead,
} from '../reminderService';

const PROJECT = {
  projectId: 'project-1',
  projectCode: 'F2M-001',
  projectName: 'Proyek Gedung X',
};

function termRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'term-pelunasan',
    purchaseOrderItemId: 'po-1',
    label: 'Pelunasan',
    plannedDate: new Date(Date.UTC(2026, 5, 1)),
    giroDueDate: null,
    paidDate: null,
    paymentMethod: 'TRANSFER',
    status: 'BELUM_BAYAR',
    amount: new Prisma.Decimal('10000000.00'),
    purchaseOrderItem: {
      id: 'po-1',
      poNumber: 'PO-001',
      budgetItem: {
        projectId: PROJECT.projectId,
        project: {
          id: PROJECT.projectId,
          code: PROJECT.projectCode,
          name: PROJECT.projectName,
        },
      },
    },
    ...overrides,
  };
}

interface FakeNotification {
  id: string;
  userId: string;
  projectId: string;
  purchaseOrderId: string;
  poPaymentTermId: string;
  installmentType?: string | null;
  overdueCycle: number;
  title: string;
  message: string;
  dueDate: Date;
  amount: Prisma.Decimal;
  isRead: boolean;
  createdAt: Date;
}

function createFakeClient(rows: ReturnType<typeof termRow>[]) {
  const notifications: FakeNotification[] = [];
  let createCalls = 0;

  const client = {
    poPaymentTerm: {
      findMany: async ({ where }: { where?: { status?: { not?: string } } }) => {
        let result = rows;

        if (where?.status?.not) {
          result = result.filter((row) => row.status !== where.status?.not);
        }

        return result;
      },
    },
    projectMember: {
      findMany: async () => [
        {
          projectId: PROJECT.projectId,
          userId: 'user-keuangan',
          user: { name: 'Staf Keuangan' },
        },
      ],
    },
    notification: {
      findMany: async ({
        where,
      }: {
        where: { userId: { in: string[] }; poPaymentTermId: { in: string[] } };
      }) =>
        notifications.filter(
          (row) =>
            where.userId.in.includes(row.userId) &&
            where.poPaymentTermId.in.includes(row.poPaymentTermId),
        ),
      create: async ({
        data,
      }: {
        data: Omit<FakeNotification, 'id' | 'isRead' | 'createdAt'>;
      }) => {
        createCalls += 1;
        const record: FakeNotification = {
          id: `notification-${createCalls}`,
          isRead: false,
          createdAt: new Date('2026-06-15T01:00:00.000Z'),
          ...data,
        };
        notifications.push(record);

        return { id: record.id, createdAt: record.createdAt, isRead: record.isRead };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { userId: string; isRead: boolean };
        data: { isRead: boolean };
      }) => {
        let count = 0;

        for (const row of notifications) {
          if (row.userId === where.userId && row.isRead === where.isRead) {
            row.isRead = data.isRead;
            count += 1;
          }
        }

        return { count };
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        notifications.find((row) => row.id === where.id) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { isRead: boolean };
      }) => {
        const row = notifications.find((entry) => entry.id === where.id);

        if (row) {
          row.isRead = data.isRead;
        }

        return row;
      },
      count: async () => notifications.filter((row) => !row.isRead).length,
    },
  };

  return { client, notifications };
}

function atWibDate(year: number, month: number, day: number): Date {
  // 10:00 WIB = 03:00 UTC
  return new Date(Date.UTC(year, month - 1, day, 3, 0, 0));
}

describe('computeOverdueCycle', () => {
  it('belum 14 hari tidak dianggap terlambat', () => {
    const info = computeOverdueCycle(
      new Date(Date.UTC(2026, 5, 1)),
      atWibDate(2026, 6, 14),
    );

    expect(info.daysOverdue).toBe(13);
    expect(info.overdueCycle).toBe(0);
  });

  it('tepat 14 hari masuk siklus 1 dan hari ke-28 masuk siklus 2', () => {
    expect(
      computeOverdueCycle(new Date(Date.UTC(2026, 5, 1)), atWibDate(2026, 6, 15)),
    ).toEqual({ daysOverdue: 14, overdueCycle: 1 });

    expect(
      computeOverdueCycle(new Date(Date.UTC(2026, 5, 1)), atWibDate(2026, 6, 29)),
    ).toEqual({ daysOverdue: 28, overdueCycle: 2 });
  });
});

describe('buildOverdueReminderPlan', () => {
  const recipients = [
    {
      projectId: PROJECT.projectId,
      userId: 'user-keuangan',
      userName: 'Staf Keuangan',
    },
  ];

  const baseSchedule = {
    paymentTermId: 'term-pelunasan',
    purchaseOrderId: 'po-1',
    poNumber: 'PO-001',
    ...PROJECT,
    termLabel: 'Pelunasan',
    dueDate: new Date(Date.UTC(2026, 5, 1)),
    amount: '10000000.00',
    isPaid: false,
  };

  it('tidak membuat rencana sebelum 14 hari', () => {
    const plan = buildOverdueReminderPlan({
      schedules: [baseSchedule],
      recipients,
      now: atWibDate(2026, 6, 14),
    });

    expect(plan).toEqual([]);
  });

  it('membuat rencana siklus 1 pada hari ke-14 untuk divisi Keuangan', () => {
    const plan = buildOverdueReminderPlan({
      schedules: [baseSchedule],
      recipients,
      now: atWibDate(2026, 6, 15),
    });

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      userId: 'user-keuangan',
      termLabel: 'Pelunasan',
      overdueCycle: 1,
      daysOverdue: 14,
      projectName: PROJECT.projectName,
      poNumber: 'PO-001',
    });
    expect(plan[0].title).toContain('Siklus #1');
    expect(plan[0].message).toContain('Jatuh Tempo Lewat 14 Hari');
    expect(plan[0].message).toContain('PO-001');
    expect(plan[0].message).toContain('belum dibayar');
  });

  it('membuat rencana siklus 2 pada hari ke-28', () => {
    const plan = buildOverdueReminderPlan({
      schedules: [baseSchedule],
      recipients,
      now: atWibDate(2026, 6, 29),
    });

    expect(plan[0]).toMatchObject({ overdueCycle: 2, daysOverdue: 28 });
    expect(plan[0].title).toContain('Siklus #2');
  });

  it('tidak membuat rencana bila jadwal sudah dibayar', () => {
    const plan = buildOverdueReminderPlan({
      schedules: [{ ...baseSchedule, isPaid: true }],
      recipients,
      now: atWibDate(2026, 6, 15),
    });

    expect(plan).toEqual([]);
  });
});

describe('dispatchOverduePaymentReminders', () => {
  it('membuat notifikasi siklus 1 pada hari ke-14', async () => {
    const { client, notifications } = createFakeClient([termRow()]);

    const result = await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 15),
      client: client as unknown as DbClient,
    });

    expect(result.remindersCreated).toBe(1);
    expect(result.overdueSchedules).toBe(1);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: 'user-keuangan',
      purchaseOrderId: 'po-1',
      poPaymentTermId: 'term-pelunasan',
      overdueCycle: 1,
    });
  });

  it('tidak membuat notifikasi pada hari ke-13', async () => {
    const { client, notifications } = createFakeClient([termRow()]);

    const result = await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 14),
      client: client as unknown as DbClient,
    });

    expect(result.remindersCreated).toBe(0);
    expect(notifications).toHaveLength(0);
  });

  it('membuat siklus 2 pada hari ke-28 dan tidak menduplikasi siklus 1 saat dipanggil ulang hari ke-15', async () => {
    const { client, notifications } = createFakeClient([termRow()]);

    const first = await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 15),
      client: client as unknown as DbClient,
    });
    const repeated = await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 16),
      client: client as unknown as DbClient,
    });
    const nextCycle = await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 29),
      client: client as unknown as DbClient,
    });

    expect(first.remindersCreated).toBe(1);
    expect(repeated.remindersCreated).toBe(0);
    expect(nextCycle.remindersCreated).toBe(1);
    expect(notifications.map((row) => row.overdueCycle).sort()).toEqual([1, 2]);
  });

  it('berhenti mengirim pengingat saat jadwal sudah lunas', async () => {
    const { client, notifications } = createFakeClient([
      termRow({ status: 'LUNAS' }),
    ]);

    const result = await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 29),
      client: client as unknown as DbClient,
    });

    expect(result.remindersCreated).toBe(0);
    expect(notifications).toHaveLength(0);
  });
});

describe('buildBillingDueReminderPlan', () => {
  const recipients = [
    {
      projectId: PROJECT.projectId,
      userId: 'user-pic',
      userName: 'PIC Proyek',
    },
  ];

  const baseBilling = {
    billingId: 'billing-1',
    ...PROJECT,
    contractName: 'Kontrak Utama',
    invoiceNumber: 'INV/001',
    dueDate: new Date(Date.UTC(2026, 5, 1)),
    amount: '5000000.00',
    status: 'DIAJUKAN',
    paidDate: null,
  };

  it('belum mengirim pengingat sebelum H+2', () => {
    const plan = buildBillingDueReminderPlan({
      billings: [baseBilling],
      recipients,
      now: atWibDate(2026, 6, 2),
    });

    expect(plan).toEqual([]);
  });

  it('mengirim pengingat H+2 ke PIC Proyek dengan rincian tagihan', () => {
    const plan = buildBillingDueReminderPlan({
      billings: [baseBilling],
      recipients,
      now: atWibDate(2026, 6, 3),
    });

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      userId: 'user-pic',
      billingId: 'billing-1',
      invoiceNumber: 'INV/001',
      billingCycle: 1,
      daysOverdue: 2,
      projectName: PROJECT.projectName,
    });
    expect(plan[0].title).toContain('Jatuh Tempo 2 Hari');
    expect(plan[0].message).toContain('INV/001');
    expect(plan[0].message).toContain('KEUANGAN');
  });

  it('tidak mengirim pengingat bila tagihan sudah lunas atau sudah dibayar', () => {
    const plan = buildBillingDueReminderPlan({
      billings: [
        { ...baseBilling, status: 'LUNAS' },
        { ...baseBilling, billingId: 'billing-2', paidDate: new Date() },
      ],
      recipients,
      now: atWibDate(2026, 6, 10),
    });

    expect(plan).toEqual([]);
  });

  it('tidak membuat duplikat penerima dalam satu pemanggilan', () => {
    const plan = buildBillingDueReminderPlan({
      billings: [baseBilling],
      recipients: [...recipients, ...recipients],
      now: atWibDate(2026, 6, 3),
    });

    expect(plan).toHaveLength(1);
  });
});

describe('markNotificationRead', () => {
  it('menandai notifikasi milik user sendiri dan menolak notifikasi user lain', async () => {
    const { client } = createFakeClient([termRow()]);

    await dispatchOverduePaymentReminders({
      now: atWibDate(2026, 6, 15),
      client: client as unknown as DbClient,
    });

    const own = await markNotificationRead('user-keuangan', 'notification-1', {
      client: client as unknown as DbClient,
    });
    expect(own).toEqual({ id: 'notification-1', isRead: true });

    await expect(
      markNotificationRead('user-lain', 'notification-1', {
        client: client as unknown as DbClient,
      }),
    ).rejects.toThrow('Notifikasi ini bukan milik Anda.');

    const all = await markAllNotificationsRead('user-keuangan', {
      client: client as unknown as DbClient,
    });
    expect(all.updated).toBe(0);
  });
});
