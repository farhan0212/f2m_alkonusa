import { Prisma, type PaymentType, type SystemRole } from '@prisma/client';
import Decimal from 'decimal.js';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';

import { db, type DbClient } from '../db';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../errors';
import { decimalToMoneyString } from '../serializers';
import { paymentTermDueDate } from '../../core/engine';

/** Interval pengingat berulang: setiap 2 minggu (14 hari). */
export const REMINDER_INTERVAL_DAYS = 14;

/** Seluruh perhitungan keterlambatan memakai kalender WIB (Asia/Jakarta). */
export const REMINDER_TIME_ZONE = 'Asia/Jakarta';

const DAY_MS = 86_400_000;

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: REMINDER_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const RUPIAH_FORMATTER = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export type ReminderInstallmentType = PaymentType;

export interface OverdueCycleInfo {
  /** Selisih hari kalender WIB antara hari ini dan tanggal jatuh tempo. */
  daysOverdue: number;
  /** 0 bila belum 14 hari; 1 untuk hari ke-14..27; 2 untuk hari ke-28..41; dst. */
  overdueCycle: number;
}

export interface ReminderScheduleInput {
  paymentTermId: string;
  purchaseOrderId: string;
  poNumber: string | null;
  projectId: string;
  projectCode: string;
  projectName: string;
  termLabel: string;
  dueDate: Date;
  amount: Decimal.Value;
  isPaid: boolean;
}

export interface ReminderRecipientInput {
  projectId: string;
  userId: string;
  userName: string;
}

/** Pengingat tagihan dikirim H+2 setelah jatuh tempo. */
export const BILLING_REMINDER_OFFSET_DAYS = 2;

export interface BillingReminderInput {
  billingId: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  contractName: string;
  invoiceNumber: string;
  dueDate: Date;
  amount: Decimal.Value;
  status: string;
  paidDate: Date | null;
}

export interface BillingReminderPlanItem {
  userId: string;
  userName: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  billingId: string;
  invoiceNumber: string;
  contractName: string;
  billingCycle: number;
  daysOverdue: number;
  title: string;
  message: string;
  dueDate: Date;
  amount: string;
}

export interface ReminderPlanItem {
  userId: string;
  userName: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  purchaseOrderId: string;
  poNumber: string | null;
  paymentTermId: string;
  termLabel: string;
  installmentType: ReminderInstallmentType | null;
  overdueCycle: number;
  daysOverdue: number;
  title: string;
  message: string;
  dueDate: Date;
  amount: string;
}

export type NotificationKind = 'PAYMENT_OVERDUE' | 'BILLING_DUE';

