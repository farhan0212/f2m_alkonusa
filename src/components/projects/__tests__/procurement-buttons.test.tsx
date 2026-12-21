// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routerMock = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
  usePathname: () => '/projects/project-1',
}));

const apiRequestMock = vi.hoisted(() => vi.fn());
const apiErrorClass = vi.hoisted(() => {
  class MockApiClientError extends Error {
    status: number;
    code: string;
    details: unknown;

    constructor(message: string, status: number, code: string, details?: unknown) {
      super(message);
      this.name = 'ApiClientError';
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }

  return MockApiClientError;
});

vi.mock('@/lib/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...original,
    apiRequest: apiRequestMock,
    ApiClientError: apiErrorClass,
  };
});

import { PurchaseOrderDialog } from '../purchase-order-dialog';
import { BudgetItemDialog } from '../budget-item-dialog';
import { ProcurementTab } from '../procurement-tab';
import { makeProcurement, makeProject } from '@/test/fixtures';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

describe('PurchaseOrderDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiRequestMock.mockReset();
  });

  const budgetItem = makeProcurement().items[0];

  it('memvalidasi Nomor PO wajib untuk PO RESMI dan Nilai PO > 0 tanpa memanggil API', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <PurchaseOrderDialog
        open
        onClose={onClose}
        projectId="project-1"
        budgetItem={budgetItem}
        canEditDetails
        canEditMos
      />,
    );

    expect(screen.getByRole('button', { name: 'Batal' })).toHaveAttribute('type', 'button');

    fireEvent.change(screen.getByLabelText(/Status PO/i), { target: { value: 'RESMI' } });
    fireEvent.change(screen.getByLabelText(/Nilai PO/i), { target: { value: '1000000' } });
    await user.click(screen.getByRole('button', { name: 'Simpan PO' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Nomor PO wajib diisi jika status dipilih PO RESMI.',
    );
    expect(apiRequestMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Simpan PO' })).toBeEnabled();

    fireEvent.change(screen.getByLabelText(/Nomor PO/i), { target: { value: 'PO/001' } });
    fireEvent.change(screen.getByLabelText(/Nilai PO/i), { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: 'Simpan PO' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Nilai PO harus berupa angka lebih besar dari 0.',
    );
    expect(apiRequestMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Nilai PO/i), { target: { value: '1000000' } });
    fireEvent.change(screen.getByLabelText(/Label Termin/i), { target: { value: 'Termin 1' } });
    fireEvent.change(screen.getByLabelText(/Persentase \(%\)/i), { target: { value: '100' } });
    await user.click(screen.getByRole('button', { name: 'Simpan PO' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Tanggal rencana bayar termin "Termin 1" wajib diisi.',
    );
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it('mengirim payload PO bersih (tanpa pemisah ribuan), menutup modal, dan refresh pada sukses', async () => {
    apiRequestMock.mockResolvedValue({ purchaseOrder: { id: 'po-2' } });
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <PurchaseOrderDialog
        open
        onClose={onClose}
        projectId="project-1"
        budgetItem={budgetItem}
        canEditDetails
        canEditMos
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Nilai PO/i), {
      target: { value: '15.000.000' },
    });
    fireEvent.change(screen.getByLabelText(/Merk \/ Brand/i), { target: { value: ' Daikin ' } });
    fireEvent.change(screen.getByLabelText(/Supplier/i), { target: { value: ' Supplier A ' } });
    fireEvent.change(screen.getByLabelText(/Label Termin/i), { target: { value: 'Termin 1' } });
    fireEvent.change(screen.getByLabelText(/Persentase \(%\)/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Rencana Bayar/i), {
      target: { value: '2026-03-15' },
    });
    fireEvent.change(screen.getByLabelText(/Target MOS/i), {
      target: { value: '2026-03-01' },
    });

    const submit = screen.getByRole('button', { name: 'Simpan PO' });
    expect(submit).toHaveAttribute('type', 'submit');
    await user.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(apiRequestMock).toHaveBeenCalledWith('/api/projects/project-1/procurement', {
      method: 'POST',
      body: JSON.stringify({
        entity: 'purchaseOrder',
        payload: {
          budgetItemId: 'budget-1',
          poNumber: null,
          isForecast: true,
          brand: 'Daikin',
          supplierName: 'Supplier A',
          poValue: '15000000',
          paymentTerms: [
            {
              label: 'Termin 1',
              sortOrder: 0,
              percentage: '100',
              plannedDate: '2026-03-15',
              paymentMethod: 'TRANSFER',
              notes: null,
            },
          ],
          mosTargetDate: '2026-03-01',
        },
      }),
    });
    expect(onSaved).toHaveBeenCalledWith('Item PO dan rencana bayar berhasil ditambahkan.');
    expect(routerMock.refresh).toHaveBeenCalled();
  });

  it('mengubah PO existing memakai PATCH ke endpoint item PO', async () => {
    apiRequestMock.mockResolvedValue({ purchaseOrder: { id: 'po-1' } });
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <PurchaseOrderDialog
        open
        onClose={onClose}
        projectId="project-1"
        budgetItem={budgetItem}
        purchaseOrder={budgetItem.purchaseOrders[0]}
        canEditDetails
        canEditMos
      />,
    );

    fireEvent.change(screen.getByLabelText(/Nomor PO/i), { target: { value: 'PO/002' } });
    await user.click(screen.getByRole('button', { name: 'Simpan PO' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [url, options] = apiRequestMock.mock.calls[0];
    expect(url).toBe('/api/projects/project-1/procurement/po-1');
    expect(options.method).toBe('PATCH');
    expect(JSON.parse(options.body)).toMatchObject({
      poNumber: 'PO/002',
      isForecast: false,
      poValue: '10000000',
    });
  });

  it.each([
    [400, 'Data PO tidak valid.'],
    [409, 'PO dengan nomor tersebut sudah ada.'],
    [500, 'Terjadi kesalahan internal pada server.'],
  ])('melepas loading dan menampilkan Alert saat API gagal %i', async (status, message) => {
    const pending = deferred<unknown>();
    apiRequestMock.mockReturnValue(pending.promise);
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <PurchaseOrderDialog
        open
        onClose={onClose}
        projectId="project-1"
        budgetItem={budgetItem}
        canEditDetails
        canEditMos
      />,
    );

    fireEvent.change(screen.getByLabelText(/Nilai PO/i), { target: { value: '5000000' } });
    fireEvent.change(screen.getByLabelText(/Label Termin/i), { target: { value: 'Termin 1' } });
    fireEvent.change(screen.getByLabelText(/Persentase \(%\)/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/Rencana Bayar/i), {
      target: { value: '2026-03-15' },
    });
    const submit = screen.getByRole('button', { name: 'Simpan PO' });
    await user.click(submit);
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute('aria-busy', 'true');

    pending.reject(new apiErrorClass(message, status, 'ERROR'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(message);
    });
    expect(screen.getByText('Gagal menyimpan PO')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan PO' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Simpan PO' })).not.toHaveAttribute('aria-busy');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Batal bertipe button dan tidak mengirim data', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <PurchaseOrderDialog
        open
        onClose={onClose}
        projectId="project-1"
        budgetItem={budgetItem}
        canEditDetails
        canEditMos
      />,
    );

    const cancel = screen.getByRole('button', { name: 'Batal' });
    expect(cancel).toHaveAttribute('type', 'button');
    await user.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });
});

