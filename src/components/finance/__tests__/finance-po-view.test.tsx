// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const apiRequestMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api')>();
  return { ...original, apiRequest: apiRequestMock };
});

import { ToastProvider } from '@/components/ui/toast';
import type { FinancePoPageDTO, FinancePoTermRowDTO } from '@/lib/dto';
import { FinancePoView } from '../finance-po-view';

function makePage(overrides: Partial<FinancePoPageDTO> = {}): FinancePoPageDTO {
  return {
    rows: [
      {
        id: 'po-1',
        poNumber: 'PO-2026-001',
        isForecast: false,
        projectId: 'project-1',
        projectCode: 'F2M-001',
        projectName: 'Proyek Gedung X',
        projectStatus: 'AKTIF',
        vendor: 'PT Sumber Jaya',
        brand: 'Merek A',
        budgetItemCode: 'A-001',
        budgetItemDescription: 'Besi beton',
        poValue: '1000000.00',
        paidAmount: '200000.00',
        remainingAmount: '800000.00',
        giroOutstandingAmount: '0.00',
        nextDueDate: '2026-06-20',
        nextDuePaymentType: 'DP',
        nextDueLabel: 'DP',
        daysUntilDue: 5,
        dueSoonOrOverdueAmount: '200000.00',
        status: 'JATUH_TEMPO',
        paymentTermsCount: 0,
      },
    ],
    terms: [],
    view: 'po',
    kpis: {
      totalActivePoValue: '1000000.00',
      totalPaid: '200000.00',
      totalGiroOutstanding: '0.00',
      giroOutstandingCount: 0,
      remainingDebt: '800000.00',
      dueOrOverdueAmount: '200000.00',
      activePoCount: 1,
      overduePoCount: 0,
      dueSoonPoCount: 1,
    },
    filters: {
      projects: [{ id: 'project-1', code: 'F2M-001', name: 'Proyek Gedung X' }],
      vendors: ['PT Sumber Jaya'],
      statuses: ['SEMUA', 'OVERDUE', 'JATUH_TEMPO'],
      methods: ['TRANSFER', 'GIRO', 'CASH'],
      views: ['po', 'termin'],
    },
    today: '2026-06-15',
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    generatedAt: '2026-06-15T01:00:00.000Z',
    ...overrides,
  };
}

function makeTermRow(overrides: Partial<FinancePoTermRowDTO> = {}): FinancePoTermRowDTO {
  return {
    id: 'po-1:term-1',
    termId: 'term-1',
    scheduleId: null,
    source: 'TERM',
    projectId: 'project-1',
    projectCode: 'F2M-001',
    projectName: 'Proyek Gedung X',
    projectStatus: 'AKTIF',
    purchaseOrderItemId: 'po-1',
    poNumber: 'PO-2026-001',
    isForecast: false,
    vendor: 'PT Sumber Jaya',
    brand: 'Merek A',
    label: 'Termin 1',
    paymentMethod: 'TRANSFER',
    status: 'BELUM_BAYAR',
    displayStatus: 'BELUM_BAYAR',
    amount: '500000.00',
    plannedDate: '2026-06-20',
    paidDate: null,
    giroNumber: null,
    giroDueDate: null,
    effectiveDate: '2026-06-20',
    daysUntilDue: 5,
    isLocked: false,
    notes: null,
    ...overrides,
  };
}

