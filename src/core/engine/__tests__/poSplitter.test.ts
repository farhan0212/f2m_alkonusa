import { describe, expect, it } from 'vitest';

import {
  aggregateBudgetVsPo,
  aggregateSplitPoGroups,
} from '../poSplitter';
import { expectMoney, expectPercent } from './testUtils';

describe('poSplitter.aggregateBudgetVsPo (Multi-PO / Split PO)', () => {
  it('membandingkan SUM(poValue) terhadap PB yang dihitung satu kali', () => {
    const result = aggregateBudgetVsPo({
      pbBudgetValue: '5000000000',
      purchaseOrders: [
        { poValue: '1500000000', isForecast: true },
        { poValue: '2000000000', isForecast: false },
        { poValue: '500000000', isForecast: true },
      ],
    });

    expectMoney(result.pbBudgetValue, '5000000000.00');
    expectMoney(result.totalPoValue, '4000000000.00');
    expectMoney(result.forecastPoValue, '2000000000.00');
    expectMoney(result.actualPoValue, '2000000000.00');
    expectMoney(result.variance, '1000000000.00');
    expectPercent(result.variancePercentage, '20.0000');
    expect(result.isOverBudget).toBe(false);
    expect(result.isFullyAllocated).toBe(false);
    expect(result.poCount).toBe(3);
    expect(result.actualPoCount).toBe(1);
    expect(result.forecastPoCount).toBe(2);
  });

  it('mendeteksi alokasi penuh (variance = 0) dan over budget', () => {
    const full = aggregateBudgetVsPo({
      pbBudgetValue: '3000000000',
      purchaseOrders: [
        { poValue: '1000000000' },
        { poValue: '1000000000' },
        { poValue: '1000000000' },
      ],
    });

    expectMoney(full.variance, '0.00');
    expect(full.isFullyAllocated).toBe(true);
    expect(full.isOverBudget).toBe(false);

    const over = aggregateBudgetVsPo({
      pbBudgetValue: '2000000000',
      purchaseOrders: [{ poValue: '2500000000' }],
    });

    expectMoney(over.variance, '-500000000.00');
    expectPercent(over.variancePercentage, '-25.0000');
    expect(over.isOverBudget).toBe(true);
  });

  it('mengembalikan variancePercentage null saat PB nol', () => {
    const result = aggregateBudgetVsPo({
      pbBudgetValue: 0,
      purchaseOrders: [{ poValue: '100000' }],
    });

    expect(result.variancePercentage).toBeNull();
    expect(result.isOverBudget).toBe(true);
  });
});

describe('poSplitter.aggregateSplitPoGroups', () => {
  it('tidak menggandakan PB saat satu PB dipecah menjadi banyak PO', () => {
    const result = aggregateSplitPoGroups([
      { budgetItemId: 'PB-001', pbBudgetValue: '2000000000', poValue: '700000000', isForecast: true },
      { budgetItemId: 'PB-001', pbBudgetValue: '2000000000', poValue: '300000000', isForecast: false },
      { budgetItemId: 'PB-002', pbBudgetValue: '500000000', poValue: '500000000', isForecast: false },
    ]);

    expect(result.groups).toHaveLength(2);

    const first = result.groups[0];
    expect(first.budgetItemId).toBe('PB-001');
    expectMoney(first.pbBudgetValue, '2000000000.00');
    expectMoney(first.totalPoValue, '1000000000.00');
    expectMoney(first.variance, '1000000000.00');
    expect(first.poCount).toBe(2);
    expect(first.actualPoCount).toBe(1);
    expect(first.forecastPoCount).toBe(1);

    expectMoney(result.totals.totalPbBudgetValue, '2500000000.00');
    expectMoney(result.totals.totalPoValue, '1500000000.00');
    expectMoney(result.totals.totalVariance, '1000000000.00');
    expect(result.totals.budgetItemCount).toBe(2);
    expect(result.totals.poCount).toBe(3);
    expect(result.totals.overBudgetItemCount).toBe(0);
    expect(result.totals.missingPbItemCount).toBe(0);
  });

  it('menghitung PB sekali meskipun nilai PB berulang pada setiap baris PO', () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({
      budgetItemId: 'PB-X',
      pbBudgetValue: '1000000000',
      poValue: '200000000',
      isForecast: index < 3,
    }));

    const result = aggregateSplitPoGroups(rows);

    expectMoney(result.groups[0].pbBudgetValue, '1000000000.00');
    expectMoney(result.totals.totalPbBudgetValue, '1000000000.00');
    expectMoney(result.totals.totalPoValue, '1000000000.00');
    expect(result.groups[0].isFullyAllocated).toBe(true);
  });

  it('menolak nilai PB yang saling bertentangan dalam satu item anggaran', () => {
    expect(() =>
      aggregateSplitPoGroups([
        { budgetItemId: 'PB-001', pbBudgetValue: '1000000000', poValue: '500000000' },
        { budgetItemId: 'PB-001', pbBudgetValue: '1100000000', poValue: '500000000' },
      ]),
    ).toThrow(RangeError);
  });

  it('menandai item tanpa PB dan menghitung variance negatif', () => {
    const result = aggregateSplitPoGroups([
      { budgetItemId: 'PB-TANPA-ANGGARAN', poValue: '250000000' },
    ]);

    expect(result.groups[0].isPbMissing).toBe(true);
    expectMoney(result.groups[0].pbBudgetValue, '0.00');
    expectMoney(result.groups[0].variance, '-250000000.00');
    expect(result.totals.missingPbItemCount).toBe(1);
    expect(result.totals.overBudgetItemCount).toBe(1);
  });

  it('mengembalikan hasil kosong untuk daftar kosong', () => {
    const result = aggregateSplitPoGroups([]);

    expect(result.groups).toEqual([]);
    expectMoney(result.totals.totalPbBudgetValue, '0.00');
    expectMoney(result.totals.totalPoValue, '0.00');
    expect(result.totals.poCount).toBe(0);
  });
});

