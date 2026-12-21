# Termin Pembayaran Fleksibel PO (`PoPaymentTerm`) & Arus Kas Berbasis Tanggal Efektif

Ditambahkan: 2026-12-17 • Diperbarui: 2026-12-21

> **Pembaruan 2026-12-21:** Rencana bayar manual (`PoPaymentTerm`) kini
> satu-satunya sumber jadwal Cash Out. MOS hanya penanda target material dan
> tidak lagi menghitung tanggal approval, PO, DP, giro, atau pelunasan. Setiap
> PO wajib memiliki minimal satu termin. Keterangan lama di dokumen ini yang
> menyebut fallback jadwal MOS, pemecahan DP/Pelunasan otomatis, `dpPercentage`,
> `settlementTermDays`, `productionLeadDays`, atau konfigurasi lead-time proyek
> sudah **tidak berlaku**.

## Ringkasan

Setiap `PurchaseOrderItem` memiliki 1..20 termin pembayaran (`PoPaymentTerm`)
dengan label bebas, persentase **atau** nominal, tanggal rencana bayar manual,
metode (`TRANSFER` / `GIRO` / `CASH`), serta siklus status pembayaran
(`BELUM_BAYAR` → `GIRO_BEREDAR` → `LUNAS`).

- Rencana bayar adalah sumber tunggal Cash Out untuk Cash Flow, Finance, dan
  pengingat jatuh tempo.
- `SUM(amount)` setiap PO direkonsiliasi sama dengan `poValue` (CQ = 0).
- Jadwal `CashOutSchedule` lama dimigrasikan ke termin melalui
  `scripts/migrate-cash-out-to-terms.ts`; tabelnya dipertahankan sebagai arsip.
- Editor termin tersedia langsung saat membuat PO maupun mengubah PO.
- Tanggal rencana bayar diisi manual sesuai kesepakatan supplier; tidak ada
  prefill atau interpolasi dari MOS.

## Skema (`prisma/schema.prisma`)

### Enum baru

| Enum | Nilai |
| --- | --- |
| `PoPaymentMethod` | `TRANSFER`, `GIRO`, `CASH` |
| `PoPaymentTermStatus` | `BELUM_BAYAR`, `GIRO_BEREDAR`, `LUNAS` |

Enum lama `PaymentType` (`DP` / `PELUNASAN`) tidak berubah.

### Model `PoPaymentTerm`

| Field | Tipe | Keterangan |
| --- | --- | --- |
| `id` | `String @id` | CUID |
| `purchaseOrderItemId` | `String` | FK cascade ke `PurchaseOrderItem` |
| `sortOrder` | `Int @default(0)` | Urutan tampilan |
| `label` | `String` | Bebas, mis. `DP`, `Pelunasan Produksi`, `On Site / MOS`, `CBD` |
| `percentage` | `Decimal? @db.Decimal(7,4)` | Opsional 0–100; bila diisi, `amount` diturunkan dari persentase |
| `amount` | `Decimal @db.Decimal(18,2)` | Nominal kanonik hasil resolusi/rekonsiliasi |
| `plannedDate` | `DateTime? @db.Date` | Rencana bayar untuk proyeksi sebelum lunas |
| `paymentMethod` | `PoPaymentMethod @default(TRANSFER)` | Metode pembayaran |
| `status` | `PoPaymentTermStatus @default(BELUM_BAYAR)` | Status siklus hidup |
| `giroNumber` | `String?` | Wajib saat `GIRO_BEREDAR` |
| `giroDueDate` | `DateTime? @db.Date` | Tanggal jatuh tempo/cair giro, wajib saat `GIRO_BEREDAR` |
| `paidDate` | `DateTime? @db.Date` | Tanggal efektif uang keluar (transfer/tunai/cair giro) |
| `notes` | `String?` | Catatan opsional (≤ 300 karakter) |
| `createdAt`, `updatedAt` | `DateTime` | Timestamp |