export interface NotificationDTO {
  id: string;
  userId: string;
  recipientName: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  /** Jenis pengingat: jadwal PO lewat tempo atau tagihan kontrak lewat tempo. */
  kind: NotificationKind;
  purchaseOrderId: string | null;
  poNumber: string | null;
  installmentType: ReminderInstallmentType | null;
  /** Label termin rencana bayar untuk pengingat berbasis `PoPaymentTerm`. */
  termLabel: string | null;
  overdueCycle: number;
  /** ID tagihan kontrak untuk pengingat `BILLING_DUE`. */
  billingId: string | null;
  invoiceNumber: string | null;
  daysOverdue: number;
  title: string;
  message: string;
  dueDate: string;
  amount: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationListDTO {
  notifications: NotificationDTO[];
  unreadCount: number;
  /** `ALL` untuk ADMIN (monitoring), `SELF` untuk penerima notifikasi. */
  scope: 'ALL' | 'SELF';
}

export type ReminderChannel = 'EMAIL' | 'WHATSAPP';

export interface ReminderDeliveryPayload {
  notification: NotificationDTO;
  recipientUserId: string;
  projectId: string;
}

/**
 * Adapter pengiriman tambahan (Email SMTP / WhatsApp webhook). Kegagalan
 * adapter tidak boleh menggagalkan pembuatan notifikasi in-app.
 */
export interface ReminderDeliveryAdapter {
  channel: ReminderChannel;
  send(payload: ReminderDeliveryPayload): Promise<void>;
}

export interface ReminderDeliveryResult {
  channel: ReminderChannel;
  ok: boolean;
  error?: string;
}

export interface ReminderDispatchOptions {
  now?: Date;
  /** Batasi pemindaian ke satu proyek. */
  projectId?: string;
  /** Batasi penerima ke satu user (fallback saat KEUANGAN membuka aplikasi). */
  recipientUserId?: string;
  client?: DbClient;
  hooks?: ReminderDeliveryAdapter[];
}

export interface ReminderDispatchResult {
  checkedAt: string;
  schedulesScanned: number;
  overdueSchedules: number;
  remindersCreated: number;
  remindersSkipped: number;
  projectIds: string[];
  created: NotificationDTO[];
}

export interface BillingReminderDispatchResult {
  checkedAt: string;
  billingsScanned: number;
  dueBillings: number;
  remindersCreated: number;
  remindersSkipped: number;
  projectIds: string[];
  created: NotificationDTO[];
}

/** Bagian tanggal kalender WIB sebagai `Date` UTC tengah malam. */
export function startOfWibDay(now: Date = new Date()): Date {
  const parts = WIB_DATE_FORMATTER.formatToParts(now);

  const pick = (type: 'year' | 'month' | 'day'): number =>
    Number(parts.find((part) => part.type === type)?.value ?? '0');

  return new Date(Date.UTC(pick('year'), pick('month') - 1, pick('day')));
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Menghitung keterlambatan dalam kelipatan 14 hari.
 * - hari ke-13 -> `overdueCycle = 0` (belum ada pengingat)
 * - hari ke-14..27 -> siklus 1
 * - hari ke-28..41 -> siklus 2
 */
export function computeOverdueCycle(
  dueDate: Date,
  now: Date = new Date(),
): OverdueCycleInfo {
  const today = startOfWibDay(now);
  const due = startOfUtcDay(dueDate);
  const daysOverdue = Math.floor((today.getTime() - due.getTime()) / DAY_MS);
  const overdueCycle =
    daysOverdue >= REMINDER_INTERVAL_DAYS
      ? Math.floor(daysOverdue / REMINDER_INTERVAL_DAYS)
      : 0;

  return { daysOverdue, overdueCycle };
}

function poLabel(poNumber: string | null): string {
  return poNumber && poNumber.trim() !== '' ? poNumber.trim() : 'tanpa nomor PO';
}

function formatDueDate(date: Date): string {
  return format(
    new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    'd MMM yyyy',
    { locale: localeId },
  );
}

function formatRupiah(value: Decimal.Value): string {
  return RUPIAH_FORMATTER.format(new Decimal(value).toNumber());
}

/**
 * Menyusun rencana notifikasi murni (tanpa akses database) dari jadwal yang
 * belum dibayar dan daftar penerima KEUANGAN per proyek. Duplikat dalam satu
 * pemanggilan (mis. dua jadwal identik) juga disaring.
 */
export function buildOverdueReminderPlan({
  schedules,
  recipients,
  now = new Date(),
}: {
  schedules: readonly ReminderScheduleInput[];
  recipients: readonly ReminderRecipientInput[];
  now?: Date;
}): ReminderPlanItem[] {
  const recipientsByProject = new Map<string, ReminderRecipientInput[]>();

  for (const recipient of recipients) {
    const list = recipientsByProject.get(recipient.projectId) ?? [];
    list.push(recipient);
    recipientsByProject.set(recipient.projectId, list);
  }

  const seen = new Set<string>();
  const plan: ReminderPlanItem[] = [];

  for (const schedule of schedules) {
    if (schedule.isPaid || !schedule.dueDate) {
      continue;
    }

    const { daysOverdue, overdueCycle } = computeOverdueCycle(schedule.dueDate, now);

    if (overdueCycle < 1) {
      continue;
    }

    const amount = decimalToMoneyString(schedule.amount);
    const dateLabel = formatDueDate(schedule.dueDate);
    const typeLabel = schedule.termLabel;
    const nomorPo = poLabel(schedule.poNumber);
    const title = `Jatuh Tempo Lewat ${overdueCycle} Minggu (Siklus #${overdueCycle})`;
    const message =
      `Jatuh Tempo Lewat ${daysOverdue} Hari (Siklus #${overdueCycle}): ` +
      `${typeLabel} ${nomorPo} (${schedule.projectName}) jatuh tempo ${dateLabel} ` +
      `sebesar ${formatRupiah(amount)} belum dibayar.`;

    for (const recipient of recipientsByProject.get(schedule.projectId) ?? []) {
      const key = [
        recipient.userId,
        schedule.paymentTermId,
        overdueCycle,
      ].join('|');

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);

      plan.push({
        userId: recipient.userId,
        userName: recipient.userName,
        projectId: schedule.projectId,
        projectCode: schedule.projectCode,
        projectName: schedule.projectName,
        purchaseOrderId: schedule.purchaseOrderId,
        poNumber: schedule.poNumber,
        paymentTermId: schedule.paymentTermId,
        termLabel: schedule.termLabel,
        installmentType: null,
        overdueCycle,
        daysOverdue,
        title,
        message,
        dueDate: startOfUtcDay(schedule.dueDate),
        amount,
      });
    }
  }

  return plan;
}

/**
 * Rencana pengingat tagihan kontrak (murni, tanpa database).
 *
 * Aturan: tagihan yang belum `LUNAS` dan belum punya `paidDate` mendapat
 * pengingat H+2 setelah jatuh tempo. Satu pengingat per tagihan per penerima
 * (`billingCycle = 1`) agar cron harian tidak membuat duplikat.
 */
export function buildBillingDueReminderPlan({
  billings,
  recipients,
  now = new Date(),
}: {
  billings: readonly BillingReminderInput[];
  recipients: readonly ReminderRecipientInput[];
  now?: Date;
}): BillingReminderPlanItem[] {
  const recipientsByProject = new Map<string, ReminderRecipientInput[]>();

  for (const recipient of recipients) {
    const list = recipientsByProject.get(recipient.projectId) ?? [];
    list.push(recipient);
    recipientsByProject.set(recipient.projectId, list);
  }

  const seen = new Set<string>();
  const plan: BillingReminderPlanItem[] = [];

  for (const billing of billings) {
    if (billing.status === 'LUNAS' || billing.paidDate !== null) {
      continue;
    }

    const { daysOverdue } = computeOverdueCycle(billing.dueDate, now);

    if (daysOverdue < BILLING_REMINDER_OFFSET_DAYS) {
      continue;
    }

    const billingCycle = 1;
    const amount = decimalToMoneyString(billing.amount);
    const dateLabel = formatDueDate(billing.dueDate);
    const title = `Tagihan Jatuh Tempo ${daysOverdue} Hari`;
    const message =
      `Tagihan ${billing.invoiceNumber} (${billing.contractName} • ${billing.projectName}) ` +
      `jatuh tempo ${dateLabel} sebesar ${formatRupiah(amount)} belum dibayar. ` +
      `Mohon koordinasikan pembayaran dengan bagian KEUANGAN.`;

    for (const recipient of recipientsByProject.get(billing.projectId) ?? []) {
      const key = [recipient.userId, billing.billingId, billingCycle].join('|');

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);

      plan.push({
        userId: recipient.userId,
        userName: recipient.userName,
        projectId: billing.projectId,
        projectCode: billing.projectCode,
        projectName: billing.projectName,
        billingId: billing.billingId,
        invoiceNumber: billing.invoiceNumber,
        contractName: billing.contractName,
        billingCycle,
        daysOverdue,
        title,
        message,
        dueDate: startOfUtcDay(billing.dueDate),
        amount,
      });
    }
  }

