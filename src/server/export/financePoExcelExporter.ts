import { format } from 'date-fns';
import { Workbook, type Worksheet } from 'exceljs';

import {
  FINANCE_PO_STATUS_LABELS,
  PO_PAYMENT_METHOD_LABELS,
  PO_PAYMENT_TERM_STATUS_LABELS,
} from '../../lib/roles';
import {
  collectFinancePurchaseOrders,
  type FinancePoDatasetDTO,
} from '../services';

/**
 * Laporan Excel halaman Finance → Semua PO.
 *
 * Sumber data sama persis dengan tabel layar (`collectFinancePurchaseOrders`),
 * sehingga nominal pada file identik dengan tampilan dan tetap presisi desimal.
 * Dua sheet selalu dibuat: ringkasan Per PO dan rincian Per Termin.
 */
export interface FinancePoExcelReport {
  fileName: string;
  buffer: Buffer;
  generatedAt: string;
}

const PO_SHEET_NAME = 'Semua PO Lintas Proyek';
const TERM_SHEET_NAME = 'Termin Pembayaran PO';
const MONEY_FORMAT = '#,##0.00;[Red]-#,##0.00';

interface TableColumn {
  header: string;
  key: string;
  width: number;
  money?: boolean;
}

const PO_COLUMNS: TableColumn[] = [
  { header: 'No PO', key: 'poNumber', width: 20 },
  { header: 'Proyek', key: 'project', width: 34 },
  { header: 'Vendor', key: 'vendor', width: 26 },
  { header: 'Total Nilai', key: 'poValue', width: 18, money: true },
  { header: 'Sudah Dibayar', key: 'paidAmount', width: 18, money: true },
  { header: 'Giro Beredar', key: 'giroOutstandingAmount', width: 18, money: true },
  { header: 'Sisa', key: 'remainingAmount', width: 18, money: true },
  { header: 'Jatuh Tempo', key: 'nextDueDate', width: 14 },
  { header: 'Status', key: 'status', width: 18 },
  { header: 'Sumber Termin', key: 'termSource', width: 18 },
];

const TERM_COLUMNS: TableColumn[] = [
  { header: 'No PO', key: 'poNumber', width: 20 },
  { header: 'Proyek', key: 'project', width: 34 },
  { header: 'Vendor', key: 'vendor', width: 24 },
  { header: 'Termin', key: 'label', width: 22 },
  { header: 'Metode', key: 'paymentMethod', width: 12 },
  { header: 'Status', key: 'status', width: 16 },
  { header: 'Jumlah', key: 'amount', width: 18, money: true },
  { header: 'Rencana Bayar', key: 'plannedDate', width: 14 },
  { header: 'Tanggal Efektif', key: 'effectiveDate', width: 14 },
  { header: 'No Giro', key: 'giroNumber', width: 16 },
  { header: 'Jatuh Tempo Giro', key: 'giroDueDate', width: 16 },
  { header: 'Tanggal Lunas', key: 'paidDate', width: 14 },
  { header: 'Sumber', key: 'source', width: 14 },
  { header: 'Catatan', key: 'notes', width: 28 },
];

function addKpiRow(sheet: Worksheet, label: string, value: string): void {
  const row = sheet.addRow([label, value]);
  row.getCell(1).font = { bold: true, color: { argb: 'FF334155' } };
  row.getCell(2).numFmt = MONEY_FORMAT;
  row.getCell(2).font = { bold: true, color: { argb: 'FF0F172A' } };
}

function styleHeaderRow(row: ReturnType<Worksheet['addRow']>): void {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  });
}

function setupSheet(
  sheet: Worksheet,
  columns: TableColumn[],
  titleText: string,
  generatedAt: Date,
  today: string,
  kpiRows: Array<[string, string]>,
): number {
  sheet.columns = columns.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
  }));

  const title = sheet.addRow([titleText]);
  title.font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
  sheet.addRow([
    `Dibuat: ${format(generatedAt, 'dd MMM yyyy HH:mm')} • Tanggal acuan: ${today} (WIB)`,
  ]).font = { italic: true, color: { argb: 'FF64748B' } };
  sheet.addRow([]);

  for (const [label, value] of kpiRows) {
    addKpiRow(sheet, label, value);
  }

  sheet.addRow([]);
  const headerRow = sheet.addRow(columns.map((column) => column.header));
  styleHeaderRow(headerRow);

  return headerRow.number;
}

