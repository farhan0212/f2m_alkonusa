// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMock = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
}));

const apiRequestMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...original,
    apiRequest: apiRequestMock,
  };
});

import type { PaymentTermDTO } from '@/lib/dto';
import { makeProcurement, makeProject } from '@/test/fixtures';

import { flattenPoTermRows } from '../po-tree';
import { ProcurementTab } from '../procurement-tab';

function makeTerms(): PaymentTermDTO[] {
  return [
    {
      id: 'term-1',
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
      id: 'term-2',
      label: 'Termin 1',
      sortOrder: 1,
      percentage: '40.0000',
      amount: '4000000.00',
      plannedDate: '2026-02-28',
      paymentMethod: 'GIRO',
      status: 'GIRO_BEREDAR',
      giroNumber: 'BG-001',
      giroDueDate: '2026-03-31',
      paidDate: null,
      notes: null,
    },
    {
      id: 'term-3',
      label: 'Pelunasan',
      sortOrder: 2,
      percentage: '40.0000',
      amount: '4000000.00',
      plannedDate: '2026-03-31',
      paymentMethod: 'TRANSFER',
      status: 'LUNAS',
      giroNumber: null,
      giroDueDate: null,
      paidDate: '2026-03-30',
      notes: null,
    },
  ];
}

function makeTermProcurement() {
  const procurement = makeProcurement();
  const po = procurement.items[0].purchaseOrders[0];

  procurement.items[0].purchaseOrders = [
    {
      ...po,
      paymentTerms: makeTerms(),
      hasPaymentTerms: true,
    },
  ];

  return procurement;
}

function renderTab(procurement = makeTermProcurement(), notify = vi.fn()) {
  return render(
    <ProcurementTab
      project={makeProject()}
      procurement={procurement}
      effectiveRole="ADMIN"
      notify={notify}
    />,
  );
}

describe('po-tree termin', () => {
  it('menampilkan PO datar tanpa termin', () => {
    const procurement = makeProcurement();
    procurement.items[0].purchaseOrders[0].paymentTerms = [];
    procurement.items[0].purchaseOrders[0].hasPaymentTerms = false;

    const rows = flattenPoTermRows(procurement.items[0].purchaseOrders, new Set());

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'po', hasTerms: false, expanded: false, termCount: 0 });
  });

  it('meratak termin di bawah PO hanya saat PO dibuka', () => {
    const orders = makeTermProcurement().items[0].purchaseOrders;

    const collapsed = flattenPoTermRows(orders, new Set());
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]).toMatchObject({ kind: 'po', hasTerms: true, expanded: false });

    const expanded = flattenPoTermRows(orders, new Set(['po-1']));
    expect(expanded.map((row) => row.kind)).toEqual(['po', 'term', 'term', 'term']);
    expect(expanded[1]).toMatchObject({ kind: 'term', index: 0, count: 3 });
    expect(expanded[3]).toMatchObject({ kind: 'term', index: 2, count: 3 });
  });
});

describe('ProcurementTab hirarki termin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiRequestMock.mockReset();
  });

  it('menampilkan rincian termin di bawah PO dan bisa ditutup', async () => {
    const user = userEvent.setup();
    renderTab();

    expect(screen.getAllByText('3 termin').length).toBeGreaterThan(0);
    expect(screen.getByText('Termin 1/3')).toBeInTheDocument();
    expect(screen.getByText('Termin 3/3')).toBeInTheDocument();
    expect(screen.getByText('BG-001', { exact: false })).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: 'Tutup termin PO PO/001' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);

    expect(screen.queryByText('Termin 1/3')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buka termin PO PO/001' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('tidak lagi menampilkan aksi Split PO', () => {
    renderTab();

    expect(screen.queryByRole('button', { name: 'Split PO' })).not.toBeInTheDocument();
  });
});