  return plan;
}

function planToDTO(
  item: ReminderPlanItem,
  created: { id: string; createdAt: Date; isRead: boolean },
): NotificationDTO {
  return {
    id: created.id,
    userId: item.userId,
    recipientName: item.userName,
    projectId: item.projectId,
    projectCode: item.projectCode,
    projectName: item.projectName,
    kind: 'PAYMENT_OVERDUE',
    purchaseOrderId: item.purchaseOrderId,
    poNumber: item.poNumber,
    installmentType: item.installmentType,
    termLabel: item.termLabel,
    overdueCycle: item.overdueCycle,
    billingId: null,
    invoiceNumber: null,
    daysOverdue: item.daysOverdue,
    title: item.title,
    message: item.message,
    dueDate: item.dueDate.toISOString().slice(0, 10),
    amount: item.amount,
    isRead: created.isRead,
    createdAt: created.createdAt.toISOString(),
  };
}

function billingPlanToDTO(
  item: BillingReminderPlanItem,
  created: { id: string; createdAt: Date; isRead: boolean },
): NotificationDTO {
  return {
    id: created.id,
    userId: item.userId,
    recipientName: item.userName,
    projectId: item.projectId,
    projectCode: item.projectCode,
    projectName: item.projectName,
    kind: 'BILLING_DUE',
    purchaseOrderId: null,
    poNumber: null,
    installmentType: null,
    termLabel: null,
    overdueCycle: 0,
    billingId: item.billingId,
    invoiceNumber: item.invoiceNumber,
    daysOverdue: item.daysOverdue,
    title: item.title,
    message: item.message,
    dueDate: item.dueDate.toISOString().slice(0, 10),
    amount: item.amount,
    isRead: created.isRead,
    createdAt: created.createdAt.toISOString(),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  ) ||
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002');
}

