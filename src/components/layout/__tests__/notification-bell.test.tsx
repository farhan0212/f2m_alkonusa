// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => '/',
}));

const apiRequestMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api')>();
  return { ...original, apiRequest: apiRequestMock };
});

import { ToastProvider } from '@/components/ui/toast';
import { NotificationBell } from '../notification-bell';
import type { NotificationDTO, NotificationListDTO } from '@/lib/dto';

function makeNotification(overrides: Partial<NotificationDTO> = {}): NotificationDTO {
  return {
    id: 'notification-1',
    userId: 'user-keuangan',
    recipientName: 'Staf Keuangan',
    projectId: 'project-1',
    projectCode: 'F2M-001',
    projectName: 'Proyek Gedung X',
    kind: 'PAYMENT_OVERDUE',
    purchaseOrderId: 'po-1',
    poNumber: 'PO-001',
    installmentType: 'PELUNASAN',
    termLabel: 'Pelunasan',
    overdueCycle: 1,
    billingId: null,
    invoiceNumber: null,
    daysOverdue: 14,
    title: 'Jatuh Tempo Lewat 1 Minggu (Siklus #1)',
    message: 'Pelunasan PO-001 (Proyek Gedung X) belum dibayar.',
    dueDate: '2026-06-01',
    amount: '10000000.00',
    isRead: false,
    createdAt: '2026-06-15T01:00:00.000Z',
    ...overrides,
  };
}

function makeList(overrides: Partial<NotificationListDTO> = {}): NotificationListDTO {
  return {
    notifications: [makeNotification()],
    unreadCount: 1,
    scope: 'SELF',
    ...overrides,
  };
}