Index: `(purchaseOrderItemId, sortOrder)`, `status`, `plannedDate`,
`giroDueDate`. Relasi balik `PurchaseOrderItem.paymentTerms` ditambahkan.

Sinkronisasi database: `npx prisma generate` lalu
`npx prisma db push` (perubahan schema 2026-12-21 bersifat destruktif dan
memerlukan `--accept-data-loss`).

Migrasi jadwal lama: `npm run db:migrate:cashout-to-terms` (dry-run) lalu
`npm run db:migrate:cashout-to-terms -- --apply`. Script hanya memproses PO tanpa
termin, melewati PO dengan selisih nominal, dan tidak menghapus
`CashOutSchedule`.

## Engine Murni (`src/core/engine/`)

Modul `paymentTerms.ts` (diekspor dari `index.ts`) tidak mengimpor React, Next,
Prisma, maupun I/O (`purity.test.ts` menjaga aturan ini):

- `resolvePaymentTerms(poValue, terms)` — menentukan `amount` tiap termin:
  nominal eksplisit dipakai bila ada, selain itu
  `percentage × poValue` (dibulatkan ke 2 desimal).
- `reconcilePaymentTerms(poValue, terms)` — menyerap selisih pembulatan ke
  termin **terakhir** agar `SUM(terms.amount) === poValue` persis
  (rekonsiliasi zero-tolerance `CQ = 0`). Gagal (`RangeError`) bila termin
  terakhir menjadi negatif.
- `buildReconciledPaymentTerms(poValue, terms)` — gabungan resolve + reconcile.
- `effectiveCashOutDate(term)` — tanggal efektif kas keluar:
  - `BELUM_BAYAR` → `plannedDate` (tanpa fallback MOS).
  - `LUNAS` + `TRANSFER`/`CASH` → `paidDate`.
  - `GIRO_BEREDAR` → `giroDueDate` (bulan cair giro, **bukan** tanggal serah giro).
  - `LUNAS` + `GIRO` → `paidDate`, fallback `giroDueDate`.
- `paymentTermDueDate(term)` — jatuh tempo tampilan: `paidDate ?? giroDueDate ??
  plannedDate` saat lunas, selain `effectiveCashOutDate`.
- `resolvePoCashOutView(...)` — selalu mengembalikan baris termin
  (`source: 'TERM'`) dari `PoPaymentTerm`; tidak ada lagi fallback
  `CashOutSchedule`.
- `aggregatePoCashOutRows`, `summarizePaymentTerms`, `formatDateOnly` —
  agregasi bantu dengan `decimal.js` dan `date-fns`.

`financePo.ts` diperluas dengan medan giro (`giroOutstandingAmount`,
`nextDueLabel`, `totalGiroOutstanding`, `giroOutstandingCount`),
`summarizeFinancePoTermKpis`, dan `compareFinancePoTermRows`. Seluruh kalkulasi
nominal/persentase memakai `decimal.js`; tanggal diproses dengan `date-fns` dan
dibaca sebagai tanggal kalender `YYYY-MM-DD` (WIB) agar kolom `@db.Date` tidak
bergeser zona waktu.

## Layanan Server

