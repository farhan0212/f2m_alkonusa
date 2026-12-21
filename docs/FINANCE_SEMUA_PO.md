# Finance → Semua PO (Lintas Proyek) & Sidebar Navigasi

Ditambahkan: 2026-12-17

## Ringkasan

Halaman `/finance/po` menampilkan seluruh `PurchaseOrderItem` lintas proyek
beserta nilai, pembayaran, giro beredar, sisa hutang, dan jatuh tempo dalam
mode **Per PO** dan **Per Termin**, lengkap dengan aksi pembayaran termin
(khusus `ADMIN`/`KEUANGAN`). Navigasi aplikasi berada di **Sidebar** dengan dua
grup: **F2M** (menu lama) dan **Finance** (menu baru **Semua PO**).

Sejak 2026-12-17 halaman ini juga mendukung termin pembayaran fleksibel
(`PoPaymentTerm`) — lihat `docs/PO_PAYMENT_TERMS.md`.

URL lama **tidak berubah**: `/`, `/projects/[id]`, `/admin/users`,
`/admin/activity-logs`, dan `/login` tetap di alamat aslinya.

## Sidebar

- `src/lib/app-navigation.ts` — konfigurasi menu murni dan fungsi
  `visibleNavigationFor(role)` + `isNavItemActive(href, pathname)`.
- `src/components/layout/sidebar.tsx` — komponen klien:
  - Desktop: panel kiri `sticky`, tombol **Ciutkan/Perluas sidebar**
    (`aria-expanded`, `aria-controls="sidebar-nav"`); preferensi disimpan di
    `localStorage` kunci `f2m.sidebar.collapsed`. Saat diciutkan hanya ikon yang
    tampil (nama aksesibel via `aria-label`), sehingga tabel lebar mendapat ruang.
  - Mobile: drawer off-canvas dari tombol **Menu Navigasi**, ditutup lewat
    backdrop, tombol X, tombol `Escape`, atau saat rute berubah.
- `src/components/layout/app-shell.tsx` menyusun `AppHeader` + `Sidebar` +
  konten; `AppHeader` kini hanya berisi identitas pengguna, notifikasi, ganti
  password, dan logout.

### Matriks akses menu

| Menu | ADMIN | DIREKSI | PIC_PROYEK | PM_PROYEK | PURCHASING | KEUANGAN |
| --- | --- | --- | --- | --- | --- | --- |
| Portfolio Eksekutif (`/`) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Kelola Anggota (`/admin/users`) | ✅ | – | – | – | – | – |
| Activity Log (`/admin/activity-logs`) | ✅ | – | – | – | – | – |
| Semua PO (`/finance/po`) | ✅ | ✅ | – | – | ✅ | ✅ |

Penyembunyian menu **bukan** pengaman tunggal: halaman dan API menolak role di
luar daftar tersebut (`403 Forbidden`).

## Halaman & API

- Halaman: `src/app/finance/po/page.tsx` (`requireAuth`, cek role, data awal
  server-side, `AppShell` + `FinancePoView` dengan `userRole`).
- `GET /api/finance/po` — filter `projectId`, `vendor`, `status`, `view`
  (`po`/`termin`), `method`, `dateFrom`, `dateTo`, `q`, `page`, `pageSize`
  (validasi `financePoQuerySchema`).
- `GET /api/finance/po/export` — laporan Excel `.xlsx` dua sheet (ringkasan Per
  PO + rincian Per Termin) dengan filter sama.
- `PATCH /api/finance/po/terms/[termId]` — aksi termin fleksibel `bayar`,
  `serahkan-giro`, `cairkan-giro`, `batalkan` (khusus `ADMIN`/`KEUANGAN`).
- `GET/PUT /api/projects/[id]/procurement/[poId]/terms` — baca/ganti termin
  satu PO (tulis khusus `ADMIN`/`PURCHASING`).
- Service: `src/server/services/financePoService.ts`,
  `src/server/services/paymentTermService.ts`; ekspor:
  `src/server/export/financePoExcelExporter.ts`.
