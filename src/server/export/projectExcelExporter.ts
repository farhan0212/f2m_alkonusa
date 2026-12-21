import Decimal from 'decimal.js';
import { format, parseISO } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { Workbook, type Cell, type Row, type Worksheet } from 'exceljs';

import { PROJECT_STATUS_LABELS } from '../../lib/roles';
import {
  getProjectCashFlow,
  getProjectDetail,
  listProcurementMatrix,
  type CashFlowDTO,
  type CashFlowItemDTO,
  type ProcurementBudgetItemDTO,
  type ProcurementMatrixDTO,
  type ProjectDetailDTO,
  type PurchaseOrderDTO,
} from '../services';

/**
 * Generator laporan Excel proyek (GELOMBANG 4).
 *
 * Sumber data satu-satunya adalah `projectService`, `procurementService`, dan
 * `cashFlowService` — sehingga seluruh nominal laporan identik dengan tampilan
 * layar (termasuk rekonsiliasi `CQ = 0`). Seluruh agregasi memakai `decimal.js`;
 * konversi ke `number` hanya terjadi saat menulis sel Excel.
 */

export interface ProjectExcelReport {
  fileName: string;
  buffer: Buffer;
  generatedAt: string;
}

const SHEET_SUMMARY = 'Ringkasan & Kontrak';
const SHEET_PROCUREMENT = 'Schedule MOS & Pengadaan';
const SHEET_CASH_FLOW = 'Matriks Cash Flow';

const COLORS = {
  title: 'FF0F172A',
  subtitle: 'FF334155',
  header: 'FF1E293B',
  section: 'FFE2E8F0',
  sectionText: 'FF0F172A',
  border: 'FFCBD5E1',
  totalRow: 'FFF1F5F9',
  itemRow: 'FFF8FAFC',
  cashIn: 'FFECFDF5',
  cashInText: 'FF047857',
  cashOut: 'FFFFF1F2',
  cashOutText: 'FFBE123C',
  balance: 'FFEEF2FF',
  balanceText: 'FF3730A3',
  danger: 'FFFFE4E6',
  dangerText: 'FFB91C1C',
  warning: 'FFFFFBEB',
  warningText: 'FF92400E',
  muted: 'FF64748B',
  text: 'FF0F172A',
  labelText: 'FF334155',
  white: 'FFFFFFFF',
} as const;

const MONEY_FORMAT = '#,##0.00;[Red]-#,##0.00';
const RUPIAH_FORMAT = '"Rp" #,##0.00;[Red]-"Rp" #,##0.00';
const PERCENT_FORMAT = '0.00"%"';

const rupiahTextFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

type CellAlignment = 'left' | 'center' | 'right';

interface CellStyleOptions {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  color?: string;
  fill?: string;
  align?: CellAlignment;
  wrap?: boolean;
  format?: string;
  indent?: number;
}

function toMoneyNumber(value: Decimal.Value | null | undefined): number {
  if (value === null || value === undefined || value === '') {
    return 0;
  }

  return new Decimal(value).toNumber();
}

function toPercentNumber(value: Decimal.Value | null | undefined): number {
  if (value === null || value === undefined || value === '') {
    return 0;
  }

  return new Decimal(value).toNumber();
}

function percentPointLabel(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return '0';
  }

  return String(new Decimal(value).toNumber());
}

function sumMoney(values: ReadonlyArray<Decimal.Value | null | undefined>): Decimal {
  return values.reduce<Decimal>(
    (total, value) => total.plus(new Decimal(value ?? 0)),
    new Decimal(0),
  );
}

function formatRupiahText(value: Decimal.Value | null | undefined): string {
  return rupiahTextFormatter.format(toMoneyNumber(value));
}