- `src/server/services/paymentTermService.ts`
  - `mapPaymentTermDto` — serialisasi termin (string desimal & tanggal).
  - `isPaymentTermLocked` — termin `LUNAS` yang tanggal efektifnya (`paidDate`,
    fallback `giroDueDate`, fallback `plannedDate`) berada pada periode yang
    sudah ditutup (Snapshot).
  - `replacePoPaymentTerms(userId, projectId, poId, input)` — mengganti seluruh
    termin satu PO (khusus `ADMIN`/`PURCHASING`), menolak daftar kosong,
    merekonsiliasi `CQ = 0`, mempertahankan status pembayaran/giro termin lama
    yang masih ada, dan menolak perubahan/penghapusan termin terkunci (HTTP
    409). Setiap mutasi dicatat ke `ActivityLog`.
  - `transitionPaymentTerm(userId, termId, input)` — aksi transisi status
    (khusus `ADMIN`/`KEUANGAN`), dicatat ke `ActivityLog`.
    - `bayar` (`TRANSFER`/`CASH`) → `LUNAS` + `paidDate` (default hari ini WIB);
      ditolak `409` bila metode termin `GIRO` (gunakan `serahkan-giro`).
    - `serahkan-giro` → `GIRO_BEREDAR` + `giroNumber` + `giroDueDate`;
      ditolak `409` bila metode termin bukan `GIRO`.
    - `cairkan-giro` → `LUNAS` + `paidDate` (default `giroDueDate`).
    - `batalkan` → `BELUM_BAYAR` (menghapus data giro & tanggal bayar; metode
      `GIRO` dikembalikan ke `TRANSFER`).
  - `listPurchaseOrderPaymentTerms` — daftar termin PO (akses baca proyek).
  - `buildTermPreview` — pratinjau nominal termin.
- `src/server/services/cashFlowService.ts` — memakai `resolvePoCashOutView`
  untuk baris Cash Out, rekonsiliasi item, dan periode; DTO periode memuat
  metadata termin (`termId`, `label`, `paymentMethod`, `termStatus`).
- `src/server/services/procurementService.ts` — DTO PO memuat `paymentTerms`
  dan `hasPaymentTerms`; pembuatan PO menerima termin awal dan menyimpannya
  dalam transaksi yang sama; perubahan `poValue` lewat PATCH PO ditolak selama PO
  memiliki termin (sesuaikan nominal termin terlebih dahulu). Tidak ada lagi
  pembuatan jadwal MOS atau regenerasi milestone.
- `src/server/services/financePoService.ts` — kumpulan data lintas proyek untuk
  mode `po` dan `termin`, filter, KPI, serta scoping `ProjectMember` untuk role
  non-global.

### Aturan Penguncian Snapshot

Periode yang ditutup (`PeriodSnapshot`) tetap mengunci transaksi:

- Termin `LUNAS` dengan tanggal efektif pada periode tertutup tidak dapat
  diubah/dihapus dan tidak dapat dibatalkan (`409`, `LOCKED_PERIOD_MESSAGE`).
- Aksi yang menetapkan `paidDate` atau `giroDueDate` pada periode tertutup
  ditolak `409`.
- Menghapus seluruh termin yang mencakup termin terkunci ditolak `409`.

## Validasi (`zod`)

- `replacePoPaymentTermsSchema` (`src/server/validation/procurement.ts`) —
  array **minimal 1** dan maks. 20 termin; tiap termin wajib `label` (1–80),
  `percentage` (0–100) **atau** `amount` (bukan keduanya), `paymentMethod`,
  `plannedDate`, `notes` ≤ 300, serta `status`/data giro konsisten. Service
  menolak termin `BELUM_BAYAR` tanpa `plannedDate`.
- `paymentTermActionSchema` — discriminated union aksi `bayar`,
  `serahkan-giro` (wajib `giroNumber` & `giroDueDate`), `cairkan-giro`,
  `batalkan`.
- `financePoQuerySchema` (`src/server/validation/finance.ts`) — `projectId`,
  `vendor`, `status`, `view` (`po`/`termin`), `method`
  (`TRANSFER`/`GIRO`/`CASH`), `dateFrom`, `dateTo`, `q`, `page`, `pageSize`.

## API