/**
 * Mengirim notifikasi ke adapter eksternal (Email/WhatsApp) secara best-effort.
 * Notifikasi in-app tetap tersimpan walau adapter gagal.
 */
export async function deliverReminder(
  adapters: readonly ReminderDeliveryAdapter[],
  payload: ReminderDeliveryPayload,
): Promise<ReminderDeliveryResult[]> {
  const results: ReminderDeliveryResult[] = [];

  for (const adapter of adapters) {
    try {
      await adapter.send(payload);
      results.push({ channel: adapter.channel, ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[reminder-delivery]', {
        channel: adapter.channel,
        notificationId: payload.notification.id,
        message,
      });
      results.push({ channel: adapter.channel, ok: false, error: message });
    }
  }

  return results;
}

/**
 * Memindai seluruh jadwal pembayaran PO yang belum lunas, menghitung siklus
 * 14 hari, lalu membuat notifikasi untuk anggota proyek ber-role KEUANGAN.
 * Unique constraint `[userId, purchaseOrderId, installmentType, overdueCycle]`
 * membuat pemanggilan berulang aman (idempoten).
 */
export async function dispatchOverduePaymentReminders(
  options: ReminderDispatchOptions = {},
): Promise<ReminderDispatchResult> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const hooks = options.hooks ?? [];

  const where: Prisma.PoPaymentTermWhereInput = {
    status: { not: 'LUNAS' },
    OR: [{ plannedDate: { not: null } }, { giroDueDate: { not: null } }],
  };

  if (options.projectId) {
    where.purchaseOrderItem = { budgetItem: { projectId: options.projectId } };
  }

  const terms = await client.poPaymentTerm.findMany({
    where,
    include: {
      purchaseOrderItem: {
        include: {
          budgetItem: {
            include: { project: true },
          },
        },
      },
    },
  });

  const scheduleInputs: ReminderScheduleInput[] = [];

  for (const row of terms) {
    const dueDate = paymentTermDueDate(row);

    if (dueDate === null) {
      continue;
    }

    scheduleInputs.push({
      paymentTermId: row.id,
      purchaseOrderId: row.purchaseOrderItemId,
      poNumber: row.purchaseOrderItem.poNumber,
      projectId: row.purchaseOrderItem.budgetItem.projectId,
      projectCode: row.purchaseOrderItem.budgetItem.project.code,
      projectName: row.purchaseOrderItem.budgetItem.project.name,
      termLabel: row.label,
      dueDate,
      amount: row.amount,
      isPaid: row.status === 'LUNAS',
    });
  }

  const projectIds = Array.from(new Set(scheduleInputs.map((row) => row.projectId)));

  const memberWhere: Prisma.ProjectMemberWhereInput = {
    projectId: { in: projectIds },
    user: { isActive: true },
    OR: [
      { projectRole: 'KEUANGAN' },
      { projectRole: null, user: { role: 'KEUANGAN' } },
    ],
  };

  if (options.recipientUserId) {
    memberWhere.userId = options.recipientUserId;
  }

  const members =
    projectIds.length === 0
      ? []
      : await client.projectMember.findMany({
          where: memberWhere,
          select: {
            projectId: true,
            userId: true,
            user: { select: { name: true } },
          },
        });

  const recipients: ReminderRecipientInput[] = members.map((member) => ({
    projectId: member.projectId,
    userId: member.userId,
    userName: member.user.name,
  }));

  const plan = buildOverdueReminderPlan({ schedules: scheduleInputs, recipients, now });

  const userIds = Array.from(new Set(plan.map((item) => item.userId)));
  const paymentTermIds = Array.from(new Set(plan.map((item) => item.paymentTermId)));

  const existing =
    plan.length === 0
      ? []
      : await client.notification.findMany({
          where: {
            userId: { in: userIds },
            poPaymentTermId: { in: paymentTermIds },
          },
          select: {
            userId: true,
            poPaymentTermId: true,
            overdueCycle: true,
          },
        });

  const existingKeys = new Set(
    existing.map((row) =>
      [row.userId, row.poPaymentTermId, row.overdueCycle].join('|'),
    ),
  );

  const pending = plan.filter(
    (item) =>
      !existingKeys.has(
        [item.userId, item.paymentTermId, item.overdueCycle].join('|'),
      ),
  );

  const created: NotificationDTO[] = [];
  let skipped = 0;

  for (const item of pending) {
    try {
      const record = await client.notification.create({
        data: {
          userId: item.userId,
          projectId: item.projectId,
          purchaseOrderId: item.purchaseOrderId,
          poPaymentTermId: item.paymentTermId,
          overdueCycle: item.overdueCycle,
          title: item.title,
          message: item.message,
          dueDate: item.dueDate,
          amount: new Prisma.Decimal(item.amount),
        },
        select: { id: true, createdAt: true, isRead: true },
      });

      const dto = planToDTO(item, record);
      created.push(dto);

      if (hooks.length > 0) {
        await deliverReminder(hooks, {
          notification: dto,
          recipientUserId: item.userId,
          projectId: item.projectId,
        });
      }
    } catch (error) {
      // Race dengan proses cron lain: constraint unik menang, lewati dengan aman.
      if (isUniqueConstraintError(error)) {
        skipped += 1;
        continue;
      }

      throw error;
    }
  }

  const overdueSchedules = scheduleInputs.filter(
    (row) => computeOverdueCycle(row.dueDate, now).overdueCycle >= 1,
  ).length;

  return {
    checkedAt: now.toISOString(),
    schedulesScanned: scheduleInputs.length,
    overdueSchedules,
    remindersCreated: created.length,
    remindersSkipped: skipped,
    projectIds,
    created,
  };
}

