# Grafik Cash Flow Proyek (Live Workspace & Snapshot)

Dokumen ini mencatat implementasi grafik arus kas per proyek pada halaman
`/projects/[id]`, termasuk keterkaitan data Live Workspace dan Snapshot tutup
periode. Tanggal pengerjaan awal: **2026-12-16**. Diperbarui: **2026-12-18**
(pemetaan 4 seri data + realisasi progres).

## 1. Ringkasan Perubahan

| File | Perubahan | Alasan teknis |
| --- | --- | --- |
| `src/core/engine/cashFlowChart.ts` | **Baru.** Engine murni `buildCashFlowChartSeries` beserta tipe input/output 4 seri. | Agregasi per periode dipisahkan dari UI, memakai `decimal.js`, dan dapat diuji tanpa React/Next/Prisma. |
| `src/components/projects/project-cash-flow-chart.tsx` | Helper grafik mendelegasikan pemetaan ke engine; field `cashInPlan`/`cashInRealized`/`cashOutPlan`/`cashOutRealized`/`cumulativeBalance` diganti `cashInRencana`/`cashInRealisasi`/`cashOutRencana`/`cashOutRealisasi`; garis saldo kumulatif dihapus. | Output agregasi hanya memuat 4 seri yang diminta dan tidak lagi menyertakan saldo kas akhir. |
| `src/server/services/cashFlowService.ts` | Mengisi `CashFlowContractMonthDTO.realizationProgress` dan `realizedCashIn`, `CashFlowContractDTO.totalRealizedCashIn`, serta total Cash In/Cash Out rencana & realisasi. | Realisasi progres kini punya sumber data dan langsung mengalir ke grafik tanpa hitung ulang di klien. |
| `prisma/schema.prisma` | Model additive `MonthlyProgressRealization` + relasi `Contract.progressRealizations`. | Menyimpan realisasi terpisah dari rencana agar bulan realisasi tanpa baris rencana tetap valid. |
| `src/components/projects/cash-flow-tab.tsx` | Dua kartu editor: **Rencana Progres Kumulatif** dan **Realisasi Progres Kumulatif**, masing-masing dengan state, tombol simpan, dan loading sendiri; ringkasan menjadi 4 tile; tabel Cash In memakai Opsi B dan melebar penuh. | Memperjelas perbandingan rencana vs realisasi dengan rincian realisasi (Pot. DP/Retensi/Netto). |
| `src/components/projects/cash-flow-tab.tsx` | Menampilkan kartu grafik di bagian atas tab **Matriks Cash Flow & Progres**. | Grafik berada pada konteks yang sama dengan tabel input dan dapat disembunyikan. |
| `src/components/projects/closing-tab.tsx` | Menampilkan kartu grafik **Snapshot** di dalam modal *Lihat* snapshot. | Snapshot menampilkan kondisi historis yang dibekukan, terpisah dari data live. |
| `src/components/projects/__tests__/project-cash-flow-chart.test.tsx` | Test diperbarui ke nama 4 seri dan skenario termin `LUNAS` vs `BELUM_BAYAR`. | Menjaga perilaku pemetaan grafik. |
| `src/core/engine/__tests__/cashFlowChart.test.ts` | **Baru.** 8 unit test engine agregasi. | Menguji pemisahan 4 seri, PO parsial, fallback legacy, nominal tidak valid, dan tidak adanya saldo kas akhir. |

## 2. Pemetaan 4 Seri Data

Seluruh pemetaan dilakukan oleh `buildCashFlowChartSeries`
(`src/core/engine/cashFlowChart.ts`) per `(periodYear, periodMonth)`:

| Seri | Sumber data | Tanggal acuan |
| --- | --- | --- |
| `cashInRencana` | Rencana Progres Kumulatif — `CashFlowContractMonthDTO.totalCashIn` (tagihan/termin + DP awal). | Bulan rencana progres kontrak. |
| `cashInRealisasi` | Realisasi Progres Kumulatif — `CashFlowContractMonthDTO.realizedCashIn` (neto progres realisasi). | Bulan realisasi progres kontrak. |
| `cashOutRencana` | Baris `PoPaymentTerm` yang belum dibayar (`BELUM_BAYAR`, termasuk draft PO/DP/pelunasan). | `plannedDate` (manual; tanpa fallback MOS). |
| `cashOutRealisasi` | Baris `PoPaymentTerm` berstatus `LUNAS` (DP, pelunasan produksi, dsb.). | `paidDate`; untuk Giro memakai tanggal jatuh tempo/cair. |

Aturan bisnis yang ditegakkan:

- Status pembayaran hanya **dua**: `BELUM_BAYAR` dan `LUNAS`. Hanya `LUNAS`
  yang masuk realisasi; status lain diperlakukan sebagai rencana tanpa
  menambah status baru.
- Cash Out dihitung **per baris termin**, bukan per PO utuh. Contoh: DP
  `LUNAS` masuk `cashOutRealisasi`, sisa pelunasan `BELUM_BAYAR` tetap di
  `cashOutRencana`.