function buildPoSheet(
  workbook: Workbook,
  dataset: FinancePoDatasetDTO,
  generatedAt: Date,
): void {
  const sheet = workbook.addWorksheet(PO_SHEET_NAME);
  const headerRowNumber = setupSheet(
    sheet,
    PO_COLUMNS,
    'Laporan Semua PO Lintas Proyek',
    generatedAt,
    dataset.today,
    [
      ['Total Nilai PO Aktif', dataset.kpis.totalActivePoValue],
      ['Total Sudah Dibayar', dataset.kpis.totalPaid],
      ['Giro Beredar', dataset.kpis.totalGiroOutstanding],
      ['Sisa Hutang', dataset.kpis.remainingDebt],
      ['Tagihan Jatuh Tempo/Overdue', dataset.kpis.dueOrOverdueAmount],
    ],
  );

  for (const row of dataset.rows) {
    const dataRow = sheet.addRow({
      poNumber: row.poNumber ?? (row.isForecast ? 'Forecast' : '—'),
      project: `${row.projectCode} — ${row.projectName}`,
      vendor: row.vendor ?? '—',
      poValue: Number(row.poValue),
      paidAmount: Number(row.paidAmount),
      giroOutstandingAmount: Number(row.giroOutstandingAmount),
      remainingAmount: Number(row.remainingAmount),
      nextDueDate: row.nextDueDate ?? '—',
      status: FINANCE_PO_STATUS_LABELS[row.status] ?? row.status,
      termSource:
        row.paymentTermsCount > 0
          ? `Termin Rencana Bayar (${row.paymentTermsCount})`
          : 'Belum ada rencana bayar',
    });

    for (const column of PO_COLUMNS) {
      if (column.money) {
        dataRow.getCell(column.key).numFmt = MONEY_FORMAT;
      }
    }
  }

  sheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];
}

function buildTermSheet(
  workbook: Workbook,
  dataset: FinancePoDatasetDTO,
  generatedAt: Date,
): void {
  const sheet = workbook.addWorksheet(TERM_SHEET_NAME);
  const headerRowNumber = setupSheet(
    sheet,
    TERM_COLUMNS,
    'Laporan Termin Pembayaran PO Lintas Proyek',
    generatedAt,
    dataset.today,
    [
      ['Total Nilai PO Aktif', dataset.kpis.totalActivePoValue],
      ['Total Sudah Dibayar', dataset.kpis.totalPaid],
      ['Giro Beredar', dataset.kpis.totalGiroOutstanding],
      ['Sisa Hutang', dataset.kpis.remainingDebt],
      ['Tagihan Jatuh Tempo/Overdue', dataset.kpis.dueOrOverdueAmount],
    ],
  );

  for (const row of dataset.terms) {
    const dataRow = sheet.addRow({
      poNumber: row.poNumber ?? (row.isForecast ? 'Forecast' : '—'),
      project: `${row.projectCode} — ${row.projectName}`,
      vendor: row.vendor ?? '—',
      label: row.label,
      paymentMethod: row.paymentMethod
        ? (PO_PAYMENT_METHOD_LABELS[row.paymentMethod] ?? row.paymentMethod)
        : '—',
      status: PO_PAYMENT_TERM_STATUS_LABELS[row.displayStatus] ?? row.displayStatus,
      amount: Number(row.amount),
      plannedDate: row.plannedDate ?? '—',
      effectiveDate: row.effectiveDate ?? '—',
      giroNumber: row.giroNumber ?? '—',
      giroDueDate: row.giroDueDate ?? '—',
      paidDate: row.paidDate ?? '—',
      source: 'Termin Rencana Bayar',
      notes: row.notes ?? '',
    });

    for (const column of TERM_COLUMNS) {
      if (column.money) {
        dataRow.getCell(column.key).numFmt = MONEY_FORMAT;
      }
    }
  }

  sheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];
}

export async function buildFinancePoExcelReport(
  userId: string,
  input: unknown,
): Promise<FinancePoExcelReport> {
  const dataset: FinancePoDatasetDTO = await collectFinancePurchaseOrders(userId, input);
  const generatedAt = new Date();

  const workbook = new Workbook();
  workbook.creator = 'F2M Schedule MOS & Cash Flow';
  workbook.created = generatedAt;

  buildPoSheet(workbook, dataset, generatedAt);
  buildTermSheet(workbook, dataset, generatedAt);

  const buffer = await workbook.xlsx.writeBuffer();
  const suffix = dataset.view === 'termin' ? 'Termin' : 'Semua_PO';

  return {
    fileName: `F2M_${suffix}_${format(generatedAt, 'yyyyMMdd_HHmm')}.xlsx`,
    buffer: Buffer.from(buffer),
    generatedAt: generatedAt.toISOString(),
  };
}