/**
 * Memindai tagihan kontrak yang belum lunas, lalu membuat notifikasi H+2
 * setelah jatuh tempo untuk anggota proyek ber-role PIC_PROYEK.
 * Unique `[userId, contractBillingId, billingCycle]` menjamin idempoten.
 */
export async function dispatchBillingDueReminders(
  options: ReminderDispatchOptions = {},
): Promise<BillingReminderDispatchResult> {
  const client = options.client ?? db;
  const now = options.now ?? new Date();
  const hooks = options.hooks ?? [];

  const where: Prisma.ContractBillingWhereInput = {
    status: { not: 'LUNAS' },
    paidDate: null,
  };

  if (options.projectId) {
    where.contract = { projectId: options.projectId };
  }

  const billings = await client.contractBilling.findMany({
    where,
    include: {
      contract: {
        include: { project: true },
      },
    },
  });

  const billingInputs: BillingReminderInput[] = billings.map((billing) => ({
    billingId: billing.id,
    projectId: billing.contract.projectId,
    projectCode: billing.contract.project.code,
    projectName: billing.contract.project.name,
    contractName: billing.contract.name,
    invoiceNumber: billing.invoiceNumber,
    dueDate: billing.dueDate,
    amount: billing.amountNetto,
    status: billing.status,
    paidDate: billing.paidDate,
  }));

  const projectIds = Array.from(new Set(billingInputs.map((row) => row.projectId)));

  const memberWhere: Prisma.ProjectMemberWhereInput = {
    projectId: { in: projectIds },
    user: { isActive: true },
    OR: [
      { projectRole: 'PIC_PROYEK' },
      { projectRole: null, user: { role: 'PIC_PROYEK' } },
    ],
  };

  if (options.recipientUserId) {
    memberWhere.userId = options.recipientUserId;
  }

  const members =
    projectIds.length === 0
      ? []
      : await client.projectMember.findMany({
          where: memberWhere,
          select: {
            projectId: true,
            userId: true,
            user: { select: { name: true } },
          },
        });

  const recipients: ReminderRecipientInput[] = members.map((member) => ({
    projectId: member.projectId,
    userId: member.userId,
    userName: member.user.name,
  }));

  const plan = buildBillingDueReminderPlan({ billings: billingInputs, recipients, now });

  const userIds = Array.from(new Set(plan.map((item) => item.userId)));
  const billingIds = Array.from(new Set(plan.map((item) => item.billingId)));

  const existing =
    plan.length === 0
      ? []
      : await client.notification.findMany({
          where: {
            userId: { in: userIds },
            contractBillingId: { in: billingIds },
          },
          select: { userId: true, contractBillingId: true, billingCycle: true },
        });

  const existingKeys = new Set(
    existing.map((row) => [row.userId, row.contractBillingId, row.billingCycle].join('|')),
  );

  const pending = plan.filter(
    (item) =>
      !existingKeys.has([item.userId, item.billingId, item.billingCycle].join('|')),
  );

  const created: NotificationDTO[] = [];
  let skipped = 0;

  for (const item of pending) {
    try {
      const record = await client.notification.create({
        data: {
          userId: item.userId,
          projectId: item.projectId,
          contractBillingId: item.billingId,
          billingCycle: item.billingCycle,
          overdueCycle: 0,
          title: item.title,
          message: item.message,
          dueDate: item.dueDate,
          amount: new Prisma.Decimal(item.amount),
        },
        select: { id: true, createdAt: true, isRead: true },
      });

      const dto = billingPlanToDTO(item, record);
      created.push(dto);

      if (hooks.length > 0) {
        await deliverReminder(hooks, {
          notification: dto,
          recipientUserId: item.userId,
          projectId: item.projectId,
        });
      }
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        skipped += 1;
        continue;
      }

      throw error;
    }
  }

  const dueBillings = billingInputs.filter(
    (row) =>
      row.status !== 'LUNAS' &&
      row.paidDate === null &&
      computeOverdueCycle(row.dueDate, now).daysOverdue >= BILLING_REMINDER_OFFSET_DAYS,
  ).length;

  return {
    checkedAt: now.toISOString(),
    billingsScanned: billingInputs.length,
    dueBillings,
    remindersCreated: created.length,
    remindersSkipped: skipped,
    projectIds,
    created,
  };
}