describe('BudgetItemDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiRequestMock.mockReset();
  });

  const project = makeProject();
  const existingBudget = makeProcurement().items[0];

  it('menambah item anggaran mengirim POST entity budgetItem dan menutup modal', async () => {
    apiRequestMock.mockResolvedValue({ budgetItem: { id: 'budget-2' } });
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <BudgetItemDialog
        open
        onClose={onClose}
        projectId="project-1"
        divisions={project.divisions}
        defaultDivisionId="division-b"
        onSaved={onSaved}
      />,
    );

    expect(screen.getByRole('button', { name: 'Batal' })).toHaveAttribute('type', 'button');
    fireEvent.change(screen.getByLabelText(/Kode Item/i), { target: { value: ' B-01 ' } });
    fireEvent.change(screen.getByLabelText(/Deskripsi/i), {
      target: { value: 'Pompa Sirkulasi' },
    });
    fireEvent.change(screen.getByLabelText(/Nilai PB/i), { target: { value: '7500000' } });

    const submit = screen.getByRole('button', { name: 'Simpan Item' });
    expect(submit).toHaveAttribute('type', 'submit');
    await user.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(apiRequestMock).toHaveBeenCalledWith('/api/projects/project-1/procurement', {
      method: 'POST',
      body: JSON.stringify({
        entity: 'budgetItem',
        payload: {
          divisionId: 'division-b',
          itemCode: 'B-01',
          description: 'Pompa Sirkulasi',
          specification: null,
          pbBudgetValue: '7500000',
          pnValue: null,
          sortOrder: 0,
        },
      }),
    });
    expect(onSaved).toHaveBeenCalledWith('Item anggaran "B-01" berhasil ditambahkan.');
  });

  it('mengubah item anggaran memakai PATCH dan melepas loading saat gagal', async () => {
    const pending = deferred<unknown>();
    apiRequestMock.mockReturnValue(pending.promise);
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <BudgetItemDialog
        open
        onClose={onClose}
        projectId="project-1"
        divisions={project.divisions}
        budgetItem={existingBudget}
      />,
    );

    expect(screen.getByLabelText(/Divisi Pekerjaan/i)).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Deskripsi/i), {
      target: { value: 'Unit AC Split Baru' },
    });
    const submit = screen.getByRole('button', { name: 'Simpan Item' });
    await user.click(submit);
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute('aria-busy', 'true');

    expect(apiRequestMock).toHaveBeenCalledWith(
      '/api/projects/project-1/procurement/budget/budget-1',
      expect.objectContaining({ method: 'PATCH' }),
    );

    pending.reject(new apiErrorClass('Item anggaran tidak ditemukan.', 404, 'NOT_FOUND'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Item anggaran tidak ditemukan.');
    });
    expect(screen.getByRole('button', { name: 'Simpan Item' })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ProcurementTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiRequestMock.mockReset();
  });

  it('tombol Hapus item anggaran memanggil DELETE cascade dan menampilkan notifikasi sukses', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    apiRequestMock.mockResolvedValue(undefined);
    const notify = vi.fn();
    const user = userEvent.setup();
    render(
      <ProcurementTab
        project={makeProject()}
        procurement={makeProcurement()}
        effectiveRole="ADMIN"
        notify={notify}
      />,
    );

    const deleteButtons = screen.getAllByRole('button', { name: 'Hapus' });
    expect(deleteButtons[0]).toHaveAttribute('type', 'button');
    await user.click(deleteButtons[0]);

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith(
        '/api/projects/project-1/procurement/budget/budget-1?cascade=true',
        { method: 'DELETE' },
      );
    });
    expect(notify).toHaveBeenCalledWith('success', 'Item anggaran dihapus.');
    expect(routerMock.refresh).toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('tombol Hapus PO memanggil DELETE item PO dan error menampilkan notifikasi gagal', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    apiRequestMock.mockRejectedValue(new apiErrorClass('Periode terkunci.', 409, 'LOCKED'));
    const notify = vi.fn();
    const user = userEvent.setup();
    render(
      <ProcurementTab
        project={makeProject()}
        procurement={makeProcurement()}
        effectiveRole="ADMIN"
        notify={notify}
      />,
    );

    const deleteButtons = screen.getAllByRole('button', { name: 'Hapus' });
    await user.click(deleteButtons[1]);

    await waitFor(() => {
      expect(apiRequestMock).toHaveBeenCalledWith('/api/projects/project-1/procurement/po-1', {
        method: 'DELETE',
      });
    });
    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith('danger', 'Periode terkunci.');
    });
    expect(routerMock.refresh).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('menyembunyikan tombol pengadaan untuk role read-only', () => {
    render(
      <ProcurementTab
        project={makeProject()}
        procurement={makeProcurement()}
        effectiveRole="DIREKSI"
        notify={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Tambah PO' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Split PO' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ubah' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hapus' })).not.toBeInTheDocument();
  });
});