- Semua nominal diproses dengan `decimal.js`; nilai kosong, bukan angka, atau
  non-finite menjadi `0` sehingga tidak ada `NaN`/`null` yang merusak chart.
- Output tidak memiliki saldo kas akhir. Flag `isDeficit` tetap diambil dari
  `isCumulativeDeficit` matriks untuk badge/peringatan defisit.

## 3. Sumber Data Tunggal (Zero Double-Counting)

Grafik **tidak menghitung ulang** arus kas. Data grafik dibangun dari DTO yang
sama dengan matriks:

- `cashFlow.contracts[].months[]` — Rencana Cash In per kontrak (`totalCashIn`)
  dan realisasi (`realizationProgress`, `realizedCashIn`) dari
  `MonthlyProgressRealization`.
- `cashFlow.items[].periods[]` — baris termin PO (`termStatus`, `amount`).
  Jadwal MOS legacy tidak lagi diproduksi; data lama sudah dimigrasikan ke
  termin.
- `cashFlow.months[]` — daftar bulan matriks, `totalCashIn`/`totalCashOut`
  sebagai fallback snapshot lama, dan `isCumulativeDeficit`.
- `cashFlow.hasDeficitAlert` — indikator peringatan defisit pada kartu grafik.

Karena memakai `getProjectCashFlow()` / `computeProjectCashFlow()` yang juga
mengisi matriks, grafik otomatis ikut berubah saat pengguna menyimpan progres,
menandai pembayaran PO, atau melakukan `router.refresh()`. Rekonsiliasi
`CQ = 0` tetap dihitung di lapisan service, bukan di grafik.

### Live Workspace

- **Cash In – Rencana**: tagihan/termin dari Rencana Progres Kumulatif.
- **Cash In – Realisasi**: dari Realisasi Progres Kumulatif
  (`MonthlyProgressRealization`), memakai rumus yang sama tanpa DP awal.
- **Cash Out – Rencana**: termin `BELUM_BAYAR` (atau baris legacy belum lunas).
- **Cash Out – Realisasi**: termin `LUNAS` (atau baris legacy `isPaid`).
- Badge **Defisit kas** dan `Alert` peringatan tetap muncul dari flag
  `isDeficit`/`hasDeficitAlert`, tanpa menampilkan saldo kas akhir.

### Snapshot Tutup Periode

- Grafik dirender di dalam modal **Lihat** snapshot dengan badge **Snapshot**.
- Snapshot baru membekukan `contracts`, `items`, dan `months` sehingga 4 seri
  dapat ditampilkan persis seperti saat periode ditutup.
- Snapshot lama tanpa `contracts`/`items` tetap dapat digambarkan: rencana
  memakai total bulanan beku (`totalCashIn`/`totalCashOut`) dan realisasi
  bernilai `0` (tidak mengarang angka).
- Perubahan data live **tidak** mengubah grafik snapshot.

### Realisasi Progres Kumulatif

- Diedit pada kartu **Realisasi Progres Kumulatif** tepat di bawah kartu rencana
  (ADMIN/KEUANGAN), dengan layout input yang sama.
- Disimpan ke `MonthlyProgressRealization` melalui action
  `save-realization-progress`; validasi 0–100, tidak duplikat, dan monoton naik
  sama seperti rencana.
- Cash In realisasi per bulan = `deltaRealisasi × nilai kontrak − Pot. DP −
  Retensi` (neto progres). DP awal tidak dihitung lagi karena sudah ada di seri
  rencana.
- Periode yang sudah ditutup (Snapshot) tetap terkunci; perubahan dicatat di
  `ActivityLog` dengan entity `MonthlyProgressRealization`.
- Tabel **Rincian Cash In per Kontrak** memakai kolom `Periode | Rencana % |
  Realisasi % | Deviasi | Uang Rencana | Uang Realisasi | Pot. DP | Retensi |
  Netto | Cash In`. `Deviasi = Realisasi − Rencana`; `Uang Rencana` hanya bruto
  progres rencana, sedangkan kolom uang lainnya dihitung dari realisasi. Kartu
  tabel memakai `xl:col-span-2` agar lebarnya menyamai gabungan dua editor.

### Matriks Cash Flow Bulanan (Realisasi) — Sementara

- Matriks rencana di atasnya diberi badge **Mode: Rencana (Proyeksi)** tanpa
  perubahan logika.
- Kartu realisasi dirender oleh `RealizationMatrix`
  (`src/components/projects/realization-matrix.tsx`) tepat di bawah matriks
  rencana, dengan struktur kolom periode dan gaya visual yang sama.
- **Cash In Realisasi** = `cashFlow.contracts[].months[].realizedCashIn`.
- **Cash Out Realisasi** = baris termin `LUNAS`; baris legacy tanpa termin
  memakai `isPaid`.
- **Nett Cash Flow (Realisasi)** = Total Cash In Realisasi − Total Cash Out
  Realisasi. Tidak ada baris Saldo Kumulatif.
