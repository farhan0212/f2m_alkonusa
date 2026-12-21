'use client';

import Decimal from 'decimal.js';
import { Plus, Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { formatCurrency } from '@/lib/format';
import { sanitizeDecimalInput } from '@/lib/decimal-input';

export type PaymentTermDraftBasis = 'PERCENT' | 'AMOUNT';
export type PaymentTermDraftMethod = 'TRANSFER' | 'GIRO' | 'CASH';

export interface PaymentTermDraft {
  key: string;
  label: string;
  basis: PaymentTermDraftBasis;
  value: string;
  plannedDate: string;
  paymentMethod: PaymentTermDraftMethod;
  notes: string;
}

function newKey(): string {
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptyPaymentTermDraft(
  overrides: Partial<PaymentTermDraft> = {},
): PaymentTermDraft {
  return {
    key: newKey(),
    label: '',
    basis: 'PERCENT',
    value: '',
    plannedDate: '',
    paymentMethod: 'TRANSFER',
    notes: '',
    ...overrides,
  };
}

/**
 * Editor draft rencana bayar yang dipakai saat MEMBUAT PO baru. Tidak memanggil
 * API sendiri: nilai dikirim bersama PO pada satu submit.
 */
export function PoPaymentTermsDraftEditor({
  terms,
  poValue,
  onChange,
  disabled = false,
}: {
  terms: readonly PaymentTermDraft[];
  poValue: string;
  onChange: (terms: PaymentTermDraft[]) => void;
  disabled?: boolean;
}) {
  const poValueDecimal = (() => {
    try {
      const clean = sanitizeDecimalInput(poValue);
      return clean ? new Decimal(clean) : new Decimal(0);
    } catch {
      return new Decimal(0);
    }
  })();

  const termAmount = (term: PaymentTermDraft): Decimal => {
    try {
      const clean = sanitizeDecimalInput(term.value);
      if (!clean) return new Decimal(0);
      const value = new Decimal(clean);

      return term.basis === 'PERCENT'
        ? poValueDecimal.mul(value).div(100)
        : value;
    } catch {
      return new Decimal(0);
    }
  };

  const totalAmount = terms.reduce(
    (total, term) => total.plus(termAmount(term)),
    new Decimal(0),
  );
  const difference = poValueDecimal.minus(totalAmount);
  const isBalanced = terms.length > 0 && difference.abs().lt(new Decimal('0.01'));

  const update = (key: string, patch: Partial<PaymentTermDraft>) => {
    onChange(terms.map((term) => (term.key === key ? { ...term, ...patch } : term)));
  };

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900">
            Rencana Bayar <span className="text-rose-700">*</span>
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            Minimal satu termin. Tanggal rencana bayar diisi manual sesuai
            kesepakatan supplier; target MOS tidak dipakai untuk menghitung
            tanggal ini.
          </p>
        </div>
        <Badge tone={isBalanced ? 'success' : terms.length > 0 ? 'warning' : 'danger'}>
          {terms.length === 0
            ? 'Belum ada termin'
            : isBalanced
              ? 'CQ = 0'
              : `Selisih ${formatCurrency(difference.toFixed(2))}`}
        </Badge>
      </div>

      {terms.length === 0 ? (
        <div className="rounded-lg border border-dashed border-rose-300 bg-white p-3 text-center">
          <p className="text-xs text-rose-700">
            PO wajib memiliki minimal satu termin rencana bayar.
          </p>
        </div>
      ) : null}

      <div className="space-y-2">
        {terms.map((term, index) => (
          <div
            key={term.key}
            className="space-y-2 rounded-lg border border-slate-200 bg-white p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Termin {index + 1}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-rose-700 hover:bg-rose-50"
                onClick={() => onChange(terms.filter((row) => row.key !== term.key))}
                disabled={disabled}
                leadingIcon={<Trash2 aria-hidden className="size-4" />}
              >
                Hapus
              </Button>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <Field label="Label Termin" required className="lg:col-span-2">
                <Input
                  value={term.label}
                  onChange={(event) => update(term.key, { label: event.target.value })}
                  placeholder="DP / Pelunasan Produksi / On Site"
                  disabled={disabled}
                />
              </Field>
              <Field label="Dasar">
                <Select
                  value={term.basis}
                  onChange={(event) =>
                    update(term.key, {
                      basis: event.target.value as PaymentTermDraftBasis,
                      value: '',
                    })
                  }
                  disabled={disabled}
                >
                  <option value="PERCENT">Persentase (%)</option>
                  <option value="AMOUNT">Nominal (Rp)</option>
                </Select>
              </Field>
              <Field
                label={term.basis === 'PERCENT' ? 'Persentase (%)' : 'Nominal (Rp)'}
                required
              >
                <Input
                  value={term.value}
                  onChange={(event) => update(term.key, { value: event.target.value })}
                  inputMode="decimal"
                  placeholder={term.basis === 'PERCENT' ? '30' : '3000000'}
                  disabled={disabled}
                />
              </Field>
              <Field label="Metode">
                <Select
                  value={term.paymentMethod}
                  onChange={(event) =>
                    update(term.key, {
                      paymentMethod: event.target.value as PaymentTermDraftMethod,
                    })
                  }
                  disabled={disabled}
                >
                  <option value="TRANSFER">Transfer</option>
                  <option value="GIRO">Giro</option>
                  <option value="CASH">Tunai</option>
                </Select>
              </Field>
              <Field label="Rencana Bayar" required className="lg:col-span-2">
                <Input
                  type="date"
                  value={term.plannedDate}
                  onChange={(event) =>
                    update(term.key, { plannedDate: event.target.value })
                  }
                  disabled={disabled}
                />
              </Field>
              <Field label="Catatan" className="sm:col-span-2 lg:col-span-3">
                <Input
                  value={term.notes}
                  onChange={(event) => update(term.key, { notes: event.target.value })}
                  placeholder="Opsional"
                  disabled={disabled}
                />
              </Field>
            </div>

            <p className="text-xs text-slate-500">
              Nominal termin: <strong>{formatCurrency(termAmount(term).toFixed(2))}</strong>
            </p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([...terms, emptyPaymentTermDraft()])}
          disabled={disabled}
          leadingIcon={<Plus aria-hidden className="size-4" />}
        >
          Tambah Termin
        </Button>
        <p className="text-xs text-slate-600">
          Total termin <strong>{formatCurrency(totalAmount.toFixed(2))}</strong> dari
          nilai PO <strong>{formatCurrency(poValueDecimal.toFixed(2))}</strong>
          {terms.length > 0 && !isBalanced
            ? ' • selisih akan diserap ke termin terakhir saat disimpan'
            : ''}
        </p>
      </div>
    </div>
  );
}