| Metode & Rute | Akses | Kegunaan |
| --- | --- | --- |
| `GET /api/finance/po` | `ADMIN`, `DIREKSI`, `PURCHASING`, `KEUANGAN` | Daftar lintas proyek; query `view=po\|termin`, `method`, `dateFrom`, `dateTo`, `status`, `projectId`, `vendor`, `q`, `page`, `pageSize`. Respons: `rows`, `terms`, `view`, `kpis`, `filters`, `pagination`, `today`, `generatedAt`. |
| `GET /api/finance/po/export` | idem | Excel `.xlsx` dua sheet (ringkasan Per PO + rincian Per Termin) dengan filter sama. |
| `PATCH /api/finance/po/terms/[termId]` | `ADMIN`, `KEUANGAN` | Aksi termin `bayar` / `serahkan-giro` / `cairkan-giro` / `batalkan`. |
| `GET /api/projects/[id]/procurement/[poId]/terms` | Role proyek (baca) | Daftar termin satu PO. |
| `PUT /api/projects/[id]/procurement/[poId]/terms` | `ADMIN`, `PURCHASING` | Ganti seluruh termin satu PO (minimal 1 termin). |

Semua route handler memakai `toErrorResponse(error, { route, method, userId })`
dan mutasi tercatat di `ActivityLog`.

## RBAC Field-Level (`src/server/rbac/constants.ts`)

- Entity `PoPaymentTerm`: baca untuk role yang punya akses proyek;
  tulis (`replacePoPaymentTerms`) hanya `ADMIN` dan `PURCHASING`.
  `amount` adalah field sah entity ini (bukan `SYSTEM_MANAGED_FIELDS` global),
  sehingga termin berbasis nominal dapat disimpan; `CashOutSchedule` tetap
  menolak `amount` karena hanya mengizinkan `isPaid`.
- Transisi status/pembayaran (`transitionPaymentTerm`) hanya `ADMIN` dan
  `KEUANGAN` pada proyek yang ditugaskan (`ProjectMember`); role lain mendapat
  `403 Forbidden`.
- `DIREKSI` tetap read-only (termasuk Export Excel).

## UI

- **`/finance/po`** (`src/components/finance/finance-po-view.tsx`,
  `finance-po-action-dialog.tsx`, `src/app/finance/po/page.tsx`):
  - Toggle mode **Per PO** / **Per Termin** (default Per PO).
  - 5 KPI: Total Nilai PO Aktif, Total Sudah Dibayar, **Giro Beredar**,
    Sisa Hutang, Tagihan Jatuh Tempo/Overdue.
  - Filter proyek, vendor, status (mengikuti mode), metode pembayaran,
    rentang tanggal efektif, pencarian, reset, dan paginasi.
  - Tabel Per PO memuat kolom Giro Beredar dan badge jumlah termin fleksibel;
    tabel Per Termin memuat label, jumlah, tanggal efektif, giro, status
    (termasuk badge Overdue), serta tombol aksi **Bayar** / **Serahkan Giro** /
    **Cairkan Giro** / **Batalkan** hanya untuk `ADMIN`/`KEUANGAN`; role lain
    melihat "Hanya lihat". Tombol mengikuti metode termin (`availableTermActions`):
    metode `GIRO` hanya menampilkan **Serahkan Giro** pada status `BELUM_BAYAR`,
    metode `TRANSFER`/`CASH` hanya menampilkan **Bayar**. Termin terkunci
    menampilkan badge **Terkunci**.
  - Dialog aksi memakai `Button` `type="button"`/`type="submit"`, spinner +
    guard klik ganda, toast sukses/gagal, `Alert` error di dalam modal tanpa
    menutup modal, dan memuat ulang data setelah sukses. Tombol Export Excel
    selalu mengunduh dua sheet (`F2M_Termin_…xlsx` saat mode Per Termin,
    `F2M_Semua_PO_…xlsx` saat mode Per PO).
- **Editor Termin PO** (`src/components/projects/po-payment-terms-editor.tsx`)
  terintegrasi di `purchase-order-dialog.tsx` untuk PO yang sudah tersimpan
  (khusus `ADMIN`/`PURCHASING`): tambah/hapus baris, pilih dasar persentase atau
  nominal, tanggal rencana manual, metode, catatan, dan **Simpan Termin**.
  Tombol **Hapus Semua Termin** dihilangkan karena PO wajib memiliki minimal
  satu termin. Kontrol **Bagi 100% menjadi N termin** (2–10) + **Bagi Rata**
  hanya membagi persentase; tanggal tetap diisi manual. Saat membuat PO baru,
  editor draft yang sama tampil di form awal dan dikirim bersama PO.
  Status pembayaran/giro dikelola KEUANGAN/ADMIN di halaman Semua PO.