function mapNotificationRow(row: {
  id: string;
  userId: string;
  projectId: string;
  purchaseOrderId: string | null;
  installmentType: PaymentType | null;
  overdueCycle: number;
  contractBillingId: string | null;
  title: string;
  message: string;
  dueDate: Date;
  amount: Prisma.Decimal;
  isRead: boolean;
  createdAt: Date;
  user: { name: string };
  project: { code: string; name: string };
  purchaseOrderItem: { poNumber: string | null } | null;
  poPaymentTerm: { label: string } | null;
  contractBilling: { invoiceNumber: string } | null;
}): NotificationDTO {
  return {
    id: row.id,
    userId: row.userId,
    recipientName: row.user.name,
    projectId: row.projectId,
    projectCode: row.project.code,
    projectName: row.project.name,
    kind: row.contractBillingId === null ? 'PAYMENT_OVERDUE' : 'BILLING_DUE',
    purchaseOrderId: row.purchaseOrderId,
    poNumber: row.purchaseOrderItem?.poNumber ?? null,
    installmentType: row.installmentType,
    termLabel: row.poPaymentTerm?.label ?? null,
    overdueCycle: row.overdueCycle,
    billingId: row.contractBillingId,
    invoiceNumber: row.contractBilling?.invoiceNumber ?? null,
    daysOverdue: computeOverdueCycle(row.dueDate).daysOverdue,
    title: row.title,
    message: row.message,
    dueDate: row.dueDate.toISOString().slice(0, 10),
    amount: decimalToMoneyString(row.amount),
    isRead: row.isRead,
    createdAt: row.createdAt.toISOString(),
  };
}