function renderView(data: FinancePoPageDTO = makePage()) {
  return render(
    <ToastProvider>
      <FinancePoView initialData={data} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FinancePoView', () => {
  it('menampilkan 4 KPI, kolom tabel, dan data PO awal', () => {
    renderView();

    expect(screen.getByText('Total Nilai PO Aktif')).toBeInTheDocument();
    expect(screen.getByText('Total Sudah Dibayar')).toBeInTheDocument();
    expect(screen.getByText('Sisa Hutang')).toBeInTheDocument();
    expect(screen.getByText('Tagihan Jatuh Tempo/Overdue')).toBeInTheDocument();

    for (const header of [
      'No PO',
      'Proyek',
      'Vendor',
      'Total Nilai',
      'Sudah Dibayar',
      'Sisa',
      'Jatuh Tempo',
      'Status',
    ]) {
      expect(screen.getByRole('columnheader', { name: header })).toBeInTheDocument();
    }

    expect(screen.getByText('PO-2026-001')).toBeInTheDocument();
    expect(screen.getAllByText('PT Sumber Jaya').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Lihat Proyek' })).toHaveAttribute(
      'href',
      '/projects/project-1?tab=procurement',
    );
  });

  it('tombol Export Excel bertipe button dan memuat ulang data saat filter berubah', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockResolvedValue(makePage());

    renderView();

    expect(screen.getByRole('button', { name: 'Export Excel' })).toHaveAttribute(
      'type',
      'button',
    );

    await user.selectOptions(screen.getByLabelText('Proyek'), 'project-1');

    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith(expect.stringContaining('projectId=project-1')),
    );
  });

  it('menampilkan toast sukses setelah laporan Excel berhasil diunduh', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['x']) }),
    );
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:mock'),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    renderView();
    await user.click(screen.getByRole('button', { name: 'Export Excel' }));

    expect(await screen.findByText('Laporan Excel Semua PO berhasil diunduh.')).toBeInTheDocument();
  });

  it('menampilkan toast error berbahasa Indonesia bila unduhan gagal', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    renderView();
    await user.click(screen.getByRole('button', { name: 'Export Excel' }));

    expect(
      await screen.findByText(
        'Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
      ),
    ).toBeInTheDocument();
  });

  it('menampilkan empty state ketika tidak ada PO yang cocok', () => {
    renderView(makePage({ rows: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 } }));

    expect(screen.getByText('Belum ada PO yang cocok')).toBeInTheDocument();
  });

  it('berpindah ke mode Per Termin dan memanggil API dengan view=termin', async () => {
    const user = userEvent.setup();
    apiRequestMock.mockResolvedValue(
      makePage({
        view: 'termin',
        rows: [],
        terms: [makeTermRow()],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      }),
    );

    renderView();
    await user.click(screen.getByRole('button', { name: 'Per Termin' }));

    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith(expect.stringContaining('view=termin')),
    );
    expect(await screen.findByText('Daftar Termin Pembayaran PO')).toBeInTheDocument();
    expect(await screen.findByText('Termin 1')).toBeInTheDocument();
  });

  it('menampilkan aksi pembayaran termin sesuai metode hanya untuk KEUANGAN/ADMIN', () => {
    const term = makeTermRow();
    const data = makePage({
      view: 'termin',
      rows: [],
      terms: [term],
      filters: {
        projects: [{ id: 'project-1', code: 'F2M-001', name: 'Proyek Gedung X' }],
        vendors: ['PT Sumber Jaya'],
        statuses: ['SEMUA', 'OVERDUE', 'BELUM_BAYAR', 'GIRO_BEREDAR', 'LUNAS'],
        methods: ['TRANSFER', 'GIRO', 'CASH'],
        views: ['po', 'termin'],
      },
      pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    });

    const { unmount } = render(
      <ToastProvider>
        <FinancePoView initialData={data} userRole="KEUANGAN" />
      </ToastProvider>,
    );

    expect(screen.getByRole('button', { name: 'Bayar' })).toHaveAttribute('type', 'button');
    expect(screen.queryByRole('button', { name: 'Serahkan Giro' })).not.toBeInTheDocument();
    unmount();

    const giroView = render(
      <ToastProvider>
        <FinancePoView
          initialData={makePage({ ...data, terms: [makeTermRow({ paymentMethod: 'GIRO' })] })}
          userRole="KEUANGAN"
        />
      </ToastProvider>,
    );

    expect(screen.getByRole('button', { name: 'Serahkan Giro' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bayar' })).not.toBeInTheDocument();
    giroView.unmount();

    renderView(data);
    expect(screen.queryByRole('button', { name: 'Bayar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Serahkan Giro' })).not.toBeInTheDocument();
    expect(screen.getByText('Hanya lihat')).toBeInTheDocument();
  });
});
