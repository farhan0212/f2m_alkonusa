import { describe, expect, it } from 'vitest';

import {
  financePoQuerySchema,
  paymentTermActionSchema,
  replacePoPaymentTermsSchema,
} from '../validation';

describe('financePoQuerySchema', () => {
  it('mengisi default ketika query kosong', () => {
    const result = financePoQuerySchema.parse({});

    expect(result.status).toBe('SEMUA');
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(25);
  });

  it('mengubah string query menjadi angka', () => {
    const result = financePoQuerySchema.parse({ page: '2', pageSize: '50' });

    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(50);
  });

  it('menolak status tak dikenal', () => {
    expect(() => financePoQuerySchema.parse({ status: 'DIBAYAR' })).toThrow();
  });

  it('menolak pageSize di luar batas dan teks pencarian terlalu panjang', () => {
    expect(() => financePoQuerySchema.parse({ pageSize: '101' })).toThrow();
    expect(() => financePoQuerySchema.parse({ page: '0' })).toThrow();
    expect(() => financePoQuerySchema.parse({ q: 'x'.repeat(121) })).toThrow();
  });

  it('menerima filter proyek, vendor, dan status valid', () => {
    const result = financePoQuerySchema.parse({
      projectId: 'project-1',
      vendor: 'PT Sumber Jaya',
      status: 'OVERDUE',
      q: 'PO-001',
    });

    expect(result).toMatchObject({
      projectId: 'project-1',
      vendor: 'PT Sumber Jaya',
      status: 'OVERDUE',
      q: 'PO-001',
    });
  });

  it('menerima mode tampilan termin, metode, dan rentang tanggal efektif', () => {
    const result = financePoQuerySchema.parse({
      view: 'termin',
      method: 'GIRO',
      dateFrom: '2026-06-01',
      dateTo: '2026-06-30',
    });

    expect(result).toMatchObject({
      view: 'termin',
      method: 'GIRO',
      dateFrom: '2026-06-01',
      dateTo: '2026-06-30',
    });
  });

  it('menolak view/metode/tanggal tidak dikenal', () => {
    expect(() => financePoQuerySchema.parse({ view: 'supplier' })).toThrow();
    expect(() => financePoQuerySchema.parse({ method: 'CHEQUE' })).toThrow();
    expect(() => financePoQuerySchema.parse({ dateFrom: '2026-02-30' })).toThrow();
  });
});

describe('replacePoPaymentTermsSchema', () => {
  it('menerima termin berbasis persentase maupun nominal', () => {
    const parsed = replacePoPaymentTermsSchema.parse({
      terms: [
        {
          label: 'DP',
          sortOrder: 0,
          percentage: '30',
          plannedDate: '2026-06-01',
          paymentMethod: 'TRANSFER',
        },
        {
          label: 'Pelunasan',
          sortOrder: 1,
          amount: '7000000.00',
          paymentMethod: 'GIRO',
          notes: 'Giro mundur 30 hari',
        },
      ],
    });

    expect(parsed.terms).toHaveLength(2);
    expect(parsed.terms[0].percentage).toBe('30');
    expect(parsed.terms[1].amount).toBe('7000000.00');
  });

  it('menolak daftar kosong karena PO wajib memiliki minimal satu termin', () => {
    expect(() => replacePoPaymentTermsSchema.parse({ terms: [] })).toThrow();
  });

  it('menolak termin tanpa nominal/persentase atau mengirim keduanya', () => {
    expect(() =>
      replacePoPaymentTermsSchema.parse({ terms: [{ label: 'Termin 1' }] }),
    ).toThrow();
    expect(() =>
      replacePoPaymentTermsSchema.parse({
        terms: [{ label: 'Termin 1', percentage: '50', amount: '1000' }],
      }),
    ).toThrow();
  });

  it('menolak persentase di luar 0–100 dan label kosong', () => {
    expect(() =>
      replacePoPaymentTermsSchema.parse({
        terms: [{ label: 'DP', percentage: '120' }],
      }),
    ).toThrow();
    expect(() =>
      replacePoPaymentTermsSchema.parse({
        terms: [{ label: '   ', percentage: '10' }],
      }),
    ).toThrow();
  });
});

describe('paymentTermActionSchema', () => {
  it('memvalidasi aksi bayar, serahkan giro, cairkan giro, dan batalkan', () => {
    expect(
      paymentTermActionSchema.parse({
        action: 'bayar',
        paidDate: '2026-06-15',
        paymentMethod: 'TRANSFER',
      }),
    ).toMatchObject({ action: 'bayar', paymentMethod: 'TRANSFER' });

    expect(
      paymentTermActionSchema.parse({
        action: 'serahkan-giro',
        giroNumber: 'BG-001',
        giroDueDate: '2026-07-15',
      }),
    ).toMatchObject({ action: 'serahkan-giro', giroNumber: 'BG-001' });

    expect(paymentTermActionSchema.parse({ action: 'cairkan-giro' })).toEqual({
      action: 'cairkan-giro',
    });
    expect(paymentTermActionSchema.parse({ action: 'batalkan' })).toEqual({
      action: 'batalkan',
    });
  });

  it('melepas due date opsional dan menolak nomor giro kosong', () => {
    const parsed = paymentTermActionSchema.parse({
      action: 'serahkan-giro',
      giroNumber: ' BG-002 ',
      giroDueDate: '2026-07-15',
      notes: ' diterima ',
    });

    expect(parsed).toMatchObject({ giroNumber: 'BG-002', notes: 'diterima' });

    expect(() =>
      paymentTermActionSchema.parse({
        action: 'serahkan-giro',
        giroNumber: '',
        giroDueDate: '2026-07-15',
      }),
    ).toThrow();
  });

  it('menolak aksi tidak dikenal', () => {
    expect(() => paymentTermActionSchema.parse({ action: 'hapus' })).toThrow();
  });
});
