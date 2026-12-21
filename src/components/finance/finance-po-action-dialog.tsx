'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { apiRequest, errorMessage } from '@/lib/api';
import { formatCurrency } from '@/lib/format';
import { PO_PAYMENT_METHOD_LABELS } from '@/lib/roles';

export type TermAction = 'bayar' | 'serahkan-giro' | 'cairkan-giro' | 'batalkan';

/** Data minimum untuk menampilkan dialog aksi termin dari halaman/komponen mana pun. */
export interface TermActionTarget {
  termId: string;
  label: string;
  status: string;
  amount: string;
  paymentMethod: string | null;
  poNumber?: string | null;
  projectCode?: string | null;
  projectName?: string | null;
  giroNumber?: string | null;
  giroDueDate?: string | null;
  effectiveDate?: string | null;
}

/** Kandidat dari DTO (Finance maupun Cash Flow) yang mungkin belum punya `termId`. */
export type TermActionCandidate = Omit<TermActionTarget, 'termId'> & {
  termId?: string | null;
  source?: string;
};

export const TERM_ACTION_LABELS: Record<TermAction, string> = {
  bayar: 'Bayar Termin',
  'serahkan-giro': 'Serahkan Giro',
  'cairkan-giro': 'Cairkan Giro',
  batalkan: 'Batalkan Status Pembayaran',
};

const ACTION_SUCCESS: Record<TermAction, string> = {
  bayar: 'Termin berhasil ditandai Lunas.',
  'serahkan-giro': 'Giro berhasil diserahkan dan berstatus Giro Beredar.',
  'cairkan-giro': 'Giro berhasil dicairkan dan termin berstatus Lunas.',
  batalkan: 'Status pembayaran termin berhasil dikembalikan ke Belum Bayar.',
};

/** Normalisasi kandidat DTO menjadi target dialog; null untuk jadwal MOS/legacy. */
export function toTermActionTarget(
  term: TermActionCandidate | null,
): TermActionTarget | null {
  if (!term || !term.termId) {
    return null;
  }

  if (term.source !== undefined && term.source !== 'TERM') {
    return null;
  }

  return {
    termId: term.termId,
    label: term.label,
    status: term.status,
    amount: term.amount,
    paymentMethod: term.paymentMethod,
    poNumber: term.poNumber,
    projectCode: term.projectCode,
    projectName: term.projectName,
    giroNumber: term.giroNumber,
    giroDueDate: term.giroDueDate,
    effectiveDate: term.effectiveDate,
  };
}

export function availableTermActions(term: TermActionCandidate): TermAction[] {
  if (!toTermActionTarget(term)) {
    return [];
  }

  if (term.status === 'BELUM_BAYAR') {
    return term.paymentMethod === 'GIRO' ? ['serahkan-giro'] : ['bayar'];
  }

  if (term.status === 'GIRO_BEREDAR') {
    return ['cairkan-giro', 'batalkan'];
  }

  if (term.status === 'LUNAS') {
    return ['batalkan'];
  }

  return [];
}

/**
 * Dialog aksi pembayaran termin PO (khusus ADMIN/KEUANGAN).
 *
 * Dipakai halaman Semua PO dan tab Cash Flow proyek. Semua nominal & tanggal
 * dibaca dari server; dialog hanya mengirim aksi transisi status ke
 * `PATCH /api/finance/po/terms/[termId]`.
 */
