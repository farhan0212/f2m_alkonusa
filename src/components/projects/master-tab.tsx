'use client';

import { useRouter } from 'next/navigation';
import { Pencil, Plus, RotateCcw, Save, UserPlus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/field';
import { apiRequest, errorMessage } from '@/lib/api';
import type { AssignableUserDTO, ProjectDetailDTO } from '@/lib/dto';
import { formatCurrency, formatDate, monthName, periodLabel } from '@/lib/format';
import {
  PROJECT_STATUS_LABELS,
  roleLabel,
  type Role,
} from '@/lib/roles';
import type { NotifyFn } from './project-workspace';
import { ContractDialog } from './contract-dialog';
import { MemberDialog } from './member-dialog';

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

interface IdentityForm {
  name: string;
  location: string;
  ownerName: string;
  status: string;
  startDate: string;
  startYear: string;
  startMonth: string;
  endYear: string;
  endMonth: string;
}

function identityFromProject(project: ProjectDetailDTO): IdentityForm {
  return {
    name: project.name,
    location: project.location ?? '',
    ownerName: project.ownerName ?? '',
    status: project.status,
    startDate: project.startDate ?? '',
    startYear: String(project.cashFlow.startYear),
    startMonth: String(project.cashFlow.startMonth),
    endYear: String(project.cashFlow.endYear),
    endMonth: String(project.cashFlow.endMonth),
  };
}

function yearOptions(anchor: number): number[] {
  return Array.from({ length: 14 }, (_, index) => anchor - 3 + index);
}

export function MasterTab({
  project,
  users,
  globalRole,
  effectiveRole,
  notify,
}: {
  project: ProjectDetailDTO;
  users: AssignableUserDTO[] | null;
  globalRole: Role;
  effectiveRole: Role;
  notify: NotifyFn;
}) {
  const router = useRouter();
  const isAdmin = globalRole === 'ADMIN';
  const [form, setForm] = useState<IdentityForm>(() => identityFromProject(project));
  const [saving, setSaving] = useState(false);
  const [deletingContractId, setDeletingContractId] = useState<string | null>(null);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [contractDialog, setContractDialog] = useState<{ open: boolean; id?: string }>({
    open: false,
  });
  const [memberDialogOpen, setMemberDialogOpen] = useState(false);

  const update = (key: keyof IdentityForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const resetForm = () => setForm(identityFromProject(project));

  const submitIdentity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);

    try {
      await apiRequest(`/api/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          project: {
            name: form.name.trim(),
            location: form.location.trim() === '' ? null : form.location.trim(),
            ownerName: form.ownerName.trim() === '' ? null : form.ownerName.trim(),
            status: form.status,
            startDate: form.startDate === '' ? null : form.startDate,
            cashFlowStartYear: Number(form.startYear),
            cashFlowStartMonth: Number(form.startMonth),
            cashFlowEndYear: Number(form.endYear),
            cashFlowEndMonth: Number(form.endMonth),
          },
        }),
      });

      notify('success', 'Master proyek berhasil disimpan.');
      router.refresh();
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const deleteContract = async (contractId: string, name: string) => {
    if (deletingContractId) return;
    if (!window.confirm(`Hapus kontrak "${name}" beserta rencana progresnya?`)) {
      return;
    }

    setDeletingContractId(contractId);

    try {
      await apiRequest(`/api/projects/${project.id}/contracts/${contractId}`, {
        method: 'DELETE',
      });
      notify('success', `Kontrak "${name}" berhasil dihapus.`);
      router.refresh();
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setDeletingContractId(null);
    }
  };

  const removeMember = async (memberId: string, name: string) => {
    if (removingMemberId) return;
    if (!window.confirm(`Keluarkan ${name} dari proyek ini?`)) {
      return;
    }

    setRemovingMemberId(memberId);

    try {
      await apiRequest(`/api/projects/${project.id}/members/${memberId}`, {
        method: 'DELETE',
      });
      notify('success', `Anggota "${name}" berhasil dikeluarkan dari proyek.`);
      router.refresh();
    } catch (error) {
      notify('danger', errorMessage(error));
    } finally {
      setRemovingMemberId(null);
    }
  };

  const anchorYear = Number(form.startYear);
  const existingUserIds = project.members.map((member) => member.userId);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Identitas Proyek"
            description={
              isAdmin
                ? 'Master proyek mengatur identitas dan rentang periode cash flow.'
                : 'Hanya ADMIN yang dapat mengubah master proyek.'
            }
            action={
              isAdmin ? (
                <Badge tone="indigo">Dapat diedit</Badge>
              ) : (
                <Badge tone="neutral">Read-only</Badge>
              )
            }
          />
          <CardBody>
            <form onSubmit={submitIdentity} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nama Proyek" required>
                  <Input
                    value={form.name}
                    onChange={(event) => update('name', event.target.value)}
                    disabled={!isAdmin}
                    required
                  />
                </Field>
                <Field label="Status">
                  <Select
                    value={form.status}
                    onChange={(event) => update('status', event.target.value)}
                    disabled={!isAdmin}
                  >
                    {Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Lokasi">
                  <Input
                    value={form.location}
                    onChange={(event) => update('location', event.target.value)}
                    disabled={!isAdmin}
                  />
                </Field>
                <Field label="Nama Owner">
                  <Input
                    value={form.ownerName}
                    onChange={(event) => update('ownerName', event.target.value)}
                    disabled={!isAdmin}
                  />
                </Field>
                <Field label="Tanggal Mulai">
                  <Input
                    type="date"
                    value={form.startDate}
                    onChange={(event) => update('startDate', event.target.value)}
                    disabled={!isAdmin}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Periode Awal">
                    <div className="flex gap-2">
                      <Select
                        value={form.startMonth}
                        onChange={(event) => update('startMonth', event.target.value)}
                        disabled={!isAdmin}
                      >
                        {MONTHS.map((month) => (
                          <option key={month} value={month}>
                            {monthName(month)}
                          </option>
                        ))}
                      </Select>
                      <Select
                        value={form.startYear}
                        onChange={(event) => update('startYear', event.target.value)}
                        disabled={!isAdmin}
                      >
                        {yearOptions(anchorYear).map((year) => (
                          <option key={year} value={year}>
                            {year}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </Field>
                  <Field label="Periode Akhir">
                    <div className="flex gap-2">
                      <Select
                        value={form.endMonth}
                        onChange={(event) => update('endMonth', event.target.value)}
                        disabled={!isAdmin}
                      >
                        {MONTHS.map((month) => (
                          <option key={month} value={month}>
                            {monthName(month)}
                          </option>
                        ))}
                      </Select>
                      <Select
                        value={form.endYear}
                        onChange={(event) => update('endYear', event.target.value)}
                        disabled={!isAdmin}
                      >
                        {yearOptions(Number(form.endYear)).map((year) => (
                          <option key={year} value={year}>
                            {year}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </Field>
                </div>
              </div>

              {isAdmin ? (
                <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                  <Button
                    variant="outline"
                    onClick={resetForm}
                    disabled={saving}
                    leadingIcon={<RotateCcw aria-hidden className="size-4" />}
                  >
                    Reset
                  </Button>
                  <Button
                    type="submit"
                    loading={saving}
                    leadingIcon={<Save aria-hidden className="size-4" />}
                  >
                    Simpan Perubahan
                  </Button>
                </div>
              ) : null}
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Ringkasan Kontrak"
            description="Cash In dihitung dari selisih progres kumulatif, dipotong DP & retensi proporsional."
          />
          <CardBody className="space-y-3">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs uppercase tracking-wide text-slate-600">Nilai Kontrak</p>
                <p className="mt-1 font-semibold tabular-nums text-slate-900">
                  {formatCurrency(project.contractValue)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs uppercase tracking-wide text-slate-600">Periode Cash Flow</p>
                <p className="mt-1 font-semibold text-slate-900">
                  {periodLabel(project.cashFlow.startYear, project.cashFlow.startMonth, 'long')} –{' '}
                  {periodLabel(project.cashFlow.endYear, project.cashFlow.endMonth, 'long')}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {project.contracts.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-slate-600">
                  Belum ada kontrak. Tambahkan kontrak utama terlebih dahulu.
                </p>
              ) : null}
              {project.contracts.map((contract) => (
                <div key={contract.id} className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {contract.name}
                      </p>
                      <p className="text-xs text-slate-600">
                        {contract.type} • {formatCurrency(contract.contractValue)}
                      </p>
                    </div>
                    <Badge tone={contract.type === 'UTAMA' ? 'indigo' : 'info'}>
                      {contract.type}
                    </Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-slate-700">
                    <span>DP {Number(contract.dpPercentage)}%</span>
                    <span>Retensi {Number(contract.retentionPercentage)}%</span>
                    <span>
                      DP dibayar:{' '}
                      {contract.dpPaymentYear && contract.dpPaymentMonth
                        ? periodLabel(contract.dpPaymentYear, contract.dpPaymentMonth, 'long')
                        : '—'}
                    </span>
                    <span>Progres: {contract.progressPlanCount} bulan</span>
                    <span>Tanggal: {formatDate(contract.signedDate)}</span>
                    <span>Penagihan: {contract.billingMethod}</span>
                    <span>TOP: {contract.billingTopDays} hari</span>
                    <span>Retensi: {contract.retentionPeriodMonths ?? '—'} bulan</span>
                  </div>
                  {isAdmin ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setContractDialog({ open: true, id: contract.id })}
                        leadingIcon={<Pencil aria-hidden className="size-4" />}
                      >
                        Ubah
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-rose-700 hover:bg-rose-50"
                        loading={deletingContractId === contract.id}
                        disabled={deletingContractId !== null && deletingContractId !== contract.id}
                        onClick={() => void deleteContract(contract.id, contract.name)}
                        leadingIcon={<X aria-hidden className="size-4" />}
                      >
                        Hapus
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            {isAdmin ? (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => setContractDialog({ open: true })}
                leadingIcon={<Plus aria-hidden className="size-4" />}
              >
                Tambah Kontrak / Addendum
              </Button>
            ) : null}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Anggota Proyek"
          description="Role efektif anggota menentukan kolom yang boleh diubah pada proyek ini."
          action={
            isAdmin && users ? (
              <Button
                size="sm"
                onClick={() => setMemberDialogOpen(true)}
                leadingIcon={<UserPlus aria-hidden className="size-4" />}
              >
                Tambah Anggota
              </Button>
            ) : null
          }
        />
        <CardBody>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-700">
                  <th className="px-2 py-2.5 font-semibold">Nama</th>
                  <th className="px-2 py-2.5 font-semibold">Username</th>
                  <th className="px-2 py-2.5 font-semibold">Role Global</th>
                  <th className="px-2 py-2.5 font-semibold">Role Proyek</th>
                  <th className="px-2 py-2.5 font-semibold">Efektif</th>
                  {isAdmin ? <th className="px-2 py-2.5 text-right font-semibold">Aksi</th> : null}
                </tr>
              </thead>
              <tbody>
                {project.members.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 6 : 5} className="px-2 py-6 text-center text-sm text-slate-600">
                      Belum ada anggota khusus. ADMIN dan DIREKSI tetap dapat mengakses proyek.
                    </td>
                  </tr>
                ) : (
                  project.members.map((member) => {
                    const effective = member.projectRole ?? member.role;

                    return (
                      <tr key={member.id} className="border-b border-slate-100 last:border-0 odd:bg-white even:bg-slate-50/60">
                        <td className="px-2 py-2.5 font-medium text-slate-900">{member.name}</td>
                        <td className="px-2 py-2.5 font-mono text-slate-700">{member.username}</td>
                        <td className="px-2 py-2.5">
                          <Badge tone="neutral">{member.role}</Badge>
                        </td>
                        <td className="px-2 py-2.5 text-slate-700">
                          {member.projectRole ? roleLabel(member.projectRole) : '—'}
                        </td>
                        <td className="px-2 py-2.5">
                          <Badge tone={effective === 'DIREKSI' ? 'warning' : 'success'}>
                            {roleLabel(effective)}
                          </Badge>
                        </td>
                        {isAdmin ? (
                          <td className="px-2 py-2.5 text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-rose-700 hover:bg-rose-50"
                              loading={removingMemberId === member.id}
                              disabled={removingMemberId !== null && removingMemberId !== member.id}
                              onClick={() => void removeMember(member.id, member.name)}
                            >
                              Keluarkan
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {!isAdmin ? (
            <Alert tone="info" className="mt-3">
              Peran efektif Anda pada proyek ini: <strong>{roleLabel(effectiveRole)}</strong>.
            </Alert>
          ) : null}
        </CardBody>
      </Card>

      {isAdmin ? (
        <>
          <ContractDialog
            key={contractDialog.id ?? 'new'}
            open={contractDialog.open}
            onClose={() => setContractDialog({ open: false })}
            projectId={project.id}
            contract={project.contracts.find((contract) => contract.id === contractDialog.id)}
            defaultYear={project.cashFlow.startYear}
            onSaved={(message) => notify('success', message)}
          />
          {users ? (
            <MemberDialog
              open={memberDialogOpen}
              onClose={() => setMemberDialogOpen(false)}
              projectId={project.id}
              users={users}
              existingUserIds={existingUserIds}
              onSaved={(message) => notify('success', message)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
