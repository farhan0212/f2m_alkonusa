"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiRequest, errorMessage, fieldErrorMessage } from "@/lib/api";
import type { ProcurementBudgetItemDTO } from "@/lib/dto";
import { PoPaymentTermsEditor } from "./po-payment-terms-editor";
import {
  PoPaymentTermsDraftEditor,
  emptyPaymentTermDraft,
  type PaymentTermDraft,
} from "./po-payment-terms-draft";
import { sanitizeDecimalInput } from "@/lib/decimal-input";

type PurchaseOrderRow = ProcurementBudgetItemDTO["purchaseOrders"][number];

export function PurchaseOrderDialog({
  open,
  onClose,
  projectId,
  budgetItem,
  purchaseOrder,
  canEditDetails,
  canEditMos,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  budgetItem: ProcurementBudgetItemDTO;
  purchaseOrder?: PurchaseOrderRow;
  canEditDetails: boolean;
  canEditMos: boolean;
  onSaved?: (message: string) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [poNumber, setPoNumber] = useState(purchaseOrder?.poNumber ?? "");
  const [isForecast, setIsForecast] = useState(
    purchaseOrder?.isForecast ?? true,
  );
  const [brand, setBrand] = useState(purchaseOrder?.brand ?? "");
  const [supplierName, setSupplierName] = useState(
    purchaseOrder?.supplierName ?? "",
  );
  const [poValue, setPoValue] = useState(
    purchaseOrder ? String(Number(purchaseOrder.poValue)) : "",
  );
  const [mosTargetDate, setMosTargetDate] = useState(
    purchaseOrder?.mosTargetDate ?? "",
  );
  const [draftTerms, setDraftTerms] = useState<PaymentTermDraft[]>(() => [
    emptyPaymentTermDraft(),
  ]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Sinkronkan ulang state setiap kali modal dibuka atau item PO berubah
  useEffect(() => {
    if (!open) return;
    setPoNumber(purchaseOrder?.poNumber ?? "");
    setIsForecast(purchaseOrder?.isForecast ?? true);
    setBrand(purchaseOrder?.brand ?? "");
    setSupplierName(purchaseOrder?.supplierName ?? "");
    setPoValue(purchaseOrder ? String(Number(purchaseOrder.poValue)) : "");
    setMosTargetDate(purchaseOrder?.mosTargetDate ?? "");
    setDraftTerms(purchaseOrder ? [] : [emptyPaymentTermDraft()]);
    setError(null);
    setLoading(false);
  }, [open, purchaseOrder]);

  const detailsOnly = !canEditDetails && canEditMos;

  const fail = (caught: unknown) => {
    setError(caught);
    toast('danger', errorMessage(caught));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    setError(null);

    const cleanPoValue = sanitizeDecimalInput(poValue);

    if (canEditDetails) {
      if (!isForecast && poNumber.trim() === "") {
        fail(
          new Error("Nomor PO wajib diisi jika status dipilih PO RESMI."),
        );
        return;
      }
      if (
        !cleanPoValue ||
        Number.isNaN(Number(cleanPoValue)) ||
        Number(cleanPoValue) <= 0
      ) {
        fail(new Error("Nilai PO harus berupa angka lebih besar dari 0."));
        return;
      }

      if (!purchaseOrder) {
        if (draftTerms.length === 0) {
          fail(new Error("PO wajib memiliki minimal satu termin rencana bayar."));
          return;
        }

        for (let index = 0; index < draftTerms.length; index += 1) {
          const term = draftTerms[index];
          const value = sanitizeDecimalInput(term.value);

          if (!term.label.trim()) {
            fail(new Error(`Label termin baris ${index + 1} wajib diisi.`));
            return;
          }

          if (!value || Number.isNaN(Number(value)) || Number(value) <= 0) {
            fail(
              new Error(
                `Nilai termin "${term.label.trim()}" harus berupa angka lebih besar dari 0.`,
              ),
            );
            return;
          }

          if (!term.plannedDate) {
            fail(
              new Error(
                `Tanggal rencana bayar termin "${term.label.trim()}" wajib diisi.`,
              ),
            );
            return;
          }
        }
      }
    }

    setLoading(true);

    const payload: Record<string, unknown> = { budgetItemId: budgetItem.id };

    if (canEditDetails) {
      payload.poNumber = poNumber.trim() === "" ? null : poNumber.trim();
      payload.isForecast = isForecast;
      payload.brand = brand.trim() === "" ? null : brand.trim();
      payload.supplierName =
        supplierName.trim() === "" ? null : supplierName.trim();
      payload.poValue = cleanPoValue;

      if (!purchaseOrder) {
        payload.paymentTerms = draftTerms.map((term, index) => ({
          label: term.label.trim(),
          sortOrder: index,
          ...(term.basis === "PERCENT"
            ? { percentage: sanitizeDecimalInput(term.value) }
            : { amount: sanitizeDecimalInput(term.value) }),
          plannedDate: term.plannedDate,
          paymentMethod: term.paymentMethod,
          notes: term.notes.trim() === "" ? null : term.notes.trim(),
        }));
      }
    }

    if (canEditMos) {
      payload.mosTargetDate =
        mosTargetDate.trim() === "" ? null : mosTargetDate.trim();
    }

    try {
      if (purchaseOrder) {
        await apiRequest(
          `/api/projects/${projectId}/procurement/${purchaseOrder.id}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          },
        );
      } else {
        await apiRequest(`/api/projects/${projectId}/procurement`, {
          method: "POST",
          body: JSON.stringify({ entity: "purchaseOrder", payload }),
        });
      }

      onSaved?.(
        detailsOnly
          ? "Target MOS berhasil diperbarui."
          : purchaseOrder
            ? "Item PO berhasil diperbarui."
            : "Item PO dan rencana bayar berhasil ditambahkan.",
      );
      onClose();
      router.refresh();
    } catch (caught) {
      fail(caught);
    } finally {
      setLoading(false);
    }
  };

  const title = purchaseOrder
    ? detailsOnly
      ? "Perbarui Target MOS"
      : "Ubah Item PO"
    : "Tambah Item PO";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={title}
      description={
        detailsOnly
          ? "Role PIC/PM Proyek hanya diizinkan mengubah tanggal target MOS."
          : "Target MOS hanya penanda. Rencana bayar diisi manual per supplier dan menjadi sumber jadwal Cash Out."
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {error ? (
          <Alert tone="danger" title="Gagal menyimpan PO">
            {errorMessage(error)}
          </Alert>
        ) : null}

        <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <p className="font-semibold text-slate-700">
            {budgetItem.divisionCode} • {budgetItem.itemCode} —{" "}
            {budgetItem.description}
          </p>
          <p className="mt-0.5">
            Pagu PB {budgetItem.pbBudgetValue} • terpakai PO{" "}
            {budgetItem.aggregate.totalPoValue} • sisa{" "}
            {budgetItem.aggregate.variance}
          </p>
        </div>

        {canEditDetails ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Status PO">
              <Select
                value={isForecast ? "FORECAST" : "RESMI"}
                onChange={(event) =>
                  setIsForecast(event.target.value === "FORECAST")
                }
              >
                <option value="FORECAST">FORECAST (estimasi)</option>
                <option value="RESMI">PO RESMI (bernomor)</option>
              </Select>
            </Field>
            <Field
              label="Nomor PO"
              hint={
                isForecast
                  ? "Opsional untuk PO forecast."
                  : "Wajib untuk PO resmi."
              }
              error={fieldErrorMessage(error, "poNumber")}
            >
              <Input
                value={poNumber}
                onChange={(event) => setPoNumber(event.target.value)}
                placeholder="PO/F2M/2026/001"
              />
            </Field>
            <Field
              label="Merk / Brand"
              error={fieldErrorMessage(error, "brand")}
            >
              <Input
                value={brand}
                onChange={(event) => setBrand(event.target.value)}
              />
            </Field>
            <Field
              label="Supplier"
              error={fieldErrorMessage(error, "supplierName")}
            >
              <Input
                value={supplierName}
                onChange={(event) => setSupplierName(event.target.value)}
              />
            </Field>
            <Field
              label="Nilai PO (Rp)"
              required
              hint="Contoh: 15000000"
              error={fieldErrorMessage(error, "poValue")}
            >
              <Input
                value={poValue}
                onChange={(event) => setPoValue(event.target.value)}
                inputMode="decimal"
                required
              />
            </Field>
          </div>
        ) : null}

        <Field
          label="Target MOS (tanggal material siap)"
          hint={
            canEditMos
              ? "Penanda target material. Tidak menghitung milestone atau rencana bayar."
              : "Hanya role PIC/PM Proyek atau ADMIN yang dapat mengubah tanggal ini."
          }
          error={fieldErrorMessage(error, "mosTargetDate")}
        >
          <Input
            type="date"
            value={mosTargetDate}
            onChange={(event) => setMosTargetDate(event.target.value)}
            disabled={!canEditMos}
          />
        </Field>

        {!purchaseOrder && canEditDetails ? (
          <PoPaymentTermsDraftEditor
            terms={draftTerms}
            poValue={poValue}
            onChange={setDraftTerms}
            disabled={loading}
          />
        ) : null}

        {purchaseOrder && canEditDetails ? (
          <PoPaymentTermsEditor
            projectId={projectId}
            purchaseOrder={purchaseOrder}
            onSaved={onSaved}
          />
        ) : null}

        {purchaseOrder?.heldSchedules.held ? (
          <Alert tone="warning" title="Sebagian termin belum masuk jadwal">
            {purchaseOrder.heldSchedules.reason ??
              "Tanggal efektif termin belum diisi."}{" "}
            Nominal tertahan: {purchaseOrder.heldSchedules.unassignedAmount}
          </Alert>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={loading}
          >
            Batal
          </Button>
          <Button type="submit" loading={loading}>
            Simpan PO
          </Button>
        </div>
      </form>
    </Modal>
  );
}