export function FinancePoActionDialog({
  open,
  onClose,
  term,
  initialAction,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  term: TermActionCandidate | null;
  initialAction?: TermAction;
  onSuccess?: () => void;
}) {
  const { toast } = useToast();
  const [action, setAction] = useState<TermAction>('bayar');
  const [paidDate, setPaidDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'TRANSFER' | 'CASH'>('TRANSFER');
  const [giroNumber, setGiroNumber] = useState('');
  const [giroDueDate, setGiroDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const target = toTermActionTarget(term);
  const actions = target ? availableTermActions(target) : [];

  // Sinkronkan ulang state setiap kali dialog dibuka atau baris termin berubah.
  useEffect(() => {
    if (!open) {
      return;
    }

    const nextTarget = toTermActionTarget(term);
    const nextActions = nextTarget ? availableTermActions(nextTarget) : [];
    const preferred =
      initialAction && nextActions.includes(initialAction)
        ? initialAction
        : nextActions[0];

    setAction(preferred ?? 'bayar');
    setPaidDate('');
    setPaymentMethod(
      nextTarget?.paymentMethod === 'CASH'
        ? 'CASH'
        : nextTarget?.paymentMethod === 'GIRO'
          ? 'TRANSFER'
          : 'TRANSFER',
    );
    setGiroNumber(nextTarget?.giroNumber ?? '');
    setGiroDueDate(nextTarget?.giroDueDate ?? '');
    setNotes('');
    setError(null);
    setLoading(false);
  }, [open, term, initialAction]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (loading || !target) {
      return;
    }

    setError(null);
    const trimmedNotes = notes.trim();

    if (action === 'serahkan-giro') {
      if (!giroNumber.trim()) {
        const message = 'Nomor giro wajib diisi untuk menyerahkan giro.';
        setError(message);
        toast('danger', message);
        return;
      }

      if (!giroDueDate) {
        const message = 'Tanggal jatuh tempo giro wajib diisi.';
        setError(message);
        toast('danger', message);
        return;
      }
    }

    let payload: Record<string, unknown>;

    if (action === 'bayar') {
      payload = {
        action,
        paymentMethod,
        ...(paidDate ? { paidDate } : {}),
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      };
    } else if (action === 'serahkan-giro') {
      payload = {
        action,
        giroNumber: giroNumber.trim(),
        giroDueDate,
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      };
    } else if (action === 'cairkan-giro') {
      payload = {
        action,
        ...(paidDate ? { paidDate } : {}),
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
      };
    } else {
      payload = { action };
    }

    setLoading(true);

    try {
      await apiRequest(`/api/finance/po/terms/${target.termId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      toast('success', ACTION_SUCCESS[action]);
      onSuccess?.();
      onClose();
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast('danger', message);
    } finally {
      setLoading(false);
    }
  };

  const projectPath = target
    ? [target.projectCode, target.projectName].filter(Boolean).join(' — ')
    : '';

  return (
    <Modal
      open={open && target !== null}
      onClose={() => {
        if (!loading) {
          onClose();
        }
      }}
      size="md"
      title={target ? `Aksi Termin — ${target.label}` : 'Aksi Termin'}
      description={
        target
          ? [target.poNumber ?? 'PO tanpa nomor', projectPath].filter(Boolean).join(' • ')
          : undefined
      }
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={loading}
          >
            Batal
          </Button>
          <Button
            type="submit"
            form="finance-po-action-form"
            loading={loading}
            variant={action === 'batalkan' ? 'danger' : 'primary'}
          >
            {TERM_ACTION_LABELS[action]}
          </Button>
        </>
      }
    >
      {target ? (
        <form id="finance-po-action-form" onSubmit={submit} className="space-y-4">
          {error ? (
            <Alert tone="danger" title="Gagal memproses aksi termin">
              {error}
            </Alert>
          ) : null}

          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 sm:grid-cols-4">
            <div>
              <p className="text-slate-500">Nominal</p>
              <p className="font-semibold text-slate-900">{formatCurrency(target.amount)}</p>
            </div>
            <div>
              <p className="text-slate-500">Status saat ini</p>
              <p className="font-semibold text-slate-900">{target.status}</p>
            </div>
            <div>
              <p className="text-slate-500">Metode</p>
              <p className="font-semibold text-slate-900">
                {target.paymentMethod
                  ? (PO_PAYMENT_METHOD_LABELS[target.paymentMethod] ?? target.paymentMethod)
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Tanggal Efektif</p>
              <p className="font-semibold text-slate-900">{target.effectiveDate ?? '—'}</p>
            </div>
          </div>

          {actions.length > 1 ? (
            <Field label="Jenis Aksi">
              <Select
                value={action}
                onChange={(event) => setAction(event.target.value as TermAction)}
                disabled={loading}
              >
                {actions.map((option) => (
                  <option key={option} value={option}>
                    {TERM_ACTION_LABELS[option]}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}

          {action === 'bayar' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Metode Pembayaran">
                <Select
                  value={paymentMethod}
                  onChange={(event) =>
                    setPaymentMethod(event.target.value as 'TRANSFER' | 'CASH')
                  }
                  disabled={loading}
                >
                  <option value="TRANSFER">Transfer</option>
                  <option value="CASH">Tunai</option>
                </Select>
              </Field>
              <Field
                label="Tanggal Bayar"
                hint="Kosongkan untuk memakai tanggal hari ini (WIB)."
              >
                <Input
                  type="date"
                  value={paidDate}
                  onChange={(event) => setPaidDate(event.target.value)}
                  disabled={loading}
                />
              </Field>
            </div>
          ) : null}

          {action === 'serahkan-giro' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nomor Giro" required>
                <Input
                  value={giroNumber}
                  onChange={(event) => setGiroNumber(event.target.value)}
                  placeholder="BG-001"
                  disabled={loading}
                />
              </Field>
              <Field label="Tanggal Jatuh Tempo / Cair Giro" required>
                <Input
                  type="date"
                  value={giroDueDate}
                  onChange={(event) => setGiroDueDate(event.target.value)}
                  disabled={loading}
                />
              </Field>
            </div>
          ) : null}

          {action === 'cairkan-giro' ? (
            <Field
              label="Tanggal Cair Giro"
              hint={`Kosongkan untuk memakai tanggal jatuh tempo giro (${target.giroDueDate ?? '—'}).`}
            >
              <Input
                type="date"
                value={paidDate}
                onChange={(event) => setPaidDate(event.target.value)}
                disabled={loading}
              />
            </Field>
          ) : null}

          {action === 'batalkan' ? (
            <Alert tone="warning" title="Konfirmasi pembatalan">
              Status termin akan dikembalikan ke <strong>Belum Bayar</strong>. Nomor
              giro dan tanggal pembayaran akan dihapus. Tindakan ini ditolak bila
              termin sudah berada pada periode yang ditutup (Snapshot).
            </Alert>
          ) : null}

          {action !== 'batalkan' ? (
            <Field label="Catatan" hint="Opsional, maksimal 300 karakter.">
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                disabled={loading}
                maxLength={300}
              />
            </Field>
          ) : null}
        </form>
      ) : null}
    </Modal>
  );
}