/** Format tanggal `YYYY-MM-DD` tanpa pergeseran zona waktu. */
function formatDateLabel(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }

  const date = parseISO(value.length > 10 ? value : `${value}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return format(date, 'd MMM yyyy', { locale: localeId });
}

/** Label periode dari pasangan integer `periodYear`/`periodMonth`. */
function formatPeriodLabel(
  year: number,
  month: number,
  pattern: 'MMM yy' | 'MMMM yyyy' = 'MMM yy',
): string {
  return format(new Date(year, month - 1, 1), pattern, { locale: localeId });
}

function periodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function describeGeneratedAt(date: Date): string {
  return format(date, "d MMMM yyyy 'pukul' HH:mm", { locale: localeId });
}

function buildFileName(projectCode: string, date: Date): string {
  const safeCode = projectCode.replace(/[^A-Za-z0-9_-]+/gu, '-');
  const stamp = format(date, 'yyyyMMdd-HHmm');

  return `F2M_Laporan_${safeCode}_${stamp}.xlsx`;
}

function styleCell(cell: Cell, options: CellStyleOptions): void {
  cell.font = {
    name: 'Calibri',
    size: options.size ?? 10,
    bold: options.bold ?? false,
    italic: options.italic ?? false,
    ...(options.color === undefined ? {} : { color: { argb: options.color } }),
  };
  cell.alignment = {
    vertical: 'middle',
    horizontal: options.align ?? 'left',
    wrapText: options.wrap ?? false,
    ...(options.indent === undefined ? {} : { indent: options.indent }),
  };

  if (options.fill !== undefined) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: options.fill } };
  }

  if (options.format !== undefined) {
    cell.numFmt = options.format;
  }
}

function fillRange(
  worksheet: Worksheet,
  rowNumber: number,
  from: number,
  to: number,
  argb: string,
): void {
  for (let column = from; column <= to; column += 1) {
    worksheet.getCell(rowNumber, column).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb },
    };
  }
}

function borderRange(worksheet: Worksheet, rowNumber: number, from: number, to: number): void {
  for (let column = from; column <= to; column += 1) {
    worksheet.getCell(rowNumber, column).border = {
      top: { style: 'thin', color: { argb: COLORS.border } },
      left: { style: 'thin', color: { argb: COLORS.border } },
      bottom: { style: 'thin', color: { argb: COLORS.border } },
      right: { style: 'thin', color: { argb: COLORS.border } },
    };
  }
}

function addTitleBlock(
  worksheet: Worksheet,
  options: { title: string; subtitle: string; meta: string; columnCount: number },
): void {
  const { columnCount } = options;

  const titleRow = worksheet.addRow([options.title]);
  worksheet.mergeCells(titleRow.number, 1, titleRow.number, columnCount);
  titleRow.height = 28;
  fillRange(worksheet, titleRow.number, 1, columnCount, COLORS.title);
  styleCell(titleRow.getCell(1), {
    bold: true,
    size: 15,
    color: COLORS.white,
    fill: COLORS.title,
    indent: 1,
  });

  const subtitleRow = worksheet.addRow([options.subtitle]);
  worksheet.mergeCells(subtitleRow.number, 1, subtitleRow.number, columnCount);
  subtitleRow.height = 22;
  fillRange(worksheet, subtitleRow.number, 1, columnCount, COLORS.subtitle);
  styleCell(subtitleRow.getCell(1), {
    bold: true,
    size: 11,
    color: COLORS.white,
    fill: COLORS.subtitle,
    indent: 1,
  });

  const metaRow = worksheet.addRow([options.meta]);
  worksheet.mergeCells(metaRow.number, 1, metaRow.number, columnCount);
  metaRow.height = 20;
  styleCell(metaRow.getCell(1), {
    size: 9,
    italic: true,
    color: COLORS.muted,
    wrap: true,
    indent: 1,
  });

  worksheet.addRow([]);
}

function addSectionRow(
  worksheet: Worksheet,
  title: string,
  columnCount: number,
  options: { fill?: string; color?: string } = {},
): Row {
  const fill = options.fill ?? COLORS.section;
  const row = worksheet.addRow([title]);

  worksheet.mergeCells(row.number, 1, row.number, columnCount);
  row.height = 20;
  fillRange(worksheet, row.number, 1, columnCount, fill);
  styleCell(row.getCell(1), {
    bold: true,
    size: 10,
    color: options.color ?? COLORS.sectionText,
    fill,
    indent: 1,
  });
  borderRange(worksheet, row.number, 1, columnCount);

  return row;
}

function addHeaderRow(
  worksheet: Worksheet,
  values: Array<string | number>,
  columnCount: number,
  options: { align?: CellAlignment[] } = {},
): Row {
  const row = worksheet.addRow(values);
  row.height = 32;

  for (let column = 1; column <= columnCount; column += 1) {
    const cell = row.getCell(column);

    styleCell(cell, {
      bold: true,
      size: 9,
      color: COLORS.white,
      fill: COLORS.header,
      align: options.align?.[column - 1] ?? (column === 1 ? 'left' : 'center'),
      wrap: true,
      indent: column === 1 ? 1 : 0,
    });
    borderRange(worksheet, row.number, column, column);
  }

  return row;
}

function addTotalRow(
  worksheet: Worksheet,
  label: string,
  columnCount: number,
  options: { labelSpan?: number; fill?: string; color?: string } = {},
): Row {
  const labelSpan = options.labelSpan ?? 1;
  const fill = options.fill ?? COLORS.totalRow;
  const row = worksheet.addRow([]);

  if (labelSpan > 1) {
    worksheet.mergeCells(row.number, 1, row.number, labelSpan);
  }

  row.getCell(1).value = label;
  row.height = 20;
  fillRange(worksheet, row.number, 1, columnCount, fill);
  borderRange(worksheet, row.number, 1, columnCount);
  styleCell(row.getCell(1), {
    bold: true,
    size: 10,
    color: options.color ?? COLORS.text,
    fill,
    indent: 1,
  });

  return row;
}

// ---------------------------------------------------------------------------
// Sheet 1 — Ringkasan & Kontrak
// ---------------------------------------------------------------------------

function addInfoRow(
  worksheet: Worksheet,
  label: string,
  value: string | number,
  columnCount: number,
): void {
  const row = worksheet.addRow([]);

  worksheet.mergeCells(row.number, 1, row.number, 2);
  worksheet.mergeCells(row.number, 3, row.number, columnCount);
  row.getCell(1).value = label;
  row.getCell(3).value = value;
  row.height = 18;
  styleCell(row.getCell(1), { bold: true, size: 10, color: COLORS.labelText, indent: 1 });
  styleCell(row.getCell(3), { size: 10, color: COLORS.text, wrap: true, indent: 1 });
}

function addKpiRow(
  worksheet: Worksheet,
  label: string,
  value: Decimal.Value | null,
  note: string,
  columnCount: number,
  options: { valueText?: string; danger?: boolean } = {},
): void {
  const row = worksheet.addRow([]);

  worksheet.mergeCells(row.number, 1, row.number, 3);
  worksheet.mergeCells(row.number, 4, row.number, 7);
  worksheet.mergeCells(row.number, 8, row.number, columnCount);
  row.getCell(1).value = label;
  row.height = 18;

  const valueCell = row.getCell(4);

  if (options.valueText !== undefined) {
    valueCell.value = options.valueText;
    styleCell(valueCell, {
      bold: true,
      size: 10,
      color: options.danger === true ? COLORS.dangerText : COLORS.text,
      align: 'right',
      wrap: true,
    });
  } else {
    valueCell.value = toMoneyNumber(value);
    styleCell(valueCell, {
      bold: true,
      size: 10,
      color: options.danger === true ? COLORS.dangerText : COLORS.text,
      align: 'right',
      format: RUPIAH_FORMAT,
    });
  }

  row.getCell(8).value = note;
  styleCell(row.getCell(8), { size: 9, color: COLORS.muted, wrap: true, indent: 1 });
  row.getCell(1).value = label;
  styleCell(row.getCell(1), { bold: true, size: 10, color: COLORS.labelText, indent: 1 });
  borderRange(worksheet, row.number, 1, columnCount);
}

function buildSummarySheet(
  workbook: Workbook,
  params: {
    project: ProjectDetailDTO;
    procurement: ProcurementMatrixDTO;
    cashFlow: CashFlowDTO;
    generatedAt: Date;
    generatedBy?: string;
  },
): void {
  const { project, procurement, cashFlow, generatedAt, generatedBy } = params;
  const columnCount = 9;

  const worksheet = workbook.addWorksheet(SHEET_SUMMARY, {
    properties: { tabColor: { argb: COLORS.title } },
    pageSetup: {
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    views: [{ state: 'frozen', ySplit: 0 }],
  });

  worksheet.columns = [
    { width: 7 },
    { width: 18 },
    { width: 42 },
    { width: 21 },
    { width: 10 },
    { width: 10 },
    { width: 18 },
    { width: 18 },
    { width: 15 },
  ];
  worksheet.headerFooter = {
    oddFooter: `&L${project.code} — ${SHEET_SUMMARY}&R Halaman &P dari &N`,
  };

  addTitleBlock(worksheet, {
    title: 'LAPORAN PROYEK — SCHEDULE MOS & CASH FLOW',
    subtitle: `${project.code} — ${project.name}`,
    meta: `Digenerate ${describeGeneratedAt(generatedAt)}${
      generatedBy ? ` oleh ${generatedBy}` : ''
    } • Sumber data: procurementService & cashFlowService (identik dengan tampilan layar).`,
    columnCount,
  });

  addSectionRow(worksheet, 'INFORMASI PROYEK', columnCount);
  addInfoRow(worksheet, 'Kode Proyek', project.code, columnCount);
  addInfoRow(worksheet, 'Nama Proyek', project.name, columnCount);
  addInfoRow(
    worksheet,
    'Status Proyek',
    PROJECT_STATUS_LABELS[project.status] ?? project.status,
    columnCount,
  );
  addInfoRow(worksheet, 'Lokasi', project.location ?? '—', columnCount);
  addInfoRow(worksheet, 'Nama Owner', project.ownerName ?? '—', columnCount);
  addInfoRow(worksheet, 'Tanggal Mulai', formatDateLabel(project.startDate), columnCount);
  addInfoRow(
    worksheet,
    'Periode Cash Flow',
    `${formatPeriodLabel(project.cashFlow.startYear, project.cashFlow.startMonth, 'MMMM yyyy')} s.d. ${formatPeriodLabel(
      project.cashFlow.endYear,
      project.cashFlow.endMonth,
      'MMMM yyyy',
    )}`,
    columnCount,
  );
  addInfoRow(
    worksheet,
    'Jumlah Data',
    `${project.contractCount} kontrak • ${project.divisionCount} divisi • ${project.budgetItemCount} item anggaran • ${project.purchaseOrderCount} PO`,
    columnCount,
  );

  worksheet.addRow([]);

  addSectionRow(worksheet, 'KONTRAK & ADDENDUM', columnCount);
  addHeaderRow(
    worksheet,
    [
      'No',
      'Jenis',
      'Nama Kontrak',
      'Nilai Kontrak (Rp)',
      'DP (%)',
      'Retensi (%)',
      'Pembayaran DP',
      'Tanggal Tanda Tangan',
      'Rencana Progres',
    ],
    columnCount,
    { align: ['center', 'center', 'left', 'right', 'right', 'right', 'center', 'center', 'center'] },
  );

  let mainContractValue = new Decimal(0);
  let addendumContractValue = new Decimal(0);

  if (project.contracts.length === 0) {
    const emptyRow = worksheet.addRow(['Belum ada kontrak pada proyek ini.']);
    worksheet.mergeCells(emptyRow.number, 1, emptyRow.number, columnCount);
    styleCell(emptyRow.getCell(1), { italic: true, size: 10, color: COLORS.muted, align: 'center' });
    borderRange(worksheet, emptyRow.number, 1, columnCount);
  }

  project.contracts.forEach((contract, index) => {
    const contractValue = new Decimal(contract.contractValue);

    if (contract.type === 'UTAMA') {
      mainContractValue = mainContractValue.plus(contractValue);
    } else {
      addendumContractValue = addendumContractValue.plus(contractValue);
    }

    const dpPeriod =
      contract.dpPaymentYear !== null && contract.dpPaymentMonth !== null
        ? formatPeriodLabel(contract.dpPaymentYear, contract.dpPaymentMonth, 'MMMM yyyy')
        : 'Belum dijadwalkan';

    const row = worksheet.addRow([
      index + 1,
      contract.type === 'UTAMA' ? 'Utama' : 'Addendum',
      contract.name,
      contractValue.toNumber(),
      toPercentNumber(contract.dpPercentage),
      toPercentNumber(contract.retentionPercentage),
      dpPeriod,
      formatDateLabel(contract.signedDate),
      `${contract.progressPlanCount} bulan`,
    ]);

    row.height = 18;
    borderRange(worksheet, row.number, 1, columnCount);
    styleCell(row.getCell(1), { align: 'center' });
    styleCell(row.getCell(2), { align: 'center' });
    styleCell(row.getCell(3), { wrap: true });
    styleCell(row.getCell(4), { align: 'right', format: MONEY_FORMAT });
    styleCell(row.getCell(5), { align: 'right', format: PERCENT_FORMAT });
    styleCell(row.getCell(6), { align: 'right', format: PERCENT_FORMAT });
    styleCell(row.getCell(7), { align: 'center' });
    styleCell(row.getCell(8), { align: 'center' });
    styleCell(row.getCell(9), { align: 'center' });
  });

  const contractTotalRow = addTotalRow(worksheet, 'TOTAL NILAI KONTRAK', columnCount, {
    labelSpan: 3,
  });
  contractTotalRow.getCell(4).value = new Decimal(project.contractValue).toNumber();
  styleCell(contractTotalRow.getCell(4), {
    bold: true,
    align: 'right',
    format: MONEY_FORMAT,
    fill: COLORS.totalRow,
  });

  worksheet.addRow([]);

  addSectionRow(worksheet, 'KPI ANGGARAN & ARUS KAS', columnCount);
  const kpiHeader = addHeaderRow(
    worksheet,
    ['Indikator', '', '', 'Nilai', '', '', '', 'Keterangan', ''],
    columnCount,
    { align: ['left', 'left', 'left', 'right', 'right', 'right', 'right', 'left', 'left'] },
  );
  worksheet.mergeCells(kpiHeader.number, 1, kpiHeader.number, 3);
  worksheet.mergeCells(kpiHeader.number, 4, kpiHeader.number, 7);
  worksheet.mergeCells(kpiHeader.number, 8, kpiHeader.number, 9);

  const mainCount = project.contracts.filter((contract) => contract.type === 'UTAMA').length;
  const addendumCount = project.contracts.length - mainCount;
  const deficit = cashFlow.hasDeficitAlert;

  addKpiRow(worksheet, 'Nilai Kontrak Utama', mainContractValue, `${mainCount} kontrak utama`, columnCount);
  addKpiRow(worksheet, 'Nilai Addendum', addendumContractValue, `${addendumCount} addendum`, columnCount);
  addKpiRow(
    worksheet,
    'Total Nilai Kontrak',
    project.contractValue,
    'Kontrak utama + seluruh addendum',
    columnCount,
  );
  addKpiRow(
    worksheet,
    'Total Anggaran PB',
    procurement.totals.totalPbBudgetValue,
    `${procurement.totals.budgetItemCount} item anggaran (dihitung satu kali per item)`,
    columnCount,
  );
  addKpiRow(
    worksheet,
    'Total Komitmen PO',
    procurement.totals.totalPoValue,
    `${procurement.totals.poCount} PO • ${cashFlow.procurement.actualPoCount} resmi • ${cashFlow.procurement.forecastPoCount} forecast`,
    columnCount,
  );
  addKpiRow(
    worksheet,
    'Selisih PB vs PO',
    procurement.totals.totalVariance,
    'Positif = sisa anggaran, negatif = melebihi pagu PB',
    columnCount,
    { danger: new Decimal(procurement.totals.totalVariance).isNegative() },
  );
  addKpiRow(
    worksheet,
    'Item PO Melebihi Anggaran',
    null,
    'Item anggaran dengan total PO > PB',
    columnCount,
    { valueText: `${procurement.totals.overBudgetItemCount} item` },
  );
  addKpiRow(
    worksheet,
    'Total Cash In',
    cashFlow.totals.totalCashIn,
    'Termasuk DP awal dan pemotongan retensi proporsional',
    columnCount,
  );
  addKpiRow(worksheet, 'Total Cash Out', cashFlow.totals.totalCashOut, 'Jadwal pembayaran seluruh PO', columnCount);
  addKpiRow(
    worksheet,
    'Nett Cash Flow',
    cashFlow.totals.totalNettCashFlow,
    'Total Cash In dikurangi Total Cash Out',
    columnCount,
    { danger: new Decimal(cashFlow.totals.totalNettCashFlow).isNegative() },
  );
  addKpiRow(
    worksheet,
    'Saldo Kas Akhir',
    cashFlow.totals.closingCashBalance,
    `Saldo kas awal ${formatRupiahText(cashFlow.openingBalance)}`,
    columnCount,
    { danger: new Decimal(cashFlow.totals.closingCashBalance).isNegative() },
  );
  addKpiRow(
    worksheet,
    'Rekonsiliasi Cash Out (CQ)',
    null,
    'SUM(PoPaymentTerm.amount) harus sama dengan nilai PO',
    columnCount,
    {
      valueText: cashFlow.reconciliation.isBalanced
        ? 'CQ = 0 — seimbang'
        : `CQ ≠ 0 — ${cashFlow.reconciliation.unbalancedCount} item belum seimbang`,
      danger: !cashFlow.reconciliation.isBalanced,
    },
  );
  addKpiRow(
    worksheet,
    'Progres Rencana Cash In',
    null,
    'Rencana progres kumulatif seluruh kontrak',
    columnCount,
    {
      valueText: cashFlow.progress.isComplete
        ? 'Lengkap (100%)'
        : `Belum lengkap: ${cashFlow.progress.incompleteContracts.join(', ')}`,
      danger: !cashFlow.progress.isComplete,
    },
  );
  addKpiRow(
    worksheet,
    'Peringatan Likuiditas',
    null,
    'Saldo kas kumulatif bulanan',
    columnCount,
    {
      valueText:
        deficit && cashFlow.firstDeficitPeriod
          ? `Defisit pertama ${formatPeriodLabel(
              cashFlow.firstDeficitPeriod.periodYear,
              cashFlow.firstDeficitPeriod.periodMonth,
              'MMMM yyyy',
            )}`
          : 'Tidak ada defisit',
      danger: deficit,
    },
  );

  if (cashFlow.warnings.length > 0) {
    worksheet.addRow([]);
    addSectionRow(worksheet, 'PERINGATAN', columnCount, {
      fill: COLORS.warning,
      color: COLORS.warningText,
    });

    cashFlow.warnings.forEach((warning) => {
      const row = worksheet.addRow([`• ${warning}`]);
      worksheet.mergeCells(row.number, 1, row.number, columnCount);
      row.height = 18;
      styleCell(row.getCell(1), { size: 9, color: COLORS.warningText, wrap: true, indent: 1 });
      borderRange(worksheet, row.number, 1, columnCount);
    });
  }

  worksheet.addRow([]);
  addSectionRow(worksheet, 'CATATAN METODOLOGI', columnCount);

  const notes = [
    'Nilai PB (pbBudgetValue) dihitung satu kali di tingkat item anggaran; Split PO tidak menambah pagu maupun double-counting.',
    'CQ = 0 dijaga dengan menyerap selisih pembulatan ke termin pelunasan terakhir setiap PO.',
    'Cash In dihitung dari delta progres kumulatif bulanan, dipotong DP dan retensi proporsional, ditambah penerimaan DP awal.',
    'Seluruh nominal dihitung dengan decimal.js di server; angka pada laporan ini identik dengan tampilan layar aplikasi.',
  ];

  notes.forEach((note) => {
    const row = worksheet.addRow([`• ${note}`]);
    worksheet.mergeCells(row.number, 1, row.number, columnCount);
    row.height = 18;
    styleCell(row.getCell(1), { size: 9, color: COLORS.muted, wrap: true, indent: 1 });
    borderRange(worksheet, row.number, 1, columnCount);
  });
}

// ---------------------------------------------------------------------------
// Sheet 2 — Schedule MOS & Pengadaan
// ---------------------------------------------------------------------------

function itemVarianceText(item: ProcurementBudgetItemDTO): string {
  const variance = new Decimal(item.aggregate.variance);

  if (variance.isZero()) {
    return 'Sesuai anggaran PB';
  }

  if (variance.isNegative()) {
    return `Melebihi PB ${formatRupiahText(variance.abs())}`;
  }

  return `Sisa ${formatRupiahText(variance)}`;
}

/**
 * Ringkasan agregat PO pada baris item anggaran.
 *
 * Nilai PO per item sengaja ditulis sebagai teks (bukan angka pada kolom
 * "Nilai PO") agar kolom tersebut hanya berisi nilai per PO — sehingga
 * penjumlahan kolom tidak pernah menghitung nilai yang sama dua kali.
 */
function itemAggregateSummary(item: ProcurementBudgetItemDTO): string {
  const totalPoValue = new Decimal(item.aggregate.totalPoValue);

  return `Total PO ${formatRupiahText(totalPoValue)} • ${itemVarianceText(item)}`;
}

function purchaseOrderReconciliationText(purchaseOrder: PurchaseOrderDTO): string {
  if (purchaseOrder.heldSchedules.held) {
    return 'Ditahan — MOS kosong';
  }

  if (purchaseOrder.reconciliation.isBalanced) {
    return 'CQ = 0';
  }

  return `Selisih ${formatRupiahText(purchaseOrder.reconciliation.variance)}`;
}

function buildProcurementSheet(
  workbook: Workbook,
  params: {
    project: ProjectDetailDTO;
    procurement: ProcurementMatrixDTO;
    generatedAt: Date;
    generatedBy?: string;
  },
): void {
  const { project, procurement, generatedAt, generatedBy } = params;
  const columnCount = 22;

  const worksheet = workbook.addWorksheet(SHEET_PROCUREMENT, {
    properties: { tabColor: { argb: 'FF0369A1' } },
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    views: [{ state: 'frozen', xSplit: 3, ySplit: 0 }],
  });

  const widths = [5, 9, 12, 38, 22, 17, 9, 16, 12, 14, 19, 17, 8, 16, 17, 13, 13, 13, 13, 13, 13, 34];

  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });
  worksheet.headerFooter = {
    oddFooter: `&L${project.code} — ${SHEET_PROCUREMENT}&R Halaman &P dari &N`,
  };

  addTitleBlock(worksheet, {
    title: 'SCHEDULE MOS & PENGADAAN — DIVISI A–E',
    subtitle: `${project.code} — ${project.name}`,
    meta: `Digenerate ${describeGeneratedAt(generatedAt)}${
      generatedBy ? ` oleh ${generatedBy}` : ''
    } • PB Budget dihitung sekali per item; Split PO dirinci per baris PO tanpa double-counting.`,
    columnCount,
  });

  addHeaderRow(
    worksheet,
    [
      'No',
      'Divisi',
      'Kode Item',
      'Uraian Pekerjaan',
      'Spesifikasi',
      'Anggaran PB (Rp)',
      'PO / Split',
      'Nomor PO',
      'Status',
      'Merk',
      'Supplier',
      'Nilai PO (Rp)',
      'Jumlah Termin',
      'Total Termin (Rp)',
      'Sudah Dibayar (Rp)',
      'Target MOS',
      'Termin 1',
      'Termin 2',
      'Termin 3',
      'Termin 4',
      'Termin 5',
      'Cek CQ / Selisih',
    ],
    columnCount,
    {
      align: [
        'center',
        'center',
        'center',
        'left',
        'left',
        'right',
        'center',
        'center',
        'center',
        'left',
        'left',
        'right',
        'right',
        'right',
        'right',
        'center',
        'center',
        'center',
        'center',
        'center',
        'center',
        'left',
      ],
    },
  );

  const knownDivisionCodes = new Set(project.divisions.map((division) => division.code));
  const orphanItems = procurement.items.filter((item) => !knownDivisionCodes.has(item.divisionCode));
  const divisionGroups = [
    ...project.divisions.map((division) => ({
      code: division.code,
      name: division.name,
      items: procurement.items.filter((item) => item.divisionCode === division.code),
    })),
    ...(orphanItems.length > 0
      ? [{ code: 'LAIN', name: 'DIVISI LAINNYA', items: orphanItems }]
      : []),
  ];

  let runningNumber = 0;
  const grandPb: Decimal[] = [];
  const grandPo: Decimal[] = [];

  for (const group of divisionGroups) {
    addSectionRow(worksheet, `DIVISI ${group.code} — ${group.name}`, columnCount, {
      fill: COLORS.section,
      color: COLORS.sectionText,
    });

    if (group.items.length === 0) {
      const emptyRow = worksheet.addRow(['', '', '', 'Belum ada item anggaran pada divisi ini.']);
      worksheet.mergeCells(emptyRow.number, 4, emptyRow.number, columnCount);
      emptyRow.height = 18;
      styleCell(emptyRow.getCell(4), { italic: true, size: 9, color: COLORS.muted, indent: 1 });
      borderRange(worksheet, emptyRow.number, 1, columnCount);
      continue;
    }

    const divisionPb: Decimal[] = [];
    const divisionPo: Decimal[] = [];

    for (const item of group.items) {
      runningNumber += 1;
      const pbValue = new Decimal(item.pbBudgetValue);
      const totalPoValue = new Decimal(item.aggregate.totalPoValue);

      divisionPb.push(pbValue);
      divisionPo.push(totalPoValue);
      grandPb.push(pbValue);
      grandPo.push(totalPoValue);

      const itemRow = worksheet.addRow([
        runningNumber,
        item.divisionCode,
        item.itemCode,
        item.description,
        item.specification ?? '—',
        pbValue.toNumber(),
        `${item.aggregate.poCount} PO`,
        '',
        `${item.aggregate.actualPoCount} resmi / ${item.aggregate.forecastPoCount} forecast`,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        itemAggregateSummary(item),
      ]);

      itemRow.height = 30;
      fillRange(worksheet, itemRow.number, 1, columnCount, COLORS.itemRow);
      borderRange(worksheet, itemRow.number, 1, columnCount);
      styleCell(itemRow.getCell(1), { bold: true, align: 'center', fill: COLORS.itemRow });
      styleCell(itemRow.getCell(2), { bold: true, align: 'center', fill: COLORS.itemRow });
      styleCell(itemRow.getCell(3), { bold: true, align: 'center', fill: COLORS.itemRow });
      styleCell(itemRow.getCell(4), { bold: true, align: 'left', wrap: true, fill: COLORS.itemRow });
      styleCell(itemRow.getCell(5), { size: 9, wrap: true, fill: COLORS.itemRow });
      styleCell(itemRow.getCell(6), {
        bold: true,
        align: 'right',
        format: MONEY_FORMAT,
        fill: COLORS.itemRow,
      });
      styleCell(itemRow.getCell(7), { align: 'center', fill: COLORS.itemRow });
      styleCell(itemRow.getCell(9), { size: 9, align: 'center', fill: COLORS.itemRow });
      styleCell(itemRow.getCell(22), {
        size: 9,
        color: new Decimal(item.aggregate.variance).isNegative()
          ? COLORS.dangerText
          : COLORS.muted,
        wrap: true,
        fill: COLORS.itemRow,
      });

      if (item.purchaseOrders.length === 0) {
        const emptyPoRow = worksheet.addRow([
          '',
          item.divisionCode,
          item.itemCode,
          '— Belum ada PO untuk item ini —',
        ]);
        worksheet.mergeCells(emptyPoRow.number, 4, emptyPoRow.number, 21);
        emptyPoRow.height = 18;
        styleCell(emptyPoRow.getCell(4), {
          italic: true,
          size: 9,
          color: COLORS.muted,
          align: 'center',
        });
        borderRange(worksheet, emptyPoRow.number, 1, columnCount);
      }

      item.purchaseOrders.forEach((purchaseOrder, poIndex) => {
        const splitLabel =
          item.purchaseOrders.length > 1
            ? `Split ${poIndex + 1}/${item.purchaseOrders.length}`
            : `PO ${poIndex + 1}`;

        const termTotal = purchaseOrder.paymentTerms.reduce(
          (sum, term) => sum.plus(term.amount),
          new Decimal(0),
        );
        const paidTotal = purchaseOrder.paymentTerms
          .filter((term) => term.status === 'LUNAS')
          .reduce((sum, term) => sum.plus(term.amount), new Decimal(0));
        const termDates = Array.from({ length: 5 }, (_, index) =>
          formatDateLabel(purchaseOrder.paymentTerms[index]?.plannedDate ?? null),
        );

        const poRow = worksheet.addRow([
          '',
          item.divisionCode,
          item.itemCode,
          `↳ ${purchaseOrder.brand ?? 'Tanpa merk'} • ${purchaseOrder.isForecast ? 'estimasi' : 'PO resmi'}`,
          '',
          '',
          splitLabel,
          purchaseOrder.poNumber ?? 'Tanpa nomor',
          purchaseOrder.isForecast ? 'FORECAST' : 'PO RESMI',
          purchaseOrder.brand ?? '—',
          purchaseOrder.supplierName ?? '—',
          toMoneyNumber(purchaseOrder.poValue),
          purchaseOrder.paymentTerms.length,
          termTotal.toNumber(),
          paidTotal.toNumber(),
          formatDateLabel(purchaseOrder.mosTargetDate),
          ...termDates,
          purchaseOrderReconciliationText(purchaseOrder),
        ]);

        poRow.height = 30;
        borderRange(worksheet, poRow.number, 1, columnCount);
        styleCell(poRow.getCell(2), { align: 'center', size: 9 });
        styleCell(poRow.getCell(3), { align: 'center', size: 9 });
        styleCell(poRow.getCell(4), { size: 9, wrap: true, indent: 1 });
        styleCell(poRow.getCell(7), { size: 9, align: 'center' });
        styleCell(poRow.getCell(8), { size: 9, align: 'center' });
        styleCell(poRow.getCell(9), {
          size: 9,
          align: 'center',
          bold: true,
          color: purchaseOrder.isForecast ? COLORS.warningText : COLORS.cashInText,
        });
        styleCell(poRow.getCell(10), { size: 9, wrap: true });
        styleCell(poRow.getCell(11), { size: 9, wrap: true });
        styleCell(poRow.getCell(12), {
          size: 9,
          align: 'right',
          format: MONEY_FORMAT,
        });
        styleCell(poRow.getCell(13), {
          size: 9,
          align: 'center',
        });
        styleCell(poRow.getCell(14), { size: 9, align: 'right', format: MONEY_FORMAT });
        styleCell(poRow.getCell(15), { size: 9, align: 'right', format: MONEY_FORMAT });
        [16, 17, 18, 19, 20, 21].forEach((column) => {
          styleCell(poRow.getCell(column), { size: 9, align: 'center' });
        });
        styleCell(poRow.getCell(22), {
          size: 9,
          bold: true,
          color:
            purchaseOrder.heldSchedules.held || !purchaseOrder.reconciliation.isBalanced
              ? COLORS.dangerText
              : COLORS.cashInText,
          wrap: true,
        });
      });
    }

    const divisionPbTotal = sumMoney(divisionPb);
    const divisionPoTotal = sumMoney(divisionPo);
    const divisionVariance = divisionPbTotal.minus(divisionPoTotal);

    const divisionTotalRow = addTotalRow(
      worksheet,
      `SUBTOTAL DIVISI ${group.code} — ${group.name}`,
      columnCount,
      { labelSpan: 5, fill: COLORS.section },
    );
    divisionTotalRow.getCell(6).value = divisionPbTotal.toNumber();
    styleCell(divisionTotalRow.getCell(6), {
      bold: true,
      align: 'right',
      format: MONEY_FORMAT,
      fill: COLORS.section,
    });
    divisionTotalRow.getCell(12).value = divisionPoTotal.toNumber();
    styleCell(divisionTotalRow.getCell(12), {
      bold: true,
      align: 'right',
      format: MONEY_FORMAT,
      fill: COLORS.section,
    });
    divisionTotalRow.getCell(22).value = divisionVariance.isZero()
      ? 'Sesuai anggaran PB'
      : divisionVariance.isNegative()
        ? `Melebihi PB ${formatRupiahText(divisionVariance.abs())}`
        : `Sisa ${formatRupiahText(divisionVariance)}`;
    styleCell(divisionTotalRow.getCell(22), {
      size: 9,
      bold: true,
      color: divisionVariance.isNegative() ? COLORS.dangerText : COLORS.cashInText,
      wrap: true,
      fill: COLORS.section,
    });
  }

  const grandPbTotal = sumMoney(grandPb);
  const grandPoTotal = sumMoney(grandPo);
  const grandVariance = grandPbTotal.minus(grandPoTotal);

  const grandTotalRow = addTotalRow(worksheet, 'TOTAL SELURUH DIVISI', columnCount, {
    labelSpan: 5,
    fill: COLORS.header,
    color: COLORS.white,
  });
  grandTotalRow.getCell(6).value = grandPbTotal.toNumber();
  styleCell(grandTotalRow.getCell(6), {
    bold: true,
    align: 'right',
    format: MONEY_FORMAT,
    fill: COLORS.header,
    color: COLORS.white,
  });
  grandTotalRow.getCell(12).value = grandPoTotal.toNumber();
  styleCell(grandTotalRow.getCell(12), {
    bold: true,
    align: 'right',
    format: MONEY_FORMAT,
    fill: COLORS.header,
    color: COLORS.white,
  });
  grandTotalRow.getCell(22).value = grandVariance.isZero()
    ? 'Sesuai anggaran PB'
    : grandVariance.isNegative()
      ? `Melebihi PB ${formatRupiahText(grandVariance.abs())}`
      : `Sisa ${formatRupiahText(grandVariance)}`;
  styleCell(grandTotalRow.getCell(22), {
    size: 9,
    bold: true,
    color: COLORS.white,
    wrap: true,
    fill: COLORS.header,
  });

  worksheet.addRow([]);

  const noteRow = worksheet.addRow([
    `Catatan: ${procurement.totals.budgetItemCount} item anggaran, ${procurement.totals.poCount} PO (${procurement.items.reduce(
      (total, item) => total + item.aggregate.actualPoCount,
      0,
    )} resmi, ${procurement.items.reduce(
      (total, item) => total + item.aggregate.forecastPoCount,
      0,
    )} forecast). CQ = 0 dipastikan pada setiap PO aktif.`,
  ]);
  worksheet.mergeCells(noteRow.number, 1, noteRow.number, columnCount);
  noteRow.height = 20;
  styleCell(noteRow.getCell(1), { size: 9, italic: true, color: COLORS.muted, wrap: true, indent: 1 });
}

// ---------------------------------------------------------------------------
// Sheet 3 — Matriks Cash Flow
// ---------------------------------------------------------------------------

function buildContractCashInMap(cashFlow: CashFlowDTO): Map<string, Map<string, Decimal>> {
  const result = new Map<string, Map<string, Decimal>>();

  for (const contract of cashFlow.contracts) {
    const monthMap = new Map<string, Decimal>();

    for (const month of contract.months) {
      const key = periodKey(month.periodYear, month.periodMonth);
      monthMap.set(key, new Decimal(month.totalCashIn));
    }

    result.set(contract.contractId, monthMap);
  }

  return result;
}

function buildPurchaseOrderCashOutMap(
  items: readonly CashFlowItemDTO[],
): Map<string, Map<string, Decimal>> {
  const result = new Map<string, Map<string, Decimal>>();

  for (const item of items) {
    const monthMap = new Map<string, Decimal>();

    for (const period of item.periods) {
      const key = periodKey(period.periodYear, period.periodMonth);
      monthMap.set(key, (monthMap.get(key) ?? new Decimal(0)).plus(period.amount));
    }

    result.set(item.purchaseOrderItemId, monthMap);
  }

  return result;
}

function buildValidationSpans(totalColumn: number): Array<[number, number]> {
  const logicalColumns = 6;
  const available = Math.max(logicalColumns, totalColumn);
  const spanSize = Math.max(1, Math.floor(available / logicalColumns));
  const spans: Array<[number, number]> = [];
  let start = 1;

  for (let index = 0; index < logicalColumns; index += 1) {
    const isLast = index === logicalColumns - 1;
    const end = isLast ? available : Math.min(available, start + spanSize - 1);

    spans.push([start, end]);
    start = end + 1;
  }

  return spans;
}

interface SpannedCell {
  value: string | number | null;
  format?: string;
  align?: CellAlignment;
  bold?: boolean;
  color?: string;
}

function addSpannedRow(
  worksheet: Worksheet,
  cells: SpannedCell[],
  spans: Array<[number, number]>,
  options: { header?: boolean; fill?: string } = {},
): Row {
  const row = worksheet.addRow([]);
  const fill = options.header === true ? COLORS.header : options.fill;

  cells.forEach((cell, index) => {
    const span = spans[index];

    if (!span) {
      return;
    }

    const [from, to] = span;

    for (let column = from; column <= to; column += 1) {
      const target = worksheet.getCell(row.number, column);

      if (fill !== undefined) {
        target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      }

      target.border = {
        top: { style: 'thin', color: { argb: COLORS.border } },
        left: { style: 'thin', color: { argb: COLORS.border } },
        bottom: { style: 'thin', color: { argb: COLORS.border } },
        right: { style: 'thin', color: { argb: COLORS.border } },
      };
    }

    if (from < to) {
      worksheet.mergeCells(row.number, from, row.number, to);
    }

    const target = worksheet.getCell(row.number, from);
    target.value = cell.value;
    styleCell(target, {
      bold: options.header === true ? true : (cell.bold ?? false),
      size: options.header === true ? 9 : 9.5,
      color: options.header === true ? COLORS.white : (cell.color ?? COLORS.text),
      fill,
      align: options.header === true ? 'center' : (cell.align ?? 'left'),
      wrap: true,
      format: cell.format,
    });
  });

  row.height = options.header === true ? 28 : 20;

  return row;
}

function buildCashFlowSheet(
  workbook: Workbook,
  params: {
    project: ProjectDetailDTO;
    cashFlow: CashFlowDTO;
    generatedAt: Date;
    generatedBy?: string;
  },
): void {
  const { project, cashFlow, generatedAt, generatedBy } = params;
  const months = cashFlow.months;
  const totalColumn = Math.max(2, months.length + 2);

  const worksheet = workbook.addWorksheet(SHEET_CASH_FLOW, {
    properties: { tabColor: { argb: 'FF047857' } },
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
  });

  worksheet.getColumn(1).width = 46;

  for (let index = 0; index < months.length; index += 1) {
    worksheet.getColumn(index + 2).width = 14;
  }

  worksheet.getColumn(totalColumn).width = 19;
  worksheet.headerFooter = {
    oddFooter: `&L${project.code} — ${SHEET_CASH_FLOW}&R Halaman &P dari &N`,
  };

  addTitleBlock(worksheet, {
    title: 'MATRIKS CASH FLOW BULANAN',
    subtitle: `${project.code} — ${project.name}`,
    meta: `Digenerate ${describeGeneratedAt(generatedAt)}${
      generatedBy ? ` oleh ${generatedBy}` : ''
    } • Saldo kas awal ${formatRupiahText(cashFlow.openingBalance)} • Seluruh nominal dalam Rupiah (Rp).`,
    columnCount: totalColumn,
  });

  const headerRow = worksheet.addRow([
    'Komponen',
    ...months.map((month) => formatPeriodLabel(month.periodYear, month.periodMonth)),
    'Total',
  ]);

  headerRow.height = 30;

  for (let column = 1; column <= totalColumn; column += 1) {
    styleCell(headerRow.getCell(column), {
      bold: true,
      size: 9,
      color: COLORS.white,
      fill: COLORS.header,
      align: column === 1 ? 'left' : 'right',
      wrap: true,
      indent: column === 1 ? 1 : 0,
    });
    borderRange(worksheet, headerRow.number, column, column);
  }

  worksheet.views = [{ state: 'frozen', xSplit: 1, ySplit: headerRow.number }];

  const contractCashIn = buildContractCashInMap(cashFlow);
  const purchaseOrderCashOut = buildPurchaseOrderCashOutMap(cashFlow.items);

  const setMonthCell = (
    rowNumber: number,
    column: number,
    value: Decimal | null,
    options: { fill?: string; color?: string; bold?: boolean; showZero?: boolean } = {},
  ): void => {
    const cell = worksheet.getCell(rowNumber, column);

    if (value === null || (value.isZero() && options.showZero !== true)) {
      if (options.fill !== undefined) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: options.fill } };
      }

      return;
    }

    cell.value = value.toNumber();
    styleCell(cell, {
      size: 9,
      bold: options.bold ?? false,
      color: options.color ?? COLORS.text,
      align: 'right',
      format: MONEY_FORMAT,
      fill: options.fill,
    });
  };

  const addMatrixLabelRow = (
    label: string,
    options: { fill?: string; color?: string; bold?: boolean } = {},
  ): Row => {
    const row = worksheet.addRow([label]);
    row.height = 22;
    styleCell(row.getCell(1), {
      bold: options.bold ?? false,
      size: 9.5,
      color: options.color ?? COLORS.text,
      fill: options.fill,
      wrap: true,
      indent: 1,
    });

    if (options.fill !== undefined) {
      fillRange(worksheet, row.number, 1, totalColumn, options.fill);
      styleCell(row.getCell(1), {
        bold: options.bold ?? false,
        size: 9.5,
        color: options.color ?? COLORS.text,
        fill: options.fill,
        wrap: true,
        indent: 1,
      });
    }

    borderRange(worksheet, row.number, 1, totalColumn);

    return row;
  };

  addSectionRow(worksheet, 'CASH IN — PENERIMAAN TERMIN KONTRAK', totalColumn, {
    fill: COLORS.cashIn,
    color: COLORS.cashInText,
  });

  if (cashFlow.contracts.length === 0) {
    addMatrixLabelRow('Belum ada kontrak pada proyek ini.', { color: COLORS.muted });
  }

  for (const contract of cashFlow.contracts) {
    const label = `${contract.contractName} (${contract.contractType} • DP ${percentPointLabel(
      contract.dpPercentage,
    )}% • Retensi ${percentPointLabel(contract.retentionPercentage)}%)`;
    const row = addMatrixLabelRow(label, { color: COLORS.cashInText });
    const monthMap = contractCashIn.get(contract.contractId);

    months.forEach((month, index) => {
      const value = monthMap?.get(periodKey(month.periodYear, month.periodMonth)) ?? null;
      setMonthCell(row.number, index + 2, value === null ? null : value, {
        color: COLORS.cashInText,
      });
    });

    setMonthCell(row.number, totalColumn, new Decimal(contract.totalCashIn), {
      bold: true,
      color: COLORS.cashInText,
      showZero: true,
    });
  }

  const totalCashInRow = addMatrixLabelRow('TOTAL CASH IN', {
    fill: COLORS.cashIn,
    color: COLORS.cashInText,
    bold: true,
  });

  months.forEach((month, index) => {
    setMonthCell(totalCashInRow.number, index + 2, new Decimal(month.totalCashIn), {
      fill: COLORS.cashIn,
      color: COLORS.cashInText,
      bold: true,
      showZero: true,
    });
  });

  setMonthCell(totalCashInRow.number, totalColumn, new Decimal(cashFlow.totals.totalCashIn), {
    fill: COLORS.cashIn,
    color: COLORS.cashInText,
    bold: true,
    showZero: true,
  });

  addSectionRow(worksheet, 'CASH OUT — JADWAL PEMBAYARAN PO', totalColumn, {
    fill: COLORS.cashOut,
    color: COLORS.cashOutText,
  });

  if (cashFlow.items.length === 0) {
    addMatrixLabelRow('Belum ada jadwal pembayaran PO.', { color: COLORS.muted });
  }

  for (const item of cashFlow.items) {
    const label = `${item.itemCode} · ${item.poNumber ?? 'PO tanpa nomor'} (${item.divisionCode} • ${
      item.isForecast ? 'FORECAST' : 'PO RESMI'
    } • ${formatRupiahText(item.poValue)})`;
    const row = addMatrixLabelRow(label, { color: COLORS.cashOutText });
    const monthMap = purchaseOrderCashOut.get(item.purchaseOrderItemId);

    months.forEach((month, index) => {
      const value = monthMap?.get(periodKey(month.periodYear, month.periodMonth)) ?? null;
      setMonthCell(row.number, index + 2, value, { color: COLORS.cashOutText });
    });

    const scheduledTotal = sumMoney(
      item.periods.map((period) => period.amount),
    );

    setMonthCell(row.number, totalColumn, scheduledTotal, {
      bold: true,
      color: COLORS.cashOutText,
      showZero: true,
    });
  }

  const totalCashOutRow = addMatrixLabelRow('TOTAL CASH OUT', {
    fill: COLORS.cashOut,
    color: COLORS.cashOutText,
    bold: true,
  });

  months.forEach((month, index) => {
    setMonthCell(totalCashOutRow.number, index + 2, new Decimal(month.totalCashOut), {
      fill: COLORS.cashOut,
      color: COLORS.cashOutText,
      bold: true,
      showZero: true,
    });
  });

  setMonthCell(totalCashOutRow.number, totalColumn, new Decimal(cashFlow.totals.totalCashOut), {
    fill: COLORS.cashOut,
    color: COLORS.cashOutText,
    bold: true,
    showZero: true,
  });

  const nettRow = addMatrixLabelRow('NETT CASH FLOW', {
    fill: COLORS.totalRow,
    color: COLORS.text,
    bold: true,
  });

  months.forEach((month, index) => {
    setMonthCell(nettRow.number, index + 2, new Decimal(month.nettCashFlow), {
      fill: COLORS.totalRow,
      color: new Decimal(month.nettCashFlow).isNegative() ? COLORS.dangerText : COLORS.text,
      bold: true,
      showZero: true,
    });
  });

  setMonthCell(nettRow.number, totalColumn, new Decimal(cashFlow.totals.totalNettCashFlow), {
    fill: COLORS.totalRow,
    color: new Decimal(cashFlow.totals.totalNettCashFlow).isNegative()
      ? COLORS.dangerText
      : COLORS.text,
    bold: true,
    showZero: true,
  });

  const cumulativeRow = addMatrixLabelRow('CUMULATIVE CASH BALANCE', {
    fill: COLORS.balance,
    color: COLORS.balanceText,
    bold: true,
  });

  months.forEach((month, index) => {
    const deficit = month.isCumulativeDeficit;

    setMonthCell(cumulativeRow.number, index + 2, new Decimal(month.cumulativeCashBalance), {
      fill: deficit ? COLORS.danger : COLORS.balance,
      color: deficit ? COLORS.dangerText : COLORS.balanceText,
      bold: true,
      showZero: true,
    });
  });

  const closingNegative = new Decimal(cashFlow.totals.closingCashBalance).isNegative();

  setMonthCell(cumulativeRow.number, totalColumn, new Decimal(cashFlow.totals.closingCashBalance), {
    fill: closingNegative ? COLORS.danger : COLORS.balance,
    color: closingNegative ? COLORS.dangerText : COLORS.balanceText,
    bold: true,
    showZero: true,
  });

  worksheet.addRow([]);

  const validationSpans = buildValidationSpans(totalColumn);

  addSectionRow(worksheet, 'VALIDASI REKONSILIASI — ZERO TOLERANCE (CQ = 0)', totalColumn, {
    fill: cashFlow.reconciliation.isBalanced ? COLORS.cashIn : COLORS.danger,
    color: cashFlow.reconciliation.isBalanced ? COLORS.cashInText : COLORS.dangerText,
  });

  addSpannedRow(
    worksheet,
    [
      { value: 'Item PO' },
      { value: 'Nilai PO (Rp)', align: 'right' },
      { value: 'Terdistribusi (Rp)', align: 'right' },
      { value: 'Selisih (Rp)', align: 'right' },
      { value: 'Status Rekonsiliasi' },
      { value: 'Jumlah Jadwal', align: 'right' },
    ],
    validationSpans,
    { header: true },
  );

  const cashFlowItemIndex = new Map(
    cashFlow.items.map((item) => [item.purchaseOrderItemId, item] as const),
  );

  cashFlow.reconciliation.items.forEach((item) => {
    const sourceItem = cashFlowItemIndex.get(item.purchaseOrderItemId);
    const poLabel =
      item.poNumber ??
      (sourceItem === undefined
        ? 'PO tanpa nomor'
        : `${sourceItem.itemCode} — ${sourceItem.isForecast ? 'forecast tanpa nomor' : 'tanpa nomor PO'}`);

    addSpannedRow(
      worksheet,
      [
        { value: poLabel },
        { value: toMoneyNumber(item.poValue), format: MONEY_FORMAT, align: 'right' },
        { value: toMoneyNumber(item.distributedTotal), format: MONEY_FORMAT, align: 'right' },
        { value: toMoneyNumber(item.variance), format: MONEY_FORMAT, align: 'right' },
        {
          value: item.isBalanced ? 'CQ = 0 (seimbang)' : 'SELISIH',
          align: 'center',
          bold: true,
          color: item.isBalanced ? COLORS.cashInText : COLORS.dangerText,
        },
        { value: item.scheduleCount, align: 'right' },
      ],
      validationSpans,
    );
  });

  const totalPoValue = sumMoney(cashFlow.reconciliation.items.map((item) => item.poValue));
  const totalDistributed = sumMoney(
    cashFlow.reconciliation.items.map((item) => item.distributedTotal),
  );
  const totalVariance = sumMoney(cashFlow.reconciliation.items.map((item) => item.variance));

  addSpannedRow(
    worksheet,
    [
      { value: 'TOTAL', bold: true },
      { value: totalPoValue.toNumber(), format: MONEY_FORMAT, align: 'right', bold: true },
      { value: totalDistributed.toNumber(), format: MONEY_FORMAT, align: 'right', bold: true },
      { value: totalVariance.toNumber(), format: MONEY_FORMAT, align: 'right', bold: true },
      {
        value: cashFlow.reconciliation.isBalanced ? 'CQ = 0 (seimbang)' : 'CQ ≠ 0',
        align: 'center',
        bold: true,
        color: cashFlow.reconciliation.isBalanced ? COLORS.cashInText : COLORS.dangerText,
      },
      { value: cashFlow.reconciliation.items.reduce((total, item) => total + item.scheduleCount, 0), align: 'right', bold: true },
    ],
    validationSpans,
    { fill: COLORS.totalRow },
  );

  addSpannedRow(
    worksheet,
    [
      {
        value: cashFlow.reconciliation.isBalanced
          ? `Rekonsiliasi seluruh ${cashFlow.reconciliation.items.length} item PO: CQ = 0 — nilai PO terdistribusi tepat, tidak ada selisih.`
          : `Rekonsiliasi belum seimbang: ${cashFlow.reconciliation.unbalancedCount} item memiliki selisih terhadap nilai PO.`,
        align: 'center',
        bold: true,
        color: cashFlow.reconciliation.isBalanced ? COLORS.cashInText : COLORS.dangerText,
      },
      { value: null },
      { value: null },
      { value: null },
      { value: null },
      { value: null },
    ],
    validationSpans,
    { fill: cashFlow.reconciliation.isBalanced ? COLORS.cashIn : COLORS.danger },
  );

  const summaryLines = [
    `Progres rencana cash in: ${
      cashFlow.progress.isComplete
        ? 'lengkap (100%)'
        : `belum lengkap — ${cashFlow.progress.incompleteContracts.join(', ')}`
    }.`,
    cashFlow.firstDeficitPeriod
      ? `Defisit pertama pada ${formatPeriodLabel(
          cashFlow.firstDeficitPeriod.periodYear,
          cashFlow.firstDeficitPeriod.periodMonth,
          'MMMM yyyy',
        )}.`
      : 'Tidak terdapat bulan dengan saldo kas kumulatif negatif.',
    ...cashFlow.warnings.map((warning) => `Peringatan: ${warning}`),
  ];

  summaryLines.forEach((line) => {
    const row = worksheet.addRow([line]);
    worksheet.mergeCells(row.number, 1, row.number, totalColumn);
    row.height = 18;
    styleCell(row.getCell(1), { size: 9, color: COLORS.muted, wrap: true, indent: 1 });
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Membangun workbook laporan proyek (3 sheet) dari service layer.
 * Wajib dipanggil dalam konteks pengguna yang memiliki akses baca proyek.
 */
export async function buildProjectExcelReport(
  userId: string,
  projectId: string,
  options: { generatedBy?: string } = {},
): Promise<ProjectExcelReport> {
  const [project, procurement, cashFlow] = await Promise.all([
    getProjectDetail(userId, projectId),
    listProcurementMatrix(userId, projectId),
    getProjectCashFlow(userId, projectId),
  ]);

  const generatedAt = new Date();
  const workbook = new Workbook();

  workbook.creator = 'F2M Schedule MOS & Cash Flow';
  workbook.lastModifiedBy = options.generatedBy ?? 'F2M';
  workbook.created = generatedAt;
  workbook.modified = generatedAt;

  buildSummarySheet(workbook, {
    project,
    procurement,
    cashFlow,
    generatedAt,
    generatedBy: options.generatedBy,
  });
  buildProcurementSheet(workbook, {
    project,
    procurement,
    generatedAt,
    generatedBy: options.generatedBy,
  });
  buildCashFlowSheet(workbook, {
    project,
    cashFlow,
    generatedAt,
    generatedBy: options.generatedBy,
  });

  const buffer = await workbook.xlsx.writeBuffer();

  return {
    fileName: buildFileName(project.code, generatedAt),
    buffer: Buffer.from(buffer),
    generatedAt: generatedAt.toISOString(),
  };
}
