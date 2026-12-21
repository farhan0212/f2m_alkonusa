import { SystemRole } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { ForbiddenError } from '../errors';
import { ENTITY_FIELDS, SYSTEM_MANAGED_FIELDS } from '../rbac/constants';
import {
  assertActionAllowed,
  assertFieldPermissions,
  canPerformAction,
  canWriteField,
  pickAllowedFields,
} from '../rbac/permissions';

function expectForbidden(run: () => void): ForbiddenError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).status).toBe(403);
    return error as ForbiddenError;
  }

  throw new Error('Fungsi seharusnya melempar ForbiddenError.');
}

describe('RBAC field-level: matriks 5 role', () => {
  it('ADMIN boleh menulis seluruh field bisnis PO', () => {
    expect(() =>
      assertFieldPermissions(
        SystemRole.ADMIN,
        'PurchaseOrderItem',
        {
          poNumber: 'PO/001',
          isForecast: false,
          brand: 'Daikin',
          supplierName: 'PT Dingin Sejahtera',
          poValue: '1000000.00',
          mosTargetDate: '2026-07-01',
        },
        'CREATE',
      ),
    ).not.toThrow();
  });

  it('DIREKSI ditolak pada seluruh mutasi (read-only penuh)', () => {
    const error = expectForbidden(() =>
      assertFieldPermissions(SystemRole.DIREKSI, 'Project', { name: 'Proyek Baru' }, 'UPDATE'),
    );

    expect(error.message).toContain('DIREKSI');
  });

  it('DIREKSI ditolak walau payload kosong (aksi mutasi tetap dilarang)', () => {
    expect(() => assertFieldPermissions(SystemRole.DIREKSI, 'PeriodSnapshot', {}, 'CREATE')).toThrow(
      ForbiddenError,
    );
  });

  it.each([SystemRole.PIC_PROYEK, SystemRole.PM_PROYEK])(
    '%s hanya boleh mengubah mosTargetDate',
    (role) => {
      expect(() =>
        assertFieldPermissions(
          role,
          'PurchaseOrderItem',
          { mosTargetDate: '2026-08-01' },
          'UPDATE',
        ),
      ).not.toThrow();

      const error = expectForbidden(() =>
        assertFieldPermissions(
          role,
          'PurchaseOrderItem',
          { mosTargetDate: '2026-08-01', poValue: '999.00' },
          'UPDATE',
        ),
      );

      expect(error.details).toMatchObject({ fields: [{ field: 'poValue' }] });
    },
  );

  it.each([SystemRole.PIC_PROYEK, SystemRole.PM_PROYEK])(
    '%s tidak boleh membuat/menghapus PO',
    (role) => {
      expect(() => assertActionAllowed(role, 'PurchaseOrderItem', 'CREATE')).toThrow(
        ForbiddenError,
      );
      expect(() => assertActionAllowed(role, 'PurchaseOrderItem', 'DELETE')).toThrow(
        ForbiddenError,
      );
    },
  );

  it('PIC_PROYEK dan PM_PROYEK memiliki hak akses identik untuk sementara', () => {
    for (const entity of Object.keys(ENTITY_FIELDS) as Array<keyof typeof ENTITY_FIELDS>) {
      for (const field of ENTITY_FIELDS[entity]) {
        expect(canWriteField(SystemRole.PIC_PROYEK, entity, field)).toBe(
          canWriteField(SystemRole.PM_PROYEK, entity, field),
        );
      }
    }

    for (const action of ['CREATE', 'UPDATE', 'DELETE'] as const) {
      expect(canPerformAction(SystemRole.PIC_PROYEK, 'PurchaseOrderItem', action)).toBe(
        canPerformAction(SystemRole.PM_PROYEK, 'PurchaseOrderItem', action),
      );
    }
  });

  it('PURCHASING boleh mengelola field pengadaan dan nilai PB', () => {
    expect(() =>
      assertFieldPermissions(
        SystemRole.PURCHASING,
        'PurchaseOrderItem',
        {
          brand: 'Krakatau Steel',
          supplierName: 'PT Baja Nusantara',
          poNumber: 'PO/002',
          isForecast: false,
          poValue: '750000000.00',
        },
        'UPDATE',
      ),
    ).not.toThrow();

    expect(() =>
      assertFieldPermissions(
        SystemRole.PURCHASING,
        'MaterialBudgetItem',
        { pbBudgetValue: '1200000000.00' },
        'UPDATE',
      ),
    ).not.toThrow();
  });

  it('PURCHASING ditolak mengubah mosTargetDate dan progres keuangan', () => {
    expect(() =>
      assertFieldPermissions(
        SystemRole.PURCHASING,
        'PurchaseOrderItem',
        { mosTargetDate: '2026-08-01' },
        'UPDATE',
      ),
    ).toThrow(ForbiddenError);

    expect(() =>
      assertFieldPermissions(
        SystemRole.PURCHASING,
        'MonthlyProgressPlan',
        { cumulativeProgress: '50.0000' },
        'UPDATE',
      ),
    ).toThrow(ForbiddenError);
  });

  it('KEUANGAN hanya boleh progres, isPaid, dan snapshot', () => {
    expect(() =>
      assertFieldPermissions(
        SystemRole.KEUANGAN,
        'MonthlyProgressPlan',
        { periodYear: 2026, periodMonth: 7, cumulativeProgress: '42.5000' },
        'UPDATE',
      ),
    ).not.toThrow();

    expect(() =>
      assertFieldPermissions(SystemRole.KEUANGAN, 'CashOutSchedule', { isPaid: true }, 'UPDATE'),
    ).not.toThrow();

    expect(() =>
      assertFieldPermissions(
        SystemRole.KEUANGAN,
        'PeriodSnapshot',
        { snapshotName: 'NOV-DES 26', periodYear: 2026, periodMonth: 12 },
        'CREATE',
      ),
    ).not.toThrow();

    expect(() =>
      assertFieldPermissions(SystemRole.KEUANGAN, 'CashOutSchedule', { amount: '1.00' }, 'UPDATE'),
    ).toThrow(ForbiddenError);
  });

  it('field sistem tetap ditolak walau role ADMIN', () => {
    const error = expectForbidden(() =>
      assertFieldPermissions(
        SystemRole.ADMIN,
        'PurchaseOrderItem',
        { paidAt: '2026-07-01', poValue: '100.00' },
        'UPDATE',
      ),
    );

    expect(error.details).toMatchObject({ fields: [{ field: 'paidAt', reason: 'FIELD_SISTEM' }] });
  });

  it('tidak ada field entity yang juga terdaftar sebagai field sistem global', () => {
    const overlaps = Object.entries(ENTITY_FIELDS).flatMap(([entity, fields]) =>
      fields
        .filter((field) => SYSTEM_MANAGED_FIELDS.includes(field))
        .map((field) => `${entity}.${field}`),
    );

    expect(overlaps).toEqual([]);
  });

  it('ADMIN dan KEUANGAN boleh mengisi dueDate pada tagihan kontrak', () => {
    const payload = {
      periodYear: 2026,
      periodMonth: 12,
      invoiceNumber: 'INV/001',
      submittedDate: '2026-12-01',
      dueDate: '2026-12-31',
      amountNetto: '1000000.00',
      billedProgressPct: '10.0000',
      status: 'DIAJUKAN',
    };

    expect(() =>
      assertFieldPermissions(SystemRole.ADMIN, 'ContractBilling', payload, 'CREATE'),
    ).not.toThrow();
    expect(() =>
      assertFieldPermissions(SystemRole.KEUANGAN, 'ContractBilling', payload, 'CREATE'),
    ).not.toThrow();
  });

  it('ADMIN dan PURCHASING boleh mengisi nominal termin pembayaran PO', () => {
    const payload = { label: 'DP', sortOrder: 0, amount: '2000000.00' };

    expect(() =>
      assertFieldPermissions(SystemRole.ADMIN, 'PoPaymentTerm', payload, 'CREATE'),
    ).not.toThrow();
    expect(() =>
      assertFieldPermissions(SystemRole.PURCHASING, 'PoPaymentTerm', payload, 'CREATE'),
    ).not.toThrow();
  });

  it('CashOutSchedule tetap menolak amount dan dueDate meski bukan lagi field sistem global', () => {
    expect(() =>
      assertFieldPermissions(SystemRole.ADMIN, 'CashOutSchedule', { amount: '1.00' }, 'UPDATE'),
    ).toThrow(ForbiddenError);
    expect(() =>
      assertFieldPermissions(
        SystemRole.ADMIN,
        'CashOutSchedule',
        { dueDate: '2026-01-01' },
        'UPDATE',
      ),
    ).toThrow(ForbiddenError);
  });

  it('field tak dikenal ditolak', () => {
    const error = expectForbidden(() =>
      assertFieldPermissions(SystemRole.ADMIN, 'Project', { fooBar: 1 }, 'UPDATE'),
    );

    expect(error.details).toMatchObject({
      fields: [{ field: 'fooBar', reason: 'FIELD_TIDAK_DIKENAL' }],
    });
  });

  it('melaporkan seluruh field pelanggar sekaligus', () => {
    const error = expectForbidden(() =>
      assertFieldPermissions(
        SystemRole.PIC_PROYEK,
        'PurchaseOrderItem',
        { poValue: '1.00', brand: 'X', mosTargetDate: '2026-08-01' },
        'UPDATE',
      ),
    );

    const details = error.details as { fields: Array<{ field: string }> };
    const fields = details.fields.map((violation) => violation.field).sort();

    expect(fields).toEqual(['brand', 'poValue']);
  });

  it('helper canWriteField/pickAllowedFields konsisten dengan matriks', () => {
    expect(canWriteField(SystemRole.PIC_PROYEK, 'PurchaseOrderItem', 'mosTargetDate')).toBe(true);
    expect(canWriteField(SystemRole.PIC_PROYEK, 'PurchaseOrderItem', 'poValue')).toBe(false);
    expect(canWriteField(SystemRole.PM_PROYEK, 'PurchaseOrderItem', 'mosTargetDate')).toBe(true);
    expect(canPerformAction(SystemRole.KEUANGAN, 'PeriodSnapshot', 'CREATE')).toBe(true);
    expect(canPerformAction(SystemRole.KEUANGAN, 'PeriodSnapshot', 'DELETE')).toBe(false);
    expect(canPerformAction(SystemRole.KEUANGAN, 'PeriodSnapshot', 'UPDATE')).toBe(false);
    expect(canPerformAction(SystemRole.DIREKSI, 'Project', 'UPDATE')).toBe(false);

    expect(
      pickAllowedFields(SystemRole.PIC_PROYEK, 'PurchaseOrderItem', {
        mosTargetDate: '2026-08-01',
        poValue: '1.00',
      }),
    ).toEqual({ mosTargetDate: '2026-08-01' });
  });
});