- Komponen terpisah agar mudah dihapus tanpa memengaruhi matriks rencana.

### Grafik Progres Kumulatif

- Grafik kurva-S proyek (`buildProjectProgressChartData` / `buildSnapshotProgressChartData`)
  memakai **satu sumber progres kumulatif** per kontrak (`cumulativeProgress` dari
  `MonthlyProgressPlan`, tertimbang nilai kontrak).
- Tidak ada seri `Realisasi Approved`, status `isApproved`, atau aksi approval
  progres per bulan. Pengguna berwenang mengisi persentase kumulatif 0–100 per bulan
  lalu menekan **Simpan Progres**.
- Penguncian berbasis **Tutup Periode / Snapshot** tetap berlaku untuk periode yang
  sudah ditutup, sesuai aturan snapshot yang sudah ada.

## 4. Tampilan & Format

- Sum bu Y memakai singkatan Rupiah: `M` untuk miliar dan `jt` untuk juta,
  konsisten dengan grafik Portfolio Dashboard.
- Tooltip menampilkan nilai Rupiah penuh via `formatCurrency`.
- Empat batang seri: Cash In Rencana (`#10b981`), Cash In Realisasi (`#6ee7b7`),
  Cash Out Rencana (`#fb7185`), Cash Out Realisasi (`#be123c`).
- Kartu grafik responsif (`ResponsiveContainer`) dan memiliki `role="img"`
  dengan `aria-label` yang menyebut jumlah bulan serta status defisit.

## 5. Pengujian

File: `src/core/engine/__tests__/cashFlowChart.test.ts` dan
`src/components/projects/__tests__/project-cash-flow-chart.test.tsx`

1. Pemetaan 4 seri per periode dari kontrak, termin, dan flag defisit.
2. PO parsial: DP `LUNAS` masuk realisasi, sisa pelunasan `BELUM_BAYAR` masuk rencana.
3. Status termin selain `LUNAS` tetap rencana walau `isPaid` menyesatkan.
4. PO lama tanpa termin tidak lagi menghasilkan baris cash out; data lama
   dimigrasikan ke `PoPaymentTerm`.
5. Snapshot lama tanpa kontrak/item memakai total bulanan; realisasi `0`.
6. Nominal tidak valid menjadi `0`; semua nilai seri `number` finite.
7. Output tidak memiliki `cumulativeBalance`/`closingCashBalance`/`saldoKasAkhir`.
8. Periode tidak valid diabaikan tanpa melempar error.
9. Toggle `Sembunyikan Grafik`/`Tampilkan Grafik` bertipe `button`, mengatur
   `aria-expanded`, dan melepas/memasang grafik dari DOM.
10. Progres: `buildProjectProgressChartData`/`buildSnapshotProgressChartData` hanya
    memiliki `planProgress` dari progres kumulatif tunggal (tanpa `realizedProgress`
    atau `hasApproved`).
11. Realisasi: `Simpan Realisasi` mengirim `save-realization-progress`, memakai
    state realisasi terpisah, menonaktifkan tombol saat proses, dan melepas
    loading di `finally`.
12. Rumus realisasi: delta realisasi, potongan DP, retensi, neto, tanpa DP awal.
13. Tabel Cash In menampilkan kolom Opsi B (`Rencana %`, `Realisasi %`,
    `Deviasi`, `Uang Rencana`, `Uang Realisasi`, `Pot. DP`, `Retensi`, `Netto`,
    `Cash In`).

## 6. Status Verifikasi

### 2026-12-18 (realisasi progres)

| Perintah | Hasil |
| --- | --- |
| `npx prisma db push` + `npx prisma generate` | Sukses; tabel `monthly_progress_realizations` dibuat tanpa mengubah data lama. |
| `npx next typegen` | Sukses. |
| `npx tsc --noEmit` | Lulus, tanpa error. |
| `npx vitest run` | **37 file / 358 test lulus**. |
| `npx next build` | Sukses (exit 0); log `[api-error]` `cookies()` saat prerender route dinamis tetap baseline. |

### 2026-12-18 (4 seri data)

| Perintah | Hasil |
| --- | --- |
| `npx next typegen` | Sukses, tipe route dibuat ulang. |
| `npx tsc --noEmit` | Lulus, tanpa error. |
| `npx vitest run` | **35 file / 344 test lulus** (engine `cashFlowChart` 8 test). |

### 2026-12-16 (implementasi awal)

| Perintah | Hasil |
| --- | --- |
| `npx prisma db push --accept-data-loss` + `npx prisma generate` | Sukses; kolom approval (`isApproved`, `approvedAt`, `approvedById`) dihapus dari `monthly_progress_plans`. |
| `npx tsc --noEmit` | Lulus, tanpa error. |
| `npx vitest run` | **29 file / 281 test lulus**. |
| `npx next build` | Sukses (exit 0). Log `[api-error]` `cookies()` saat prerender route dinamis tetap muncul seperti baseline dan tidak menggagalkan build. |
