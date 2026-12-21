import { describe, expect, it } from 'vitest';

import {
  buildProjectDirectionSummary,
  calculateWeightedCumulativeProgress,
  latestCumulativeProgress,
} from '../projectDirectionSummary';

describe('projectDirectionSummary.latestCumulativeProgress', () => {
  it('mengambil progres kumulatif terakhir yang terisi', () => {
    const result = latestCumulativeProgress([
      { cumulativeProgress: '10.00' },
      { cumulativeProgress: '25.50' },
      { cumulativeProgress: null },
    ]);

    expect(result?.toFixed(4)).toBe('25.5000');
  });

  it('mengembalikan null bila belum ada progres', () => {
    expect(latestCumulativeProgress([{ cumulativeProgress: null }, { cumulativeProgress: null }])).toBeNull();
    expect(latestCumulativeProgress([])).toBeNull();
  });
});

describe('projectDirectionSummary.calculateWeightedCumulativeProgress', () => {
  it('menimbang progres dengan nilai kontrak', () => {
    const result = calculateWeightedCumulativeProgress([
      {
        contractId: 'a',
        contractName: 'Kontrak A',
        contractValue: '1000000.00',
        months: [{ cumulativeProgress: '80.00' }],
      },
      {
        contractId: 'b',
        contractName: 'Kontrak B',
        contractValue: '3000000.00',
        months: [{ cumulativeProgress: '20.00' }],
      },
    ]);

    // (80 × 1.000.000 + 20 × 3.000.000) ÷ 4.000.000 = 35%
    expect(result.toFixed(4)).toBe('35.0000');
  });

  it('menghitung kontrak tanpa progres sebagai 0%', () => {
    const result = calculateWeightedCumulativeProgress([
      {
        contractId: 'a',
        contractName: 'Kontrak A',
        contractValue: '1000000.00',
        months: [{ cumulativeProgress: '50.00' }],
      },
      {
        contractId: 'b',
        contractName: 'Kontrak B',
        contractValue: '1000000.00',
        months: [{ cumulativeProgress: null }],
      },
    ]);

    expect(result.toFixed(4)).toBe('25.0000');
  });

  it('memakai rata-rata sederhana bila seluruh nilai kontrak nol', () => {
    const result = calculateWeightedCumulativeProgress([
      {
        contractId: 'a',
        contractName: 'Kontrak A',
        contractValue: '0.00',
        months: [{ cumulativeProgress: '40.00' }],
      },
      {
        contractId: 'b',
        contractName: 'Kontrak B',
        contractValue: '0.00',
        months: [{ cumulativeProgress: '60.00' }],
      },
    ]);

    expect(result.toFixed(4)).toBe('50.0000');
  });

  it('mengembalikan 0 untuk daftar kontrak kosong', () => {
    expect(calculateWeightedCumulativeProgress([]).toFixed(4)).toBe('0.0000');
  });
});

describe('projectDirectionSummary.buildProjectDirectionSummary', () => {
  it('menghitung nilai, rasio, sisa, dan meneruskan flag status', () => {
    const result = buildProjectDirectionSummary({
      contractValue: '10000000.00',
      cashInPlanned: '4000000.00',
      cashInRealized: '2500000.00',
      cashOutPlanned: '1200000.00',
      cashOutRealized: '800000.00',
      nettCashFlow: '500000.00',
      closingCashBalance: '500000.00',
      hasDeficitAlert: true,
      progressIsComplete: true,
      contracts: [
        {
          contractId: 'a',
          contractName: 'Kontrak A',
          contractValue: '10000000.00',
          months: [{ cumulativeProgress: '25.00' }],
        },
      ],
    });

    expect(result.contractValue.toFixed(2)).toBe('10000000.00');
    expect(result.cashOutTotal.toFixed(2)).toBe('2000000.00');
    expect(result.cashInCollectionRate.toFixed(4)).toBe('62.5000');
    expect(result.cashOutPaymentRate.toFixed(4)).toBe('40.0000');
    expect(result.remainingCashIn.toFixed(2)).toBe('1500000.00');
    expect(result.remainingCashOut.toFixed(2)).toBe('1200000.00');
    expect(result.cumulativeProgress.toFixed(4)).toBe('25.0000');
    expect(result.progressIsComplete).toBe(true);
    expect(result.hasDeficitAlert).toBe(true);
    expect(result.contracts).toHaveLength(1);
    expect(result.contracts[0].latestCumulativeProgress?.toFixed(4)).toBe('25.0000');
  });

  it('mengembalikan 0 untuk rasio ketika rencana masih kosong', () => {
    const result = buildProjectDirectionSummary({
      contractValue: '0.00',
      cashInPlanned: '0.00',
      cashInRealized: '100.00',
      cashOutPlanned: '0.00',
      cashOutRealized: '0.00',
      nettCashFlow: '100.00',
      closingCashBalance: '100.00',
    });

    expect(result.cashInCollectionRate.toFixed(4)).toBe('0.0000');
    expect(result.cashOutPaymentRate.toFixed(4)).toBe('0.0000');
    expect(result.progressIsComplete).toBe(false);
    expect(result.hasDeficitAlert).toBe(false);
    expect(result.contracts).toEqual([]);
  });

  it('menjaga sisa Cash In tetap negatif bila realisasi melampaui rencana', () => {
    const result = buildProjectDirectionSummary({
      contractValue: '1000.00',
      cashInPlanned: '100.00',
      cashInRealized: '150.00',
      cashOutPlanned: '0.00',
      cashOutRealized: '0.00',
      nettCashFlow: '150.00',
      closingCashBalance: '150.00',
    });

    expect(result.remainingCashIn.toFixed(2)).toBe('-50.00');
  });
});