const NOTIFICATION_INCLUDE = {
  user: { select: { name: true } },
  project: { select: { code: true, name: true } },
  purchaseOrderItem: { select: { poNumber: true } },
  poPaymentTerm: { select: { label: true } },
  contractBilling: { select: { invoiceNumber: true } },
} satisfies Prisma.NotificationInclude;

/**
 * Daftar notifikasi untuk panel lonceng.
 * - KEUANGAN melihat notifikasi miliknya sendiri dan dapat menandainya dibaca.
 * - ADMIN melihat seluruh notifikasi sebagai monitoring (read-only).
 */
export async function listNotifications(
  userId: string,
  role: SystemRole,
  options: { limit?: number; client?: DbClient } = {},
): Promise<NotificationListDTO> {
  const client = options.client ?? db;
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const isAdmin = role === 'ADMIN';

  const where: Prisma.NotificationWhereInput = isAdmin ? {} : { userId };

  const [rows, unreadCount] = await Promise.all([
    client.notification.findMany({
      where,
      include: NOTIFICATION_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: limit,
    }),
    client.notification.count({ where: { ...where, isRead: false } }),
  ]);

  return {
    notifications: rows.map(mapNotificationRow),
    unreadCount,
    scope: isAdmin ? 'ALL' : 'SELF',
  };
}

/** Menandai satu notifikasi sebagai dibaca; hanya pemilik notifikasi. */
export async function markNotificationRead(
  userId: string,
  notificationId: string,
  options: { client?: DbClient } = {},
): Promise<{ id: string; isRead: true }> {
  const client = options.client ?? db;
  const notification = await client.notification.findUnique({
    where: { id: notificationId },
    select: { id: true, userId: true },
  });

  if (!notification) {
    throw new NotFoundError('Notifikasi tidak ditemukan.');
  }

  if (notification.userId !== userId) {
    throw new ForbiddenError('Notifikasi ini bukan milik Anda.');
  }

  await client.notification.update({
    where: { id: notificationId },
    data: { isRead: true },
  });

  return { id: notificationId, isRead: true };
}

/** Menandai seluruh notifikasi milik user sebagai dibaca. */
export async function markAllNotificationsRead(
  userId: string,
  options: { client?: DbClient } = {},
): Promise<{ updated: number }> {
  const client = options.client ?? db;
  const result = await client.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true },
  });

  return { updated: result.count };
}

/**
 * Fallback saat user KEUANGAN membuka aplikasi (dipanggil endpoint sync).
 * Hanya membuat notifikasi untuk user tersebut agar tidak memindai seluruh
 * proyek dan tetap aman dijalankan bersamaan dengan cron.
 */
export async function syncRemindersForUser(
  userId: string,
  options: { now?: Date; client?: DbClient } = {},
): Promise<ReminderDispatchResult> {
  if (!userId) {
    throw new UnauthorizedError();
  }

  return dispatchOverduePaymentReminders({
    now: options.now,
    client: options.client,
    recipientUserId: userId,
  });
}
