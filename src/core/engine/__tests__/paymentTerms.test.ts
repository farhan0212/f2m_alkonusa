import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import {
  aggregatePoCashOutRows,
  buildReconciledPaymentTerms,
  effectiveCashOutDate,
  formatDateOnly,
  reconcilePaymentTerms,
  resolvePaymentTerms,
  resolvePoCashOutView,
  summarizePaymentTerms,
  type PaymentTermCalcInput,
  type ResolvedPaymentTerm,
} from '../paymentTerms';

function makeDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function resolved(overrides: Partial<ResolvedPaymentTerm> = {}): ResolvedPaymentTerm {
  return {
    id: 'term-1',
    label: 'Termin',
    percentage: null,
    amount: new Decimal('100.00'),
    plannedDate: null,
    paymentMethod: 'TRANSFER',
    status: 'BELUM_BAYAR',
    giroNumber: null,
    giroDueDate: null,
    paidDate: null,
    notes: null,
    sortOrder: 0,
    ...overrides,
  };
}

describe('paymentTerms.resolvePaymentTerms & reconcilePaymentTerms', () => {
  it('menurunkan nominal dari persentase PO', () => {
    const terms = resolvePaymentTerms('10000000', [
      { label: 'DP', percentage: '30', sortOrder: 0 },
      { label: 'Pelunasan', percentage: '70', sortOrder: 1 },
    ]);

    expect(terms[0].amount.toFixed(2)).toBe('3000000.00');
    expect(terms[1].amount.toFixed(2)).toBe('7000000.00');
  });

  it('menyerap selisih pembulatan ke termin terakhir (CQ = 0)', () => {
    const raw = resolvePaymentTerms('1000', [
      { label: 'Termin 1', percentage: '33.3333' },
      { label: 'Termin 2', percentage: '33.3333' },
      { label: 'Termin 3', percentage: '33.3334' },
    ]);
    const result = reconcilePaymentTerms('1000', raw);
    const total = result.terms.reduce((sum, term) => sum.plus(term.amount), new Decimal(0));

    expect(total.toFixed(2)).toBe('1000.00');
    expect(result.terms[2].amount.toFixed(2)).toBe(
      new Decimal('1000').minus(result.terms[0].amount).minus(result.terms[1].amount).toFixed(2),
    );
  });

  it('melempar error bila termin kosong tetapi PO bernilai', () => {
    expect(() => reconcilePaymentTerms('1000', [])).toThrow(RangeError);
  });

  it('buildReconciledPaymentTerms menghasilkan total persis poValue', () => {
    const terms = buildReconciledPaymentTerms('999999.99', [
      { label: 'CBD', amount: '999999.99' },
    ]);

    expect(terms[0].amount.toFixed(2)).toBe('999999.99');
  });
});

describe('paymentTerms.effectiveCashOutDate', () => {
  it('BELUM_BAYAR memakai plannedDate', () => {
    const result = effectiveCashOutDate(
      resolved({ status: 'BELUM_BAYAR', plannedDate: makeDate('2026-07-10') }),
    );

    expect(result && formatDateOnly(result)).toBe('2026-07-10');
  });

  it('LUNAS TRANSFER memakai paidDate', () => {
    const result = effectiveCashOutDate(
      resolved({
        status: 'LUNAS',
        paymentMethod: 'TRANSFER',
        plannedDate: makeDate('2026-07-10'),
        paidDate: makeDate('2026-07-12'),
      }),
    );

    expect(result && formatDateOnly(result)).toBe('2026-07-12');
  });

  it('GIRO_BEREDAR memakai giroDueDate, bukan tanggal penyerahan', () => {
    const result = effectiveCashOutDate(
      resolved({
        status: 'GIRO_BEREDAR',
        paymentMethod: 'GIRO',
        plannedDate: makeDate('2026-06-01'),
        giroDueDate: makeDate('2026-08-01'),
      }),
    );

    expect(result && formatDateOnly(result)).toBe('2026-08-01');
  });

  it('LUNAS GIRO memakai paidDate atau giroDueDate', () => {
    const withPaid = effectiveCashOutDate(
      resolved({
        status: 'LUNAS',
        paymentMethod: 'GIRO',
        paidDate: makeDate('2026-08-02'),
        giroDueDate: makeDate('2026-08-01'),
      }),
    );
    const withoutPaid = effectiveCashOutDate(
      resolved({
        status: 'LUNAS',
        paymentMethod: 'GIRO',
        giroDueDate: makeDate('2026-08-01'),
      }),
    );

    expect(withPaid && formatDateOnly(withPaid)).toBe('2026-08-02');
    expect(withoutPaid && formatDateOnly(withoutPaid)).toBe('2026-08-01');
  });
});

describe('paymentTerms.resolvePoCashOutView', () => {
  const terms: PaymentTermCalcInput[] = [
    {
      id: 't1',
      label: 'DP',
      amount: '300',
      plannedDate: '2026-05-01',
      paymentMethod: 'TRANSFER',
      status: 'LUNAS',
      paidDate: '2026-05-03',
    },
    {
      id: 't2',
      label: 'Pelunasan Produksi',
      amount: '600',
      plannedDate: '2026-06-01',
      paymentMethod: 'TRANSFER',
      status: 'BELUM_BAYAR',
    },
    {
      id: 't3',
      label: 'On Site / MOS',
      amount: '100',
      paymentMethod: 'GIRO',
      status: 'GIRO_BEREDAR',
      giroNumber: 'BG-001',
      giroDueDate: '2026-08-01',
    },
  ];

  it('memakai termin sebagai satu-satunya sumber cash out', () => {
    const view = resolvePoCashOutView({
      poValue: '1000',
      paymentTerms: terms,
    });

    expect(view.source).toBe('TERM');
    expect(view.rows).toHaveLength(3);
    expect(view.rows.map((row) => row.periodMonth)).toEqual([5, 6, 8]);
  });

  it('agregasi periode dan unassigned dihitung dengan Decimal', () => {
    const view = resolvePoCashOutView({ poValue: '1000', paymentTerms: terms });
    const aggregate = aggregatePoCashOutRows(view.rows);

    expect(aggregate.totalAmount.toFixed(2)).toBe('1000.00');
    expect(aggregate.periods.map((entry) => entry.period.periodMonth)).toEqual([5, 6, 8]);
    expect(aggregate.unassignedAmount.toFixed(2)).toBe('0.00');
  });

  it('produksi ringkasan termin: lunas, giro beredar, overdue', () => {
    const view = resolvePoCashOutView({ poValue: '1000', paymentTerms: terms });
    const summary = summarizePaymentTerms(view.rows, '2026-07-01');

    expect(summary.totalAmount.toFixed(2)).toBe('1000.00');
    expect(summary.paidAmount.toFixed(2)).toBe('300.00');
    expect(summary.giroOutstandingAmount.toFixed(2)).toBe('100.00');
    expect(summary.giroOutstandingCount).toBe(1);
    expect(summary.remainingAmount.toFixed(2)).toBe('700.00');
    expect(summary.overdueAmount.toFixed(2)).toBe('600.00');
  });
});