- Kalkulasi murni: `src/core/engine/financePo.ts` + `paymentTerms.ts`
  (`summarizeFinancePo`, `summarizeFinancePoKpis`, `summarizeFinancePoTermKpis`,
  `resolvePoCashOutView`, `effectiveCashOutDate`).

### Scoping data

`ADMIN`/`DIREKSI` melihat seluruh proyek. Role lain hanya melihat PO dari proyek
tempat ia terdaftar sebagai `ProjectMember`.

### Kolom tabel mode Per PO (sumber data)

| Kolom | Sumber |
| --- | --- |
| No PO | `PurchaseOrderItem.poNumber` (fallback badge Forecast) + badge jumlah termin |
| Proyek | `Project.code` + `Project.name` via `MaterialBudgetItem.project` |
| Vendor | `PurchaseOrderItem.supplierName` (+ `brand` sub-teks) |
| Total Nilai | `PurchaseOrderItem.poValue` |
| Sudah Dibayar | Akumulasi termin lunas dari `PoPaymentTerm` |
| Giro Beredar | Akumulasi termin `GIRO_BEREDAR` (belum cair) |
| Sisa | Nilai PO − Sudah Dibayar (tidak negatif) |
| Jatuh Tempo | Tanggal efektif/jatuh tempo terdekat yang belum dibayar (+ label termin) |
| Status | Turunan: `Forecast`, `Lunas`, `Overdue`, `Jatuh Tempo`, `Dibayar Sebagian`, `Belum Dibayar` |

Mode **Per Termin** menampilkan setiap termin rencana bayar (label, nominal,
tanggal efektif, nomor/tanggal cair giro, status `Belum Bayar` / `Giro Beredar`
/ `Lunas` / `Overdue`, terkunci); kolom **Aksi** hanya menampilkan tombol
transisi untuk `ADMIN`/`KEUANGAN`.

### KPI (5 kartu)

1. **Total Nilai PO Aktif** — `SUM(poValue)` PO resmi (non-forecast).
2. **Total Sudah Dibayar** — akumulasi termin berstatus lunas.
3. **Giro Beredar** — akumulasi termin `GIRO_BEREDAR` yang menunggu cair.
4. **Sisa Hutang** — nilai PO aktif dikurangi pembayaran.
5. **Tagihan Jatuh Tempo/Overdue** — nominal termin belum dibayar dengan jatuh
   tempo ≤ 14 hari (termasuk yang sudah lewat), dihitung dalam WIB.

PO `isForecast = true` tetap tampil di tabel tetapi tidak dihitung di KPI.
Proyek berstatus `ARSIP` juga dikecualikan dari KPI. Seluruh agregasi memakai
`decimal.js`; tanggal memakai `date-fns` dan kolom `@db.Date` dibaca sebagai
`YYYY-MM-DD` agar tidak bergeser zona waktu.

### Aksi termin & RBAC

Tombol **Bayar**, **Serahkan Giro**, **Cairkan Giro**, dan **Batalkan** hanya
dirender untuk `ADMIN`/`KEUANGAN` dan ditegakkan ulang di backend
(`PATCH /api/finance/po/terms/[termId]`); role lain hanya melihat status.
Termin `LUNAS` pada periode Snapshot tertutup ditolak `409`. Rincian alur dan
aturan tanggal efektif ada di `docs/PO_PAYMENT_TERMS.md`.

## Pengujian

- `src/core/engine/__tests__/financePo.test.ts` — status, sisa, KPI, giro, urutan.
- `src/core/engine/__tests__/paymentTerms.test.ts` — resolusi/rekonsiliasi
  termin dan tanggal efektif.
- `src/components/layout/__tests__/sidebar.test.tsx` & `rbac-navigation.test.tsx`
  — grup menu, RBAC, collapse, drawer, item aktif.
- `src/components/finance/__tests__/finance-po-view.test.tsx` — KPI, filter,
  toggle Per Termin, aksi per role, export (sukses/gagal), empty state.
- `src/server/__tests__/financePoValidation.test.ts` — skema filter, termin,
  dan aksi termin.

## Status verifikasi 2026-12-17

- `npx tsc --noEmit` lulus.
- `npx vitest run` 34 file / 334 test lulus.
- `npx next build` sukses.