function renderBell(
  role: 'KEUANGAN' | 'ADMIN' | 'PIC_PROYEK' = 'KEUANGAN',
  userId = 'user-keuangan',
) {
  return render(
    <ToastProvider>
      <NotificationBell role={role} userId={userId} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

describe('NotificationBell', () => {
  it('menjalankan fallback sync sekali per sesi, menampilkan badge, dan daftar jatuh tempo', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((url: string) => {
      if (url === '/api/notifications/sync') {
        return Promise.resolve({ ok: true, remindersCreated: 1 });
      }

      return Promise.resolve(makeList());
    });

    renderBell();

    const bell = await screen.findByRole('button', {
      name: /Notifikasi \(1 notifikasi belum dibaca\)/i,
    });
    expect(apiRequestMock).toHaveBeenCalledWith('/api/notifications/sync', {
      method: 'POST',
    });

    await user.click(bell);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Proyek Gedung X · PO-001 · Pelunasan')).toBeInTheDocument();
    expect(screen.getByText(/Lewat 14 hari/)).toBeInTheDocument();
    expect(screen.getByText(/10\.000\.000/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tandai Semua Dibaca/i })).toBeInTheDocument();
  });

  it('klik item menandai dibaca lalu mengarahkan ke halaman proyek dengan toast sukses', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/notifications') {
        return Promise.resolve(makeList());
      }

      if (url === '/api/notifications/notification-1/read' && init?.method === 'PATCH') {
        return Promise.resolve({ notification: { id: 'notification-1', isRead: true } });
      }

      if (url === '/api/notifications/sync') {
        return Promise.resolve({ ok: true });
      }

      return Promise.reject(new Error(`URL tidak dikenal: ${url}`));
    });

    renderBell();
    await user.click(
      await screen.findByRole('button', { name: /Notifikasi \(1 notifikasi belum dibaca\)/i }),
    );
    await user.click(
      await screen.findByRole('button', { name: /Jatuh Tempo Lewat 1 Minggu/i }),
    );

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith('/api/notifications/notification-1/read', {
        method: 'PATCH',
      });
    });
    expect(routerMock.push).toHaveBeenCalledWith('/projects/project-1');
    expect(await screen.findByText('Notifikasi ditandai sudah dibaca.')).toBeInTheDocument();
  });

  it('Tandai Semua Dibaca mengirim read-all dan menghapus badge', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((url: string) => {
      if (url === '/api/notifications') {
        return Promise.resolve(makeList({ unreadCount: 2, notifications: [makeNotification(), makeNotification({ id: 'notification-2' })] }));
      }

      if (url === '/api/notifications/read-all') {
        return Promise.resolve({ updated: 2 });
      }

      return Promise.resolve({ ok: true });
    });

    renderBell();
    await user.click(
      await screen.findByRole('button', { name: /Notifikasi \(2 notifikasi belum dibaca\)/i }),
    );
    await user.click(screen.getByRole('button', { name: /Tandai Semua Dibaca/i }));

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith('/api/notifications/read-all', {
        method: 'POST',
      });
    });
    expect(await screen.findByText('2 notifikasi ditandai sudah dibaca.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Notifikasi \(tidak ada notifikasi baru\)/i }),
    ).toBeInTheDocument();
  });

  it('PIC Proyek menerima pengingat tagihan dan diarahkan ke tab penagihan', async () => {
    const user = userEvent.setup();
    const billingNotification = makeNotification({
      id: 'notification-billing',
      kind: 'BILLING_DUE',
      purchaseOrderId: null,
      poNumber: null,
      installmentType: null,
      billingId: 'billing-1',
      invoiceNumber: 'INV/001',
      title: 'Tagihan Jatuh Tempo 3 Hari',
    });

    apiRequestMock.mockImplementation((url: string) => {
      if (url === '/api/notifications') {
        return Promise.resolve(makeList({ notifications: [billingNotification] }));
      }

      if (url === '/api/notifications/notification-billing/read') {
        return Promise.resolve({ notification: { id: 'notification-billing', isRead: true } });
      }

      return Promise.resolve({ ok: true });
    });

    renderBell('PIC_PROYEK', 'user-pic');
    await user.click(
      await screen.findByRole('button', { name: /Notifikasi \(1 notifikasi belum dibaca\)/i }),
    );

    expect(screen.getByText('Proyek Gedung X · Tagihan INV/001')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Tagihan Jatuh Tempo 3 Hari/i }));

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith('/api/notifications/notification-billing/read', {
        method: 'PATCH',
      });
    });
    expect(routerMock.push).toHaveBeenCalledWith('/projects/project-1?tab=billing');
  });

  it('ADMIN melihat monitoring tanpa tombol tandai dan tetap bisa membuka proyek', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((url: string) => {
      if (url === '/api/notifications') {
        return Promise.resolve(
          makeList({ scope: 'ALL', unreadCount: 1, notifications: [makeNotification()] }),
        );
      }

      return Promise.resolve({ ok: true });
    });

    renderBell('ADMIN', 'user-admin');
    await user.click(
      await screen.findByRole('button', { name: /Notifikasi \(1 notifikasi belum dibaca\)/i }),
    );

    expect(screen.queryByRole('button', { name: /Tandai Semua Dibaca/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Ditujukan ke: Staf Keuangan/)).toBeInTheDocument();

    await user.click(
      await screen.findByRole('button', { name: /Jatuh Tempo Lewat 1 Minggu/i }),
    );

    expect(routerMock.push).toHaveBeenCalledWith('/projects/project-1');
    expect(
      apiRequestMock.mock.calls.some(([url]) => String(url).endsWith('/read')),
    ).toBe(false);
  });

  it('menampilkan pesan kosong saat tidak ada pengingat', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((url: string) => {
      if (url === '/api/notifications') {
        return Promise.resolve(makeList({ notifications: [], unreadCount: 0 }));
      }

      return Promise.resolve({ ok: true });
    });

    renderBell();
    await user.click(
      await screen.findByRole('button', { name: /Notifikasi \(tidak ada notifikasi baru\)/i }),
    );

    expect(await screen.findByText('Belum ada pengingat jatuh tempo')).toBeInTheDocument();
  });
});