- **Tab Pengadaan** (`procurement-tab.tsx`) menampilkan badge jumlah termin
  fleksibel per PO dan hirarki **PO → baris termin** (chevron buka/tutup,
  default terbuka). Baris termin memuat label, persentase, nominal, rencana
  bayar, metode, status, giro, tanggal bayar, dan catatan (`po-tree.tsx`:
  `flattenPoTermRows`, `PoTermToggleCell`).
- **Split PO hierarkis dihapus (2026-12-19):** termin fleksibel adalah
  mekanisme utama untuk pembayaran bertahap; kolom `parentId`/`splitOrder`,
  service, API `/split` per PO, dialog, dan badge PO induk/turunan dihapus.
  Endpoint split level item anggaran (`POST /api/projects/[id]/procurement/split`)
  tetap tersedia di backend karena merupakan mekanisme berbeda (1 PB → banyak
  PO sejajar).
- **Tab Cash Flow** (`cash-flow-tab.tsx`) menampilkan baris termin dengan
  label/metode/status serta tombol aksi pembayaran untuk `ADMIN`/`KEUANGAN`
  (**Bayar Termin**, **Serahkan Giro**, **Cairkan Giro**, **Batalkan Status
  Pembayaran**) melalui dialog bersama `FinancePoActionDialog`
  (`PATCH /api/finance/po/terms/[termId]`). MOS ditampilkan hanya sebagai info
  penanda. Aksi legacy `set-paid` pada `CashOutSchedule` sudah dihapus. Termin
  terkunci Snapshot tidak menampilkan aksi. DTO periode memuat
  `giroNumber`/`giroDueDate` agar dialog memiliki konteks giro.

## Pengujian

- `src/core/engine/__tests__/paymentTerms.test.ts` (12 test) — resolusi,
  rekonsiliasi `CQ = 0`, tanggal efektif (termasuk giro beredar), view termin,
  agregasi, format tanggal.
- `src/core/engine/__tests__/financePo.test.ts` — KPI giro dan urutan baris
  termin.
- `src/server/__tests__/financePoValidation.test.ts` — filter view/metode/
  tanggal, skema penggantian termin, aksi termin.
- `src/components/finance/__tests__/finance-po-view.test.tsx` — KPI, toggle
  Per Termin, visibilitas aksi per role dan per metode (`TRANSFER` → Bayar,
  `GIRO` → Serahkan Giro), export Excel, empty state.
- `src/components/finance/__tests__/finance-po-action-dialog.test.ts` —
  pemetaan aksi per status dan metode termin.

## Catatan & Tindak Lanjut

- `src/server/services/reminderService.ts` sengaja tidak diubah pada iterasi
  ini: pengingat jatuh tempo 2 mingguan masih memindai `CashOutSchedule`.
  Tindak lanjut: perluas pemindaian ke `PoPaymentTerm` berstatus `BELUM_BAYAR` /
  `GIRO_BEREDAR` agar pengingat mencakup termin fleksibel.
- Kunci unik anti-duplikasi notifikasi saat ini `(userId, purchaseOrderId,
  installmentType, overdueCycle)`; penyesuaian diperlukan bila reminder
  diperluas ke termin.

## Status verifikasi 2026-12-17

- `npx prisma validate` & `npx prisma generate` sukses; `npx prisma db push`
  menyinkronkan tabel `po_payment_terms` tanpa kehilangan data.
- `npx tsc --noEmit` lulus.
- `npx vitest run` 34 file / 334 test lulus.
- `npx next build` sukses.
