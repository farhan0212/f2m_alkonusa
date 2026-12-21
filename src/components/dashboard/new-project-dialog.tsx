'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { apiRequest, errorMessage, fieldErrorMessage } from '@/lib/api';
import { monthName } from '@/lib/format';
import { PROJECT_STATUS_LABELS } from '@/lib/roles';

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

function yearOptions(): number[] {
  const current = new Date().getFullYear();

  return Array.from({ length: 12 }, (_, index) => current - 2 + index);
}

interface FormState {
  code: string;
  name: string;
  location: string;
  ownerName: string;
  status: string;
  startDate: string;
  startYear: string;
  startMonth: string;
  endYear: string;
  endMonth: string;
  contractName: string;
  contractValue: string;
  dpPercentage: string;
  retentionPercentage: string;
  dpPaymentYear: string;
  dpPaymentMonth: string;
  signedDate: string;
}

function initialState(): FormState {
  const now = new Date();
  const year = now.getFullYear();

  return {
    code: '',
    name: '',
    location: '',
    ownerName: '',
    status: 'PERENCANAAN',
    startDate: `${year}-01-05`,
    startYear: String(year),
    startMonth: '1',
    endYear: String(year + 1),
    endMonth: '12',
    contractName: 'Kontrak Utama',
    contractValue: '',
    dpPercentage: '20',
    retentionPercentage: '5',
    dpPaymentYear: '',
    dpPaymentMonth: '',
    signedDate: '',
  };
}

export function NewProjectDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [form, setForm] = useState<FormState>(initialState);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const update = (key: keyof FormState, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (loading) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await apiRequest<{ project: { id: string } }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          code: form.code.trim(),
          name: form.name.trim(),
          location: form.location.trim() === '' ? null : form.location.trim(),
          ownerName: form.ownerName.trim() === '' ? null : form.ownerName.trim(),
          status: form.status,
          startDate: form.startDate === '' ? null : form.startDate,
          cashFlowStartYear: Number(form.startYear),
          cashFlowStartMonth: Number(form.startMonth),
          cashFlowEndYear: Number(form.endYear),
          cashFlowEndMonth: Number(form.endMonth),
          contracts: [
            {
              type: 'UTAMA',
              name: form.contractName.trim(),
              contractValue: form.contractValue.trim(),
              dpPercentage: form.dpPercentage.trim(),
              retentionPercentage: form.retentionPercentage.trim(),
              dpPaymentYear: form.dpPaymentYear === '' ? null : Number(form.dpPaymentYear),
              dpPaymentMonth: form.dpPaymentMonth === '' ? null : Number(form.dpPaymentMonth),
              signedDate: form.signedDate === '' ? null : form.signedDate,
              sortOrder: 0,
            },
          ],
        }),
      });

      setForm(initialState());
      onClose();
      toast('success', `Proyek "${form.name.trim()}" berhasil dibuat dan siap dibuka.`);
      router.push(`/projects/${result.project.id}`);
      router.refresh();
    } catch (caught) {
      setError(caught);
      toast('danger', errorMessage(caught));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Tambah Proyek Baru"
      description="Satu master proyek memiliki lima divisi standar (A–E) dan satu kontrak utama."
    >
      <form onSubmit={submit} className="space-y-5">
        {error ? (
          <Alert tone="danger" title="Gagal menyimpan proyek">
            {errorMessage(error)}
          </Alert>
        ) : null}

        <section className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Identitas Proyek
          </h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kode Proyek" required error={fieldErrorMessage(error, 'code')}>
              <Input
                value={form.code}
                onChange={(event) => update('code', event.target.value)}
                placeholder="F2M-FMR-002"
                required
              />
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={(event) => update('status', event.target.value)}>
                {Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Nama Proyek" required error={fieldErrorMessage(error, 'name')}>
              <Input
                value={form.name}
                onChange={(event) => update('name', event.target.value)}
                placeholder="Fairfield Merauke - Tahap 2"
                required
              />
            </Field>
            <Field label="Lokasi">
              <Input
                value={form.location}
                onChange={(event) => update('location', event.target.value)}
                placeholder="Merauke, Papua Selatan"
              />
            </Field>
            <Field label="Nama Owner">
              <Input
                value={form.ownerName}
                onChange={(event) => update('ownerName', event.target.value)}
                placeholder="PT. Alkonusa Teknik Inti"
              />
            </Field>
            <Field label="Tanggal Mulai">
              <Input
                type="date"
                value={form.startDate}
                onChange={(event) => update('startDate', event.target.value)}
              />
            </Field>
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Rentang Cash Flow &amp; Lead-Time
          </h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Periode Awal">
              <div className="flex gap-2">
                <Select value={form.startMonth} onChange={(event) => update('startMonth', event.target.value)}>
                  {MONTHS.map((month) => (
                    <option key={month} value={month}>
                      {monthName(month)}
                    </option>
                  ))}
                </Select>
                <Select value={form.startYear} onChange={(event) => update('startYear', event.target.value)}>
                  {yearOptions().map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </Select>
              </div>
            </Field>
            <Field label="Periode Akhir">
              <div className="flex gap-2">
                <Select value={form.endMonth} onChange={(event) => update('endMonth', event.target.value)}>
                  {MONTHS.map((month) => (
                    <option key={month} value={month}>
                      {monthName(month)}
                    </option>
                  ))}
                </Select>
                <Select value={form.endYear} onChange={(event) => update('endYear', event.target.value)}>
                  {yearOptions().map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </Select>
              </div>
            </Field>
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Kontrak Utama
          </h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nama Kontrak" required>
              <Input
                value={form.contractName}
                onChange={(event) => update('contractName', event.target.value)}
                required
              />
            </Field>
            <Field
              label="Nilai Kontrak (Rp)"
              required
              hint="Angka tanpa pemisah ribuan, maksimal 2 desimal."
              error={fieldErrorMessage(error, 'contracts.0.contractValue')}
            >
              <Input
                value={form.contractValue}
                onChange={(event) => update('contractValue', event.target.value)}
                placeholder="68376899600"
                inputMode="decimal"
                required
              />
            </Field>
            <Field label="DP (%)">
              <Input
                value={form.dpPercentage}
                onChange={(event) => update('dpPercentage', event.target.value)}
                inputMode="decimal"
              />
            </Field>
            <Field label="Retensi (%)">
              <Input
                value={form.retentionPercentage}
                onChange={(event) => update('retentionPercentage', event.target.value)}
                inputMode="decimal"
              />
            </Field>
            <Field label="Tanggal Kontrak">
              <Input
                type="date"
                value={form.signedDate}
                onChange={(event) => update('signedDate', event.target.value)}
              />
            </Field>
            <Field label="Pembayaran DP" hint="Opsional — bulan penerimaan DP awal.">
              <div className="flex gap-2">
                <Select
                  value={form.dpPaymentMonth}
                  onChange={(event) => update('dpPaymentMonth', event.target.value)}
                >
                  <option value="">—</option>
                  {MONTHS.map((month) => (
                    <option key={month} value={month}>
                      {monthName(month)}
                    </option>
                  ))}
                </Select>
                <Select
                  value={form.dpPaymentYear}
                  onChange={(event) => update('dpPaymentYear', event.target.value)}
                >
                  <option value="">—</option>
                  {yearOptions().map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </Select>
              </div>
            </Field>
          </div>
        </section>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={loading}>
            Batal
          </Button>
          <Button type="submit" loading={loading}>
            Simpan &amp; Buka Workspace
          </Button>
        </div>
      </form>
    </Modal>
  );
}
