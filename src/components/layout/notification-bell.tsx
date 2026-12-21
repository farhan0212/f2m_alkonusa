'use client';

import { Bell, CheckCheck, RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Alert, EmptyState } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { apiRequest, errorMessage } from '@/lib/api';
import type { NotificationDTO, NotificationListDTO } from '@/lib/dto';
import { formatCurrency, formatDate } from '@/lib/format';
import type { Role } from '@/lib/roles';

function wibDateKey(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const pick = (type: 'year' | 'month' | 'day') =>
    parts.find((part) => part.type === type)?.value ?? '00';

  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function syncThrottleKey(userId: string): string {
  return `f2m:reminder-sync:${userId}:${wibDateKey()}`;
}

function readThrottleFlag(key: string): boolean {
  try {
    return window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeThrottleFlag(key: string): void {
  try {
    window.sessionStorage.setItem(key, '1');
  } catch {
    // Mode privat / storage penuh: pengecekan tetap jalan, constraint DB
    // mencegah duplikasi notifikasi.
  }
}

function installmentLabel(type: NotificationDTO['installmentType']): string {
  if (type === null) {
    return 'Termin';
  }

  return type === 'DP' ? 'DP' : 'Pelunasan';
}

function notificationHref(notification: NotificationDTO): string {
  return notification.kind === 'BILLING_DUE'
    ? `/projects/${notification.projectId}?tab=billing`
    : `/projects/${notification.projectId}`;
}

/**
 * Lonceng notifikasi jatuh tempo pembayaran.
 *
 * - KEUANGAN: melihat notifikasi miliknya, dapat menandai satu/semua dibaca.
 * - ADMIN: monitoring seluruh notifikasi (read-only, tanpa mengubah status).
 * - Saat KEUANGAN membuka aplikasi, fallback sync dijalankan maksimal sekali
 *   per hari per sesi (sessionStorage) agar pengingat tetap muncul tanpa cron.
 */
export function NotificationBell({ role, userId }: { role: Role; userId: string }) {
  const router = useRouter();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<NotificationListDTO>({
    notifications: [],
    unreadCount: 0,
    scope: role === 'ADMIN' ? 'ALL' : 'SELF',
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // ADMIN hanya memantau; pemilik notifikasi (KEUANGAN/PIC Proyek) boleh menandai dibaca.
  const canMarkRead = role === 'KEUANGAN' || role === 'PIC_PROYEK';

  const load = useCallback(async () => {
    setLoadError(null);

    try {
      const result = await apiRequest<NotificationListDTO>('/api/notifications');

      if (result && Array.isArray(result.notifications)) {
        setData(result);
      }
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (role === 'KEUANGAN') {
        const key = syncThrottleKey(userId);

        if (!readThrottleFlag(key)) {
          writeThrottleFlag(key);

          try {
            await apiRequest('/api/notifications/sync', { method: 'POST' });
          } catch (error) {
            // Fallback bersifat best-effort; error tidak boleh mengganggu UI.
            console.warn('[reminder-sync]', errorMessage(error));
          }
        }
      }

      if (!cancelled) {
        await load();
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [load, role, userId]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const openPanel = () => {
    setOpen((current) => !current);
    void load();
  };

  const openNotification = async (notification: NotificationDTO) => {
    if (!canMarkRead) {
      router.push(notificationHref(notification));
      return;
    }

    if (pendingId) {
      return;
    }

    if (notification.isRead) {
      router.push(notificationHref(notification));
      return;
    }

    setPendingId(notification.id);

    try {
      await apiRequest(`/api/notifications/${notification.id}/read`, { method: 'PATCH' });

      setData((current) => ({
        ...current,
        notifications: current.notifications.map((item) =>
          item.id === notification.id ? { ...item, isRead: true } : item,
        ),
        unreadCount: Math.max(0, current.unreadCount - 1),
      }));

      notify('success', 'Notifikasi ditandai sudah dibaca.');
      router.push(notificationHref(notification));
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setPendingId(null);
    }
  };

  const markAllRead = async () => {
    if (markingAll || data.unreadCount === 0) {
      return;
    }

    const total = data.unreadCount;
    setMarkingAll(true);

    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });

      setData((current) => ({
        ...current,
        notifications: current.notifications.map((item) => ({ ...item, isRead: true })),
        unreadCount: 0,
      }));

      notify('success', `${total} notifikasi ditandai sudah dibaca.`);
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setMarkingAll(false);
    }
  };

  const unreadLabel =
    data.unreadCount > 0 ? `${data.unreadCount} notifikasi belum dibaca` : 'tidak ada notifikasi baru';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={openPanel}
        aria-label={`Notifikasi (${unreadLabel})`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative grid size-9 cursor-pointer place-items-center rounded-lg border border-slate-300 bg-white text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
      >
        <Bell aria-hidden className="size-4" />
        {data.unreadCount > 0 ? (
          <span className="absolute -top-1.5 -right-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-4 text-white ring-2 ring-white">
            {data.unreadCount > 99 ? '99+' : data.unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Daftar notifikasi jatuh tempo"
          className="absolute top-full right-0 z-50 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        >
          <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
            <div>
              <p className="text-sm font-semibold text-slate-900">Notifikasi Jatuh Tempo</p>
              <p className="text-xs text-slate-500">
                {data.scope === 'ALL' ? 'Monitoring seluruh divisi keuangan' : 'Pengingat 2 mingguan'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {data.unreadCount > 0 ? (
                <Badge tone="danger">{data.unreadCount} baru</Badge>
              ) : (
                <Badge tone="success">Aman</Badge>
              )}
            </div>
          </div>

          {canMarkRead ? (
            <div className="flex justify-end border-b border-slate-100 px-3 py-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                loading={markingAll}
                disabled={data.unreadCount === 0}
                onClick={markAllRead}
                leadingIcon={<CheckCheck aria-hidden className="size-4" />}
              >
                Tandai Semua Dibaca
              </Button>
            </div>
          ) : null}

          <div className="max-h-96 overflow-y-auto">
            {loading ? (
              <p className="px-3 py-6 text-center text-xs text-slate-500">Memuat notifikasi…</p>
            ) : loadError ? (
              <div className="space-y-2 p-3">
                <Alert tone="danger" title="Gagal memuat notifikasi">
                  {errorMessage(loadError)}
                </Alert>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void load()}
                  leadingIcon={<RefreshCw aria-hidden className="size-4" />}
                >
                  Coba Lagi
                </Button>
              </div>
            ) : data.notifications.length === 0 ? (
              <div className="p-3">
                <EmptyState
                  title="Belum ada pengingat jatuh tempo"
                  description="Notifikasi muncul otomatis saat termin rencana bayar PO atau tagihan kontrak terlambat."
                />
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.notifications.map((notification) => (
                  <li key={notification.id}>
                    <button
                      type="button"
                      onClick={() => void openNotification(notification)}
                      disabled={pendingId === notification.id}
                      className="flex w-full cursor-pointer flex-col gap-1 px-3 py-2.5 text-left transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-500 disabled:cursor-wait disabled:opacity-70"
                    >
                      <span className="flex items-start gap-2">
                        <span
                          aria-hidden
                          className={`mt-1.5 size-2 shrink-0 rounded-full ${
                            notification.isRead ? 'bg-slate-300' : 'bg-rose-500'
                          }`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-slate-900">
                            {notification.title}
                          </span>
                          <span className="mt-0.5 block text-xs text-slate-600">
                            {notification.projectName} ·{' '}
                            {notification.kind === 'BILLING_DUE'
                              ? `Tagihan ${notification.invoiceNumber ?? 'tanpa nomor'}`
                              : `${notification.poNumber ?? 'Tanpa No. PO'} · ${notification.termLabel ?? installmentLabel(notification.installmentType)}`}
                          </span>
                          <span className="mt-0.5 block text-xs text-rose-700">
                            Lewat {notification.daysOverdue} hari · jatuh tempo{' '}
                            {formatDate(notification.dueDate)} ·{' '}
                            <span className="font-semibold">{formatCurrency(notification.amount)}</span>
                          </span>
                          {data.scope === 'ALL' ? (
                            <span className="mt-0.5 block text-[11px] text-slate-500">
                              Ditujukan ke: {notification.recipientName}
                              {notification.isRead ? ' (sudah dibaca)' : ' (belum dibaca)'}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
