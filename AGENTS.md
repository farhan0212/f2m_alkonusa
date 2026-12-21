# AGENTS.md — F2M Schedule MOS & Project Cash Flow Management

## Output Style (Caveman Hybrid)

- **Mode `plan` (diskusi & rencana):** Gunakan bahasa normal, jelas, dan lengkap. Jelaskan _trade-off_ dan _edge-case_. Jangan pakai kompresi caveman.
- **Mode `build` (eksekusi kode & debugging):** Gunakan gaya caveman untuk balasan chat/laporan status:
  - Langsung ke inti: `[file/aksi] -> [hasil]`.
  - Hapus sapaan, basa-basi, dan penutup.
  - Pertahankan kode, path file, command terminal, angka, dan pesan error 100% _verbatim_ (jangan disingkat/diubah).
  - Jangan hapus kata negasi (_tidak, jangan, bukan, hanya_) atau peringatan keamanan.
- **Dokumentasi (`.md`, README, API docs, komentar panjang):** Selalu gunakan bahasa normal yang rapi dan nyaman dibaca manusia. Jangan pernah menerapkan gaya caveman ke dalam isi file dokumentasi.

Anda adalah Senior Full-Stack Engineer & Financial Systems Architect yang sedang membangun aplikasi web enterprise untuk menggantikan sistem manajemen proyek & arus kas berbasis Excel (`Schedule MOS & Cash Flow`) menjadi aplikasi multi-proyek berbasis database relasional yang presisi, cepat, dan aman.

Sebelum menulis kode apa pun, baca dan patuhi seluruh spesifikasi teknis di `docs/DOKUMENTASI_DAN_BLUEPRINT_F2M_MOS_CASHFLOW.md` serta skema di `prisma/schema.prisma`.

---

## 1. Stack Teknologi & Standar Kode

- **Framework:** Next.js (App Router) dengan TypeScript (`strict: true`).
- **Database & ORM:** PostgreSQL + Prisma ORM v6 (`prisma/schema.prisma`).
- **Presisi Keuangan:** WAJIB menggunakan `decimal.js` untuk **semua** kalkulasi nominal uang (Rupiah), persentase (DP, Retensi, Progress), dan rekonsiliasi saldo. **DILARANG KERAS** menggunakan tipe `number` / `float` JavaScript untuk penjumlahan, pengurangan, pembagian termin, atau agregasi laporan keuangan.
- **Manipulasi Tanggal:** WAJIB menggunakan `date-fns` (`subDays`, `addDays`, `getYear`, `getMonth`, `parseISO`, `format`). **DILARANG** melakukan manipulasi string nama bulan (seperti `"JAN"`, `"FEB"`) untuk mencocokkan kolom laporan; gunakan pasangan integer `periodYear` (mis. `2026`) dan `periodMonth` (`1`–`12`).
- **Validasi Input:** Gunakan `zod` untuk memvalidasi semua payload API / Server Actions.
- **Unit Testing:** Gunakan `vitest` untuk menguji seluruh fungsi murni di `src/core/engine/`.

---

## 2. Arsitektur Folder Wajib

Pisahkan logika bisnis inti dari framework UI dan ORM agar mudah diuji secara terisolasi:

- `src/core/engine/` — **Pure Calculation Engine** (TypeScript murni, DILARANG mengimpor `react`, `next`, atau `@prisma/client` di folder ini).
  - `calendarDate.ts` — Helper tanggal kalender (`parseCalendarDate`, `formatIsoDate`) berbasis `date-fns`.
  - `paymentTerms.ts` — Rencana bayar PO (`PoPaymentTerm`), tanggal efektif kas keluar, rekonsiliasi `CQ = 0`, dan pembacaan Cash Out satu PO.
  - `poSplitter.ts` — Agregasi Multi-PO / Split PO terhadap satu `pbBudgetValue` (tanpa pemecahan DP/Pelunasan).
  - `cashInCalculator.ts` — Kalkulasi `Cash In` bulanan dari delta `cumulativeProgress` kontrak utama & addendum dengan pemotongan proporsional DP dan Retensi, ditambah aliran masuk DP awal.
  - `liquidityEngine.ts` — Agregasi `Total Cash In`, `Total Cash Out`, `Nett Cash Flow`, `Cumulative Cash Balance`, flag `hasDeficitAlert`, dan validator rekonsiliasi `CQ = 0`.
- `src/server/` — Layanan backend, koneksi Prisma (`db.ts`), autentikasi, middleware RBAC, audit logger (`ActivityLog`), dan mutasi database transaksional.
- `src/app/` — Halaman dan komponen UI Next.js App Router.

---

## 3. Aturan Bisnis & Rumus Inti (Wajib Dipatuhi)

1. **Multi-Proyek (`1 Master = 1 Proyek`):**
   - Setiap proyek memiliki identitas, nilai kontrak utama & addendum, divisi pekerjaan (standar A–E), serta rentang bulan cash flow masing-masing.
   - Halaman utama (`/`) menampilkan **Portfolio Executive Dashboard** (gabungan saldo kas, kontrak, dan status proyek aktif) sekaligus daftar proyek untuk masuk ke detail proyek (`/projects/[id]`).

2. **MOS sebagai Penanda & Rencana Bayar Manual:**
   - `PurchaseOrderItem.mosTargetDate` hanya penanda target material siap. MOS **tidak** dipakai untuk menghitung tanggal approval, PO, DP, giro, pelunasan, atau jadwal Cash Out.
   - Rencana bayar diisi manual per PO melalui `PoPaymentTerm` (1..n termin; minimal satu termin per PO). Setiap termin memiliki label, persentase/nominal, tanggal rencana bayar, metode, dan status pembayaran.
   - Nominal termin direkonsiliasi otomatis agar `SUM(amount) = poValue` (CQ = 0); selisih pembulatan diserap ke termin terakhir.
   - Purchasing/Admin mengelola rencana bayar; Keuangan/Admin memverifikasi status pembayaran dan giro. Modul Keuangan hanya membaca rencana bayar sebagai sumber Cash Out.
   - `dpPercentage`, `settlementTermDays`, `productionLeadDays`, kolom milestone PO, dan konfigurasi lead-time proyek **sudah dihapus** dari schema.

3. **Penanganan Multi-PO / Split PO (Zero Double-Counting):**
   - Satu item anggaran (`MaterialBudgetItem` dengan `pbBudgetValue`) dapat dipecah menjadi 1 atau lebih transaksi `PurchaseOrderItem` (berbeda merk, supplier, termin, atau target MOS).
   - Nilai `pbBudgetValue` hanya dihitung **satu kali** di tingkat `MaterialBudgetItem`. Agregasi PO membandingkan `SUM(poValue)` terhadap `pbBudgetValue` (`variance = pbBudgetValue - SUM(poValue)`).
   - Mendukung status `isForecast = true` (estimasi perencanaan) maupun `isForecast = false` (PO resmi bernomor).

4. **Kalkulasi Cash In Kontrak & Addendum:**
   - Penerimaan termin proyek dihitung dari selisih progres kumulatif bulan berjalan dikurangi bulan sebelumnya (`deltaProgress = currentCumulative - prevCumulative`).
   - Nilai bruto termin dipotong secara proporsional oleh persentase **DP** (default `20%`) dan **Retensi** (default `5%`), ditambah penerimaan DP awal pada bulan pembayaran DP kontrak/addendum.

5. **Rekonsiliasi Zero-Tolerance (`CQ = 0`):**
   - Untuk setiap item PO aktif, `SUM(PoPaymentTerm.amount)` HARUS sama persis dengan `PurchaseOrderItem.poValue` (`selisih = 0`). Selisih pembulatan sen/Rupiah wajib diserap ke termin terakhir.

---

## 4. Keamanan, RBAC & Audit Trail

1. **7 Role Sistem (`SystemRole`):**
   - `ADMIN`: Akses penuh ke seluruh proyek, konfigurasi kontrak, manajemen user, dan semua modul.
   - `DIREKSI`: Akses baca (_Read-Only_) ke seluruh proyek di Portfolio Dashboard, grafik arus kas, dan fitur Export Excel (`.xlsx`). Dilarang memodifikasi data (kecuali prosedur darurat buka kembali periode).
   - `PIC_PROYEK`: Tim lapangan (PIC Proyek). Untuk sementara hak aksesnya identik dengan `PM_PROYEK`: hanya mengubah `mosTargetDate` pada item material di proyek yang ditugaskan (`ProjectMember`).
   - `PM_PROYEK`: Tim lapangan (PM Proyek). Untuk sementara identik dengan `PIC_PROYEK`; hak akses masing-masing akan ditetapkan kemudian.
   - `PURCHASING`: Hanya diizinkan mengelola item pengadaan (`brand`, `supplierName`, `poNumber`, `isForecast`, `dpPercentage`, `settlementTermDays`, `productionLeadDays`, `pbBudgetValue`, `poValue`, dan multi-PO) pada proyek yang ditugaskan kepadanya.
   - `KEUANGAN`: Hanya diizinkan mengelola `MonthlyProgressPlan` (Progress Rencana Cash In), verifikasi status pembayaran (`isPaid` pada `CashOutSchedule`), termin PO, tagihan, dan membuat arsip tutup periode (`PeriodSnapshot`) pada proyek yang ditugaskan kepadanya.

2. **Penegakan di Backend (Field-Level Guard):**
   - Validasi hak akses wajib dilakukan di level API / Server Action (bukan hanya menyembunyikan tombol di UI). Tolak modifikasi kolom di luar wewenang role dengan HTTP `403 Forbidden`.
   - Setiap operasi `CREATE`, `UPDATE`, dan `DELETE` pada data proyek, pengadaan, jadwal pembayaran, dan snapshot wajib dicatat ke tabel `ActivityLog` lengkap dengan `userId`, `action`, `entityName`, `entityId`, `oldValue`, dan `newValue`.

---

## 5. Aturan Eksekusi untuk AI Agent

- Jangan mengubah kolom atau relasi di `prisma/schema.prisma` secara sepihak tanpa menjaga kompatibilitas dengan spesifikasi di atas.
- Setiap kali selesai membuat atau mengubah fungsi di `src/core/engine/`, wajib jalankan `npx vitest run` untuk memastikan seluruh unit test lulus sebelum melanjutkan ke tahap berikutnya.
- Gunakan bahasa Indonesia yang baku dan profesional untuk label antarmuka (UI), pesan validasi pengguna, dan nama sheet/kolom laporan Excel.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## 6. Standar UI, Pengujian Komponen & Verifikasi (Diperbarui 2026-12-16)

- **Standar `Button`:** `Button` default `type="button"`; gunakan `type="submit"` hanya pada tombol submit di dalam `<form>`, dan `type="button"` eksplisit pada tombol Batal/Tutup/Salin/aksi non-submit. Saat `loading`, tombol wajib `disabled`, menampilkan spinner, `aria-busy="true"`, menyembunyikan `leadingIcon`, dan mengabaikan klik ganda.
- **Aksi async & umpan balik interaktif (Diperbarui 2026-12-16):** setiap handler wajib memiliki guard anti klik ganda dan melepas state loading di blok `finally`; sukses wajib menampilkan toast sukses spesifik; kegagalan API wajib menampilkan toast error berbahasa Indonesia via `errorMessage(error)` dan, untuk aksi di dalam modal, juga `Alert` error di dalam modal tanpa menutup modal.
- **Toast global:** gunakan `useToast()` dari `@/components/ui/toast` (`ToastProvider` dipasang di `src/app/layout.tsx`). Tone: `success` (hijau, "Berhasil"), `danger` (merah, "Gagal", `role="alert"`), `warning` (kuning, "Perhatian"), `info` (biru, "Informasi"). Auto-dismiss 5–8 detik + tombol **Tutup** manual. Jangan membuat state `notice`/Toast lokal baru.
- **Error API klien:** gunakan `apiRequest()` dari `src/lib/api.ts`; kegagalan jaringan, timeout/abort, respons non-JSON 502/504, dan error 4xx/5xx dinormalisasi menjadi pesan Indonesia yang ramah. `errorMessage()` tidak boleh mengembalikan `undefined`/kode mentah/pesan teknis browser.
- **Error API backend:** setiap route handler wajib memanggil `toErrorResponse(error, { route, method, userId })` (atau handler khusus yang memanggil `logRouteError` dengan konteks sama); dilarang `catch` kosong. Error 5xx dicatat terstruktur via `console.error('[api-error]', ...)`. Struktur respons konsisten `{ error: { code, message, details? } }`; Prisma `P2002 -> 409`, `P2025 -> 404`, `P2003 -> 409`, Zod/TypeError -> `422`, error tak terduga -> `500` dengan pesan generik Indonesia. Rincian audit ada di `docs/AUDIT_ERROR_FEEDBACK.md`.
- **Modal:** effect fokus tidak boleh bergantung pada referensi `onClose` yang tidak stabil (gunakan `onCloseRef`); effect fokus hanya bergantung pada `open`.
- **Field:** `Field` menghubungkan label otomatis ke kontrol langsung (`Input`/`Select`/`Textarea`) melalui `useId`; untuk field dengan beberapa kontrol, berikan `htmlFor`/`id` eksplisit.
- **Tombol Export Excel:** wajib `type="button"`, memakai state loading + guard klik ganda, mengunduh blob via `fetch`, menampilkan toast sukses, dan toast error bila gagal (tanpa mengunci tombol lain).
- **RBAC navigasi:** link **Kelola Anggota** dan **Activity Log** hanya dirender untuk `ADMIN`; role lain tidak melihatnya. Penegakan otorisasi tetap wajib di API/Server Action.
- **Suite pengujian tombol & umpan balik:** lihat `docs/TESTING_BUTTONS_UI.md` dan `docs/AUDIT_ERROR_FEEDBACK.md`. Jalankan `npx vitest run` (semua), `npx vitest run src/components` (komponen jsdom), `npx tsc --noEmit`, dan `npx next build`.
- **Grafik Cash Flow proyek (Ditambahkan 2026-12-16):** gunakan `ProjectCashFlowChartCard` + `buildProjectCashFlowChartData` di `src/components/projects/project-cash-flow-chart.tsx`. Grafik **wajib** diturunkan dari DTO `cashFlow` yang sama dengan matriks (`months`, `items[].periods[].isPaid`, `closedPeriods`, `hasDeficitAlert`) — dilarang menghitung ulang arus kas di klien. Tab Cash Flow menampilkan grafik **Live Workspace** yang dapat disembunyikan (`Sembunyikan/Tampilkan Grafik`, `type="button"`); modal Snapshot menampilkan grafik **Snapshot** dari payload beku. Payload `PeriodSnapshot` baru membekukan `items` dan `closedPeriods`; snapshot lama tetap dirender memakai nilai rencana tanpa mengarang realisasi. Rincian ada di `docs/PROJECT_CASH_FLOW_CHART.md`.
- **Status verifikasi 2026-12-16:** `npx vitest run` 29 file / 278 test lulus; `npx tsc --noEmit` lulus; `npx next build` sukses.
- **Dashboard Portofolio (Diperbarui 2026-12-19):** grid KPI utama tetap 4 kartu (`Total Nilai Kontrak`, `Total Anggaran PB`, `Total Komitmen PO`, `Status Rekonsiliasi`) dengan `xl:grid-cols-4`. **Saldo Kas Akhir** tidak lagi di kartu utama, melainkan di blok **Arus Kas Portofolio** terpisah bersama Cash In dan Cash Out (lihat §17). `closingCashBalance`/`totalCashIn` tetap dipakai tabel daftar proyek dan grafik arus kas portofolio.
- **Status verifikasi 2026-12-19 (terbaru):** `npx tsc --noEmit` lulus; `npx vitest run` 48 file / 437 test lulus; `npx next build` sukses.

### Dokumentasi Wajib (Setelah Selesai Eksekusi)

- Perbarui `AGENTS.md` dan file dokumentasi terkait di folder `docs/` (atau `README.md` jika belum ada) untuk mencatat:
  1. Ringkasan perubahan kode, file yang dimodifikasi/ditambahkan, dan alasan teknisnya.
  2. Aturan terbaru (misalnya aturan RBAC, governance snapshot/tutup periode, standar `Button`, atau cara menjalankan suite unit test `npx vitest run`).
  3. Status verifikasi (`tsc`, `vitest`, dan `next build`) per tanggal pengerjaan.
- Tampilkan ringkasan dokumentasi yang diperbarui di akhir jawaban Anda.

## 7. Pengingat Jatuh Tempo Pembayaran (Ditambahkan 2026-12-16)

- **Tujuan:** notifikasi in-app untuk divisi `KEUANGAN` saat jadwal DP/Pelunasan PO terlambat ≥ 14 hari, berulang setiap 2 minggu; `ADMIN` memantau seluruh notifikasi.
- **Skema:** model `Notification` (`prisma/schema.prisma`) dengan unique `@@unique([userId, purchaseOrderId, installmentType, overdueCycle])` sebagai penjamin anti-duplikasi. Diterapkan via `npx prisma db push` + `npx prisma generate`.
- **Perhitungan (WIB):** `daysOverdue = floor((todayWIB - dueDateWIB) / 86400000)`; `overdueCycle = floor(daysOverdue / 14)` jika `daysOverdue >= 14`, selain itu `0`. Hari 14–27 = siklus 1, 28–41 = siklus 2, dst. Hanya jadwal `isPaid = false` yang dipindai.
- **Penerima:** `ProjectMember` dengan `projectRole = KEUANGAN` atau role global `KEUANGAN`, user aktif. `ADMIN` tidak dibuatkan notifikasi; ia melihat semua lewat mode monitoring.
- **Service:** `src/server/services/reminderService.ts` — `buildOverdueReminderPlan()` (murni, teruji), `dispatchOverduePaymentReminders()` (idempoten, menangani race `P2002`), `listNotifications()`, `markNotificationRead()`, `markAllNotificationsRead()`, `syncRemindersForUser()`, serta `ReminderDeliveryAdapter` untuk Email/WhatsApp di masa depan.
- **Endpoint:** `GET/POST /api/cron/overdue-reminders` (header `x-cron-secret` = `CRON_SECRET`, atau sesi `ADMIN`); `GET /api/notifications`; `PATCH /api/notifications/[id]/read`; `POST /api/notifications/read-all`; `POST /api/notifications/sync` (khusus `KEUANGAN`). Route handler notifikasi wajib memakai `toErrorResponse(error, { route, method, userId })`.
- **Fallback tanpa cron:** `NotificationBell` menjalankan sync maksimal **1x per hari per sesi** (sessionStorage, tanggal WIB) saat `KEUANGAN` membuka aplikasi. Unique constraint tetap menjadi pengaman terakhir.
- **Pengingat tagihan kontrak (H+2):** tagihan yang belum `LUNAS`/belum punya `paidDate` dan sudah lewat jatuh tempo ≥ 2 hari menghasilkan notifikasi `BILLING_DUE` untuk anggota proyek ber-role `PIC_PROYEK`. Dijalankan `dispatchBillingDueReminders()` pada cron yang sama (`/api/cron/overdue-reminders`); unique `[userId, contractBillingId, billingCycle]` menjamin idempoten. Lonceng notifikasi ditampilkan untuk `KEUANGAN`, `ADMIN`, dan `PIC_PROYEK`; ADMIN tetap monitoring read-only.
- **UI:** lonceng di `AppHeader` untuk `KEUANGAN`, `ADMIN`, dan `PIC_PROYEK`; badge `unreadCount`, panel rincian (proyek, PO/termin atau tagihan, jatuh tempo, lama terlambat, nominal), klik item → tandai dibaca + arahkan ke `/projects/[id]` (tagihan ke `?tab=billing`), tombol **Tandai Semua Dibaca**, toast sukses/gagal. `ADMIN` bersifat read-only (tidak mengubah status milik KEUANGAN/PIC).
- **Konfigurasi:** isi `CRON_SECRET` di `.env`/`.env.example`; `docker-compose.yml` meneruskan variabel tersebut ke container `app`. Jadwalkan pukul 08:00 WIB (01:00 UTC) memakai cron Linux/Docker sidecar.
- **Verifikasi 2026-12-16:** `npx tsc --noEmit` lulus; `npx vitest run` 29 file / 278 test lulus; `npx next build` sukses. Rincian: `docs/PAYMENT_REMINDER_NOTIFICATIONS.md`.

## 8. Deployment Docker & Seeder Produksi (Ditambahkan 2026-12-16)

- **Startup container:** `prisma db push --skip-generate` → `node prisma/seed.js` → `exec node server.js`. `db push` dipakai karena `prisma/migrations` belum memuat seluruh model aktual (mis. `notifications`); perintah ini menambah tabel/kolom tanpa menghapus data lama.
- **Versi Prisma:** `prisma` CLI dan `@prisma/client` adalah dependency produksi dari `package-lock.json` yang sama; Dockerfile memakai `./node_modules/.bin/prisma` (bukan `npx` yang bisa mengunduh versi lain).
- **Kompilasi seeder:** stage `builder` menjalankan `esbuild prisma/seed.ts` → `prisma/seed.js` (CJS, bundle engine internal, dependensi runtime eksternal). Hasilnya disalin ke stage `runner`; `tsx` tidak dibutuhkan di produksi. Script lokal: `npm run build:seed`.
- **Mode seeder:** `NODE_ENV=production` hanya `upsert` akun ADMIN awal; mode lain menjalankan seed demo lengkap dan tetap idempoten.
- **Variabel admin:** `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (wajib, minimal 8 karakter), `ADMIN_RESET_PASSWORD` (`true` untuk menimpa password hash saat startup). Lihat `.env.example` dan `docker-compose.yml`.
- **Docker Hub:** `docker build -t <user>/f2m-mos-cashflow:latest .` lalu `docker push ...`; jalankan via `docker compose up -d`.
- **Verifikasi 2026-12-16:** seed produksi 2× sukses (idempoten); seed demo pada schema sementara sukses (CQ = 0); `docker build` sukses dan smoke test container (`db push` + seed admin + server, `GET /login` → 200) sukses; `npx tsc --noEmit` lulus; `npx vitest run` 29 file / 278 test lulus; `npx next build` sukses. Rincian: `docs/DEPLOYMENT.md`.

## 9. Audit Environment Deployment (Ditambahkan 2026-12-16)

- **Rahasia tidak boleh masuk image:** `.env`, `.env.*` (kecuali `.env.example`), `*.pem/key/p12/pfx/jks`, `id_rsa*`, `.npmrc`, `.netrc`, `secrets/`, dan `credentials*` ada di `.gitignore` dan `.dockerignore`.
- **Satu sumber konfigurasi:** salin `.env.example` → `.env` sebelum `docker compose up`. Service `app` memakai `env_file: .env`; `DATABASE_URL` di-override ke service internal `db:5432` tanpa password hardcoded.
- **Validasi fail-fast compose:** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `AUTH_SECRET`, dan `ADMIN_PASSWORD` wajib diisi; compose berhenti dengan pesan jelas bila kosong.
- **Password database:** karena dirangkai ke `DATABASE_URL`, gunakan karakter URL-safe atau percent-encoding pada `POSTGRES_PASSWORD`.
- **Tanpa `NEXT_PUBLIC_*`:** tidak ada env yang di-inline ke bundle client; seluruh konfigurasi dibaca server-side saat runtime.
- **Dokumentasi variabel:** seluruh `process.env.*` aplikasi/seeder tercatat di `.env.example` dan tabel audit `docs/DEPLOYMENT.md` (termasuk `ALLOWED_DEV_ORIGINS` dan `DUMP_FILE` khusus dev).
- **Verifikasi 2026-12-16:** `docker compose --env-file .env.example config` valid; `npx tsc --noEmit` lulus; `npx vitest run` 29 file / 278 test lulus; `npx next build` sukses. Rincian: `docs/DEPLOYMENT.md`.

## 10. Mekanisme Progres Kumulatif Sederhana (Ditambahkan 2026-12-16)

- **Alur awal dipulihkan:** progres kontrak diisi langsung sebagai persentase kumulatif 0–100 per bulan pada panel **Rencana Progres Kumulatif**, lalu klik **Simpan Progres** (`action: 'save-progress'` pada `POST /api/projects/[id]/cashflow`). Tidak ada alur approval/rollback atau penguncian progres per bulan (`isApproved`, `approvedAt`, `approvedById`, `approve-progress`, `approveMonthlyProgress`, `ApproveProgressInput`, tombol `Approve`/`Approve Realisasi`, modal konfirmasi approval, dan seri `Realisasi Approved`).
- **Skema:** `MonthlyProgressPlan` kembali bersih tanpa kolom/relasi approval; relasi balik `User.progressApprovals` dihapus. Sinkronisasi lokal: `npx prisma db push --accept-data-loss` (menghapus kolom approval lama) dan `npx prisma generate`.
- **Penguncian Snapshot tetap berlaku:** progres pada bulan yang periodenya sudah ditutup (Snapshot) tetap terkunci (HTTP 409 `CLOSED_PROGRESS_MESSAGE`), termasuk pelunasan PO yang tercatat ke periode aktif.
- **Rincian Cash In per Kontrak:** tabel kembali menampilkan kolom asli (`Periode`, `Kumulatif`, `Delta`, `BRUTO`, `POT. DP`, `RETENSI`, `NETTO`, `CASH IN`) tanpa kolom `Status Realisasi`/aksi approval.
- **Grafik:** `ProjectProgressChartCard` memakai satu seri `Progres Kumulatif (%)` dari `cumulativeProgress` kontrak tertimbang nilai kontrak (`buildProjectProgressChartData` dan `buildSnapshotProgressChartData`); `buildProjectCashFlowChartData`/`buildSnapshotCashFlowChartData` tetap berfungsi seperti sebelumnya.
- **Verifikasi 2026-12-16:** `npx prisma db push --accept-data-loss` + `npx prisma generate` sukses; `npx tsc --noEmit` lulus; `npx vitest run` 29 file / 281 test lulus; `npx next build` sukses. Rincian: `docs/PROJECT_CASH_FLOW_CHART.md`.

## 11. Sidebar Navigasi (F2M & Finance) dan Halaman Semua PO (Ditambahkan 2026-12-17)

- **Sidebar dua grup:** `src/lib/app-navigation.ts` mendefinisikan grup **F2M** (Portfolio Eksekutif, Kelola Anggota, Activity Log) dan **Finance** (Semua PO → `/finance/po`, Semua Tagihan → `/finance/tagihan`). `visibleNavigationFor(role)` menyaring menu per role; `isNavItemActive` menandai menu aktif (`aria-current="page"`).
- **Komponen:** `src/components/layout/sidebar.tsx` ditampilkan oleh `AppShell`. Di desktop dapat diciutkan (tombol `aria-expanded`/`aria-controls`, preferensi di `localStorage` kunci `f2m.sidebar.collapsed`); di mobile menjadi drawer dengan backdrop, tombol X, `Escape`, dan penutupan otomatis saat rute berubah. `AppHeader` kini hanya berisi identitas pengguna dan aksi utilitas (notifikasi, ganti password, logout).
- **RBAC menu:** Kelola Anggota & Activity Log hanya untuk `ADMIN`; Semua PO untuk `ADMIN`, `DIREKSI`, `KEUANGAN`, `PURCHASING`; Semua Tagihan untuk `ADMIN`, `DIREKSI`, `KEUANGAN`, `PIC_PROYEK`. Penyembunyian menu selalu ditegakkan ulang di halaman/API.
- **Halaman `/finance/po`:** read-only lintas proyek dengan 4 KPI (Total Nilai PO Aktif, Total Sudah Dibayar, Sisa Hutang, Tagihan Jatuh Tempo/Overdue), filter proyek/vendor/status/pencarian, tabel (No PO, Proyek, Vendor, Total Nilai, Sudah Dibayar, Sisa, Jatuh Tempo, Status), link ke workspace proyek, dan Export Excel. Sumber data `PurchaseOrderItem` + `CashOutSchedule`; scoping `ProjectMember` untuk role non-global; tanpa perubahan schema.
- **API:** `GET /api/finance/po` (filter `projectId`, `vendor`, `status`, `q`, `page`, `pageSize`) dan `GET /api/finance/po/export`. Keduanya memakai `toErrorResponse(error, { route, method, userId })`.
- **Kalkulasi murni:** `src/core/engine/financePo.ts` (`summarizeFinancePo`, `summarizeFinancePoKpis`, `compareFinancePoRows`) memakai `decimal.js` + `date-fns`; PO forecast dan proyek `ARSIP` dikecualikan dari KPI.
- **URL lama tidak berubah:** `/`, `/projects/[id]`, `/admin/users`, `/admin/activity-logs`, `/login` tetap di alamat aslinya.
- **Verifikasi 2026-12-17:** `npx tsc --noEmit` lulus; `npx vitest run` 33 file / 310 test lulus; `npx next build` sukses. Rincian: `docs/FINANCE_SEMUA_PO.md`.

## 12. Termin Pembayaran Fleksibel PO & Arus Kas Tanggal Efektif (Ditambahkan 2026-12-17)

- **Skema aditif (`prisma/schema.prisma`):** enum `PoPaymentMethod` (`TRANSFER`, `GIRO`, `CASH`), enum `PoPaymentTermStatus` (`BELUM_BAYAR`, `GIRO_BEREDAR`, `LUNAS`), model `PoPaymentTerm` (`po_payment_terms`) dengan FK cascade ke `PurchaseOrderItem`, `percentage Decimal? @db.Decimal(7,4)`, `amount Decimal @db.Decimal(18,2)`, `plannedDate`, `giroNumber`, `giroDueDate`, `paidDate`, `notes`, index `(purchaseOrderItemId, sortOrder)`, `status`, `plannedDate`, `giroDueDate`. Tabel `CashOutSchedule`/`Notification` dan data lama tidak diubah.
- **Fallback legacy:** PO tanpa termin tetap memakai jadwal DP/Pelunasan MOS (`CashOutSchedule`); bila PO punya termin, `CashOutSchedule` diabaikan (tidak dihapus) dalam Cash Flow/rekonsiliasi/Finance agar tidak hitung ganda. `replacePoPaymentTerms` dengan `terms: []` meregenerasi jadwal MOS legacy.
- **Engine murni (`src/core/engine/paymentTerms.ts`):** `resolvePaymentTerms`, `reconcilePaymentTerms` (selisih pembulatan diserap ke termin terakhir, `SUM(amount) === poValue` / `CQ = 0`), `buildReconciledPaymentTerms`, `effectiveCashOutDate` (`BELUM_BAYAR` → `plannedDate`; `LUNAS` + `TRANSFER`/`CASH` → `paidDate`; `GIRO_BEREDAR` → `giroDueDate` bukan tanggal serah; `LUNAS` + `GIRO` → `paidDate` fallback `giroDueDate`), `paymentTermDueDate`, `resolvePoCashOutView`, `aggregatePoCashOutRows`, `summarizePaymentTerms`. `financePo.ts` diperluas dengan giro beredar, `nextDueLabel`, `summarizeFinancePoTermKpis`, `compareFinancePoTermRows`. Semua nominal/persentase memakai `decimal.js`; tanggal `date-fns`; batas server menormalkan `@db.Date` via `formatDatabaseDate`.
- **Layanan:** `paymentTermService.ts` (`mapPaymentTermDto`, `isPaymentTermLocked`, `replacePoPaymentTerms` [ADMIN/PURCHASING], `transitionPaymentTerm` [ADMIN/KEUANGAN; aksi `bayar`/`serahkan-giro`/`cairkan-giro`/`batalkan`], `listPurchaseOrderPaymentTerms`, `buildTermPreview`); `cashFlowService.ts` memakai `resolvePoCashOutView` dan menambah metadata termin di periode; `procurementService.ts` memuat `paymentTerms`/`hasPaymentTerms`, menolak perubahan `poValue` saat termin aktif, dan melewati PO bertermin pada regenerasi jadwal MOS massal; `financePoService.ts` mendukung dataset mode `po`/`termin` dan filter baru. Mutasi tercatat di `ActivityLog`; termin `LUNAS` pada periode Snapshot tertutup terkunci (`409`).
- **Validasi & API:** `replacePoPaymentTermsSchema` (maks. 20 termin; wajib `label` dan salah satu `percentage`/`amount`), `paymentTermActionSchema`, `financePoQuerySchema` (`view`, `method`, `dateFrom`, `dateTo`, dst.). Route baru: `PATCH /api/finance/po/terms/[termId]`, `GET/PUT /api/projects/[id]/procurement/[poId]/terms`; `GET /api/finance/po` & `/export` menerima filter baru. Semua route memakai `toErrorResponse(error, { route, method, userId })`.
- **RBAC:** entity `PoPaymentTerm` di `src/server/rbac/constants.ts`; tulis termin khusus `ADMIN`/`PURCHASING`; transisi status khusus `ADMIN`/`KEUANGAN`; `DIREKSI` read-only; ditegakkan di backend (403). `amount` adalah field sah `PoPaymentTerm`, jadi **bukan** field sistem global; `CashOutSchedule` tetap menolak `amount` karena `ENTITY_FIELDS`-nya hanya `isPaid`.
- **UI `/finance/po`:** toggle **Per PO** / **Per Termin**, 5 KPI (tambah **Giro Beredar**), filter metode & rentang tanggal efektif, tabel termin dengan aksi (dialog `FinancePoActionDialog` dengan toast/Alert/loading guard), Export Excel dua sheet (`Semua PO Lintas Proyek` + `Termin Pembayaran PO`). `page.tsx` meneruskan `userRole`.
- **Editor termin:** `src/components/projects/po-payment-terms-editor.tsx` terintegrasi di `purchase-order-dialog.tsx` (PO tersimpan, `ADMIN`/`PURCHASING`); `procurement-tab.tsx` menampilkan badge jumlah termin; `cash-flow-tab.tsx` merender baris termin dengan tombol aksi pembayaran (dialog bersama `FinancePoActionDialog`, khusus `ADMIN`/`KEUANGAN`, tanpa `set-paid` legacy untuk baris termin). Baris `CashOutSchedule` legacy tetap memakai tombol **Tandai Lunas**.
- **Aksi pembayaran mengikuti metode termin (Ditambahkan 2026-12-21):** `availableTermActions` (`finance-po-action-dialog.tsx`) menampilkan **Serahkan Giro** hanya untuk termin `BELUM_BAYAR` bermetode `GIRO`, dan **Bayar** hanya untuk metode `TRANSFER`/`CASH` (termasuk `null`). Backend `transitionPaymentTerm` menegakkan aturan yang sama dengan `409`: `serahkan-giro` ditolak bila metode bukan `GIRO`, `bayar` ditolak bila metode `GIRO`. Aksi `batalkan` pada termin giro mengembalikan metode ke `TRANSFER`. Tes UI diperbarui untuk kedua metode; rincian di `docs/PO_PAYMENT_TERMS.md`.
- **Verifikasi 2026-12-21:** `npx tsc --noEmit` lulus; `npx vitest run` 48 file / 438 test lulus; `npx next build` sukses.
- **Tindak lanjut diketahui:** pengingat jatuh tempo (`reminderService.ts`) belum mencakup `PoPaymentTerm`; lihat `docs/PO_PAYMENT_TERMS.md`.
- **Verifikasi 2026-12-17:** `npx prisma generate` + `npx prisma db push --skip-generate` sukses; `npx tsc --noEmit` lulus; `npx vitest run` 34 file / 334 test lulus; `npx next build` sukses. Rincian: `docs/PO_PAYMENT_TERMS.md` dan `docs/FINANCE_SEMUA_PO.md`.

## 13. Pemetaan 4 Seri Data Grafik Cash Flow (Ditambahkan 2026-12-18)

- **Engine murni:** `src/core/engine/cashFlowChart.ts` mengekspor `buildCashFlowChartSeries` beserta tipe `CashFlowChartSeriesInput`/`CashFlowChartSeriesPoint`. Modul ini hanya memakai `decimal.js` + helper periode (tanpa React/Next/Prisma/I/O) dan diekspor lewat `src/core/engine/index.ts`.
- **4 seri output per periode bulanan:** `cashInRencana` (Rencana Progres Kumulatif → `CashFlowContractMonthDTO.totalCashIn`), `cashInRealisasi` (Realisasi Progres Kumulatif → `realizedCashIn`), `cashOutRencana` (baris `PoPaymentTerm` belum dibayar pada `plannedDate`/jadwal MOS), dan `cashOutRealisasi` (baris `PoPaymentTerm` `LUNAS` pada `paidDate`, Giro memakai tanggal jatuh tempo/cair).
- **Status pembayaran:** pemetaan grafik hanya membedakan `LUNAS` (realisasi) dan selainnya (rencana). Enum lama di `prisma/schema.prisma` tidak diubah agar non-destruktif, tetapi logika baru tidak menambah/memakai status baru.
- **Per baris termin:** Cash Out dihitung per baris `PoPaymentTerm`, bukan per PO utuh, sehingga DP `LUNAS` dan sisa pelunasan `BELUM_BAYAR` pada PO yang sama masuk seri berbeda.
- **Fallback legacy:** PO tanpa relasi termin tetap dibaca dari `CashOutSchedule` (`isPaid`); snapshot lama tanpa `contracts`/`items` memakai `totalCashIn`/`totalCashOut` beku dengan realisasi `0` (tidak mengarang angka).
- **Tanpa saldo kas akhir:** `ProjectCashFlowChartPoint` tidak lagi memiliki `cumulativeBalance`; garis saldo kumulatif/titik defisit dihapus dari grafik. Flag `isDeficit` (dari `isCumulativeDeficit`) tetap dipakai untuk badge/Alert defisit.
- **Kontrak realisasi Cash In:** `CashFlowContractMonthDTO.realizedCashIn?: string | null` disiapkan di `cashFlowService.ts` (saat ini `null`). Skema belum punya tabel realisasi progres; isi field ini saat sumbernya tersedia agar grafik otomatis menampilkan realisasi tanpa mengubah engine.
- **Helper UI:** `buildProjectCashFlowChartData` dan `buildSnapshotCashFlowChartData` di `src/components/projects/project-cash-flow-chart.tsx` mendelegasikan pemetaan ke engine dan hanya menambahkan label periode.
- **Verifikasi 2026-12-18:** `npx next typegen` sukses; `npx tsc --noEmit` lulus; `npx vitest run` 35 file / 344 test lulus. Rincian: `docs/PROJECT_CASH_FLOW_CHART.md`.

## 14. Realisasi Progres Kumulatif & Cash In Realisasi (Ditambahkan 2026-12-18)

- **Skema additive:** model `MonthlyProgressRealization` (`monthly_progress_realizations`) dengan `contractId`, `periodYear`, `periodMonth`, `cumulativeProgress Decimal @db.Decimal(7,4)`, unique `[contractId, periodYear, periodMonth]`, FK cascade ke `Contract`; relasi balik `Contract.progressRealizations`. Tabel `MonthlyProgressPlan` tidak diubah. Diterapkan via `npx prisma db push` + `npx prisma generate`.
- **Engine (`src/core/engine/cashInCalculator.ts`):** `calculateContractCashInRealization` memakai rumus yang sama dengan rencana (bruto, potongan DP proporsional, retensi, neto) tetapi **tanpa DP awal** agar DP tidak dihitung dua kali. `calculateProgressAmountMonths` menjadi helper bersama; perilaku `calculateContractCashIn` tidak berubah.
- **Cash In Realisasi:** `deltaRealisasi × nilai kontrak`, dikurangi Pot. DP dan Retensi sesuai rumus Cash In yang ada; `Cash In Realisasi = neto progres` per bulan.
- **DTO (`cashFlowService.ts`):** `CashFlowContractMonthDTO.realizationProgress`, `realizedDeltaProgress`, `realizedGrossProgressAmount`, `realizedDpRecoveryAmount`, `realizedRetentionAmount`, `realizedNetProgressAmount`, dan `realizedCashIn` (wajib); `CashFlowContractDTO.totalRealizedGrossProgress`, `totalRealizedDpRecovery`, `totalRealizedRetention`, `totalRealizedNetProgress`, `totalRealizedCashIn`; serta `CashFlowDTO.totals.totalCashInRealized`, `totalCashOutPlanned`, `totalCashOutRealized`. Bulan kontrak adalah gabungan periode rencana dan realisasi.
- **API:** `POST /api/projects/[id]/cashflow` menerima `action: 'save-realization-progress'` dengan payload `SaveProgressPlansInput` yang sama (`plans`, `replaceMissing`). Action `save-progress` tetap untuk rencana.
- **RBAC:** entity `MonthlyProgressRealization`; ADMIN/KEUANGAN boleh CREATE/UPDATE/DELETE, role lain read-only. Governance periode tertutup (Snapshot) dan `ActivityLog` berlaku sama seperti rencana.
- **UI `cash-flow-tab.tsx`:** dua kartu editor berdampingan — **Rencana Progres Kumulatif** (`progress` / `Simpan Progres`) dan **Realisasi Progres Kumulatif** (`realizationProgress` / `Simpan Realisasi`). Tabel **Rincian Cash In per Kontrak** memakai Opsi B: `Periode`, `Rencana %`, `Realisasi %`, `Deviasi` (`realisasi − rencana`), `Uang Rencana` (bruto rencana tanpa potongan), `Uang Realisasi`, `Pot. DP`, `Retensi`, `Netto`, `Cash In` (semuanya realisasi). Kartu tabel memakai `xl:col-span-2` sehingga lebarnya menyamai gabungan dua editor. Ringkasan memakai 4 tile: Cash In/Cash Out Rencana & Realisasi.
- **Saldo Kas Akhir:** tidak ditampilkan pada grafik Cash Flow, ringkasan tab Cash Flow, KPI workspace proyek, dan ringkasan Snapshot; dashboard portofolio dan export Excel tetap di luar cakupan.
- **Grafik:** `cashInRealisasi` berasal dari `realizedCashIn`; `cashOutRencana`/`cashOutRealisasi` tetap per baris termin (`BELUM_BAYAR` vs `LUNAS`).
- **Matriks realisasi sementara (`realization-matrix.tsx`):** kartu `Matriks Cash Flow Bulanan (Realisasi)` di bawah matriks rencana. Matriks rencana diberi badge **Mode: Rencana (Proyeksi)** tanpa perubahan logika. Cash In realisasi = `contracts[].months[].realizedCashIn`; Cash Out realisasi = baris termin `LUNAS` (fallback legacy `isPaid` bila tanpa termin); Nett = Cash In − Cash Out; tanpa baris Saldo Kumulatif. Komponen terpisah agar mudah dihapus.
- **Verifikasi 2026-12-18:** `npx prisma db push` + `npx prisma generate` sukses; `npx next typegen` sukses; `npx tsc --noEmit` lulus; `npx vitest run` 37 file / 358 test lulus; `npx next build` sukses. Rincian: `docs/PROJECT_CASH_FLOW_CHART.md`.

## 15. Tab Penagihan & Cash In (Ditambahkan 2026-12-18)

- **Tab ke-5:** `billing` pada `project-workspace.tsx` (step 5, label **Penagihan & Cash In**); deep-link `?tab=billing` diterima `src/app/projects/[id]/page.tsx`. Empat tab lama tidak diubah.
- **Skema additive:** enum `BillingMethod` (`PROGRES_BULANAN`/`TERMIN_MILESTONE`) dan `ContractBillingStatus` (`DRAFT`/`DIAJUKAN`/`LUNAS`); `Contract.billingMethod` (default `PROGRES_BULANAN`), `Contract.billingTopDays` (default `30`), `Contract.retentionPeriodMonths` (nullable); model `ContractBilling` (`contract_billings`) dengan `invoiceNumber`, `submittedDate`, `dueDate`, `paidDate`, `amountNetto`, `status`, `notes`. Diterapkan via `npx prisma db push` + `npx prisma generate`.
- **Engine murni (`billingKpi.ts` + `billingMatrix.ts`):** `buildBillingKpi` menghasilkan `unbilledAmount`, `billingRate`, `collectionRate`, `avgDsoDays`, overdue count/amount, ringkasan per kontrak, dan matriks 6 baris (`rencanaTagihan`, `siapTagih`, `diajukan`, `cair`, `unbilledWork`, `outstandingTagihan`). Baris 3 memakai `submittedDate`, baris 4 memakai `paidDate`; `billingMatrix` mendukung `submittedPeriod`/`paidPeriod` opsional. Tidak ada baris Saldo Kumulatif.
- **Service/API:** `billingService.ts` (`listContractBillings`, `createContractBilling`, `markContractBillingPaid`, `deleteContractBilling`) + `POST/GET /api/projects/[id]/billings` dengan action `create-billing`, `mark-billing-paid`, `delete-billing`. `dueDate` default `submittedDate + billingTopDays`; mutasi tercatat di `ActivityLog` entity `ContractBilling`; periode Snapshot tertutup ditolak `409`. Tulis `ADMIN`/`KEUANGAN`, hapus `ADMIN`.
- **RBAC:** entity `ContractBilling`; field penagihan kontrak masuk `Contract`. `dueDate` adalah field sah `ContractBilling`, jadi **bukan** field sistem global; `CashOutSchedule` tetap menolak `dueDate` karena `ENTITY_FIELDS`-nya hanya `isPaid`.
- **UI (`billing-tab.tsx` + `billing-dialogs.tsx`):** 4 KPI mini, grafik Recharts 4 seri, matriks bergaya Matriks Cash Flow, daftar tagihan dengan aksi **Ajukan Tagihan**, **Catat Pembayaran**, dan **Hapus** (ADMIN). `contract-dialog.tsx` mendapat input metode penagihan, TOP, dan periode retensi.
- **Form tagihan:** pemilihan Kontrak + Periode menampilkan **delta realisasi periode** (`kumulatif bulan ini − kumulatif sebelumnya`, bukan kumulatif), sudah ditagih, sisa siap tagih (%) & nominalnya. Input `billedProgressPct` default sisa; `amountNetto` dihitung otomatis dari rumus Cash In yang sama. Non-ADMIN ditolak bila melebihi sisa (ADMIN boleh override) di UI dan service.
- **Hak tagih per periode (Diperbarui 2026-12-19):** helper murni `resolveRealizationDeltaForPeriod` (`billingKpi.ts`) dipakai service `create-billing`; UI memakai `CashFlowContractMonthDTO.realizedDeltaProgress`. `alreadyBilledPctPeriod` = SUM `billedProgressPct` seluruh `ContractBilling` pada kontrak+periode yang sama (semua status); sisa = `max(delta − sudah ditagih, 0)` sehingga tagihan parsial (4% lalu 2% dari delta 6%) tetap sah. Tahun `submittedDate` maksimal ±1 tahun dari `periodYear`; `paidDate` tidak boleh sebelum `submittedDate`. Matriks baris 1–4 tetap per periode, baris 5–6 tetap saldo kumulatif.
- **Verifikasi 2026-12-18:** `npx prisma db push` + `npx prisma generate` sukses; `npx tsc --noEmit` lulus; `npx vitest run` 41 file / 382 test lulus; `npx next build` sukses. Rincian: `docs/BILLING_CASH_IN_TAB.md`.
- **Verifikasi 2026-12-19:** `npx tsc --noEmit` lulus; `npx vitest run` 45 file / 427 test lulus; `npx next build` sukses. Rincian: `docs/BILLING_CASH_IN_TAB.md`.

## 16. Termin Pembayaran sebagai Mekanisme Utama & Penghapusan Split PO Hierarkis (Diperbarui 2026-12-19)

- **Split PO hierarkis (Model A) dihapus** karena tidak dibutuhkan: satu PO kadang harus dibayar beberapa kali (mis. DP bulan ini, 40% bulan depan, 40% bulan berikutnya) dan itu adalah peran termin fleksibel (`PoPaymentTerm`), bukan pemecahan entitas PO. Yang dihapus: kolom `parentId`/`splitOrder` + relasi `PoSplitHierarchy` + index `parentId` pada `PurchaseOrderItem`; engine `validatePoSplitAllocation` dan `prorateTermAmounts`; `splitPoChildrenSchema`; service `splitPurchaseOrderChildren`; route `POST /api/projects/[id]/procurement/[poId]/split`; `split-po-dialog.tsx`; tombol/badge/legenda Split PO; `docs/PO_SPLIT_HIERARCHY.md`.
- **Yang tetap:** fungsi `splitPurchaseOrder` (kalkulator nominal DP/Pelunasan) yang dipakai `cashOutDistributor` dan `cashFlowService`, serta endpoint lama `POST /api/projects/[id]/procurement/split` (level item anggaran, 1 PB → banyak PO sejajar, tanpa UI) karena merupakan mekanisme berbeda.
- **Data aman:** kolom `parent_id` tidak ada pada database aktif dan `splitOrder` hanya berisi nilai default `0`, sehingga `npx prisma db push --accept-data-loss` hanya menghapus kolom tanpa kehilangan data split.
- **Hirarki termin di `po-tree.tsx`:** `flattenPoTermRows` meratakan PO menjadi baris PO + baris termin anak saat PO dibuka; `PoTermToggleCell` menampilkan chevron (`aria-expanded`, default terbuka, bisa ditutup per PO). Baris termin menampilkan label, persentase, nominal, rencana bayar, metode, status, nomor/jatuh tempo giro, tanggal bayar, dan catatan. Badge PO tetap `n termin fleksibel`.
- **Editor termin (`po-payment-terms-editor.tsx`):** aktivasi termin mengisi baris DP sebesar `dpPercentage` + sisa, dengan tanggal prefill dari MOS (`dpDueDate` → `settlementDueDate`). Kontrol **Bagi sisa menjadi N termin** (2–10) + tombol **Bagi Rata** membagi sisa merata (pembulatan ke termin terakhir) dan menginterpolasi tanggal per bulan dari MOS. Tanggal tetap dapat diedit manual.
- **Verifikasi 2026-12-19:** `npx prisma generate` + `npx prisma db push --accept-data-loss` sukses; `npx tsc --noEmit` lulus; `npx vitest run` 42 file / 386 test lulus; `npx next build` sukses.

## 17. Arus Kas Portofolio: Cash In, Cash Out & Saldo Kas Akhir (Ditambahkan 2026-12-19)

- **Ringkasan:** Dashboard Portofolio (`/`) menampilkan blok **Arus Kas Portofolio** berisi 3 KPI (**Cash In**, **Cash Out**, **Saldo Kas Akhir**), grafik 4 seri + 2 garis saldo, matriks bulanan dengan baris total, serta kolom **Cash Out** & saldo realisasi pada tabel Daftar Proyek. Saldo Kas Akhir berada di blok ini, bukan di grid 4 KPI utama.
- **Rumus saldo:** `Nett Proyeksi(t) = Cash In Rencana(t) − (Cash Out Rencana(t) + Cash Out Realisasi(t))`; `Nett Realisasi(t) = Cash In Realisasi(t) − Cash Out Realisasi(t)`; masing-masing diakumulasi dari saldo awal `0`. `Saldo Kas Akhir Proyeksi = Σ Cash In Rencana − Σ Cash Out Total`; `Saldo Kas Akhir Realisasi = Σ Cash In Realisasi − Σ Cash Out Realisasi`. Identitas: `Saldo Proyeksi − Saldo Realisasi = sisa piutang − sisa kewajiban`.
- **Engine murni:** `src/core/engine/portfolioCashFlow.ts` mengekspor `buildPortfolioCashFlowMatrix` (gabung periode lintas proyek, isi bulan kosong, saldo proyeksi/realisasi, flag defisit, total). `cashFlowChart.ts` mengekspor `buildCashFlowSeriesAmounts` (agregasi Decimal 4 seri) yang menjadi sumber tunggal grafik proyek dan agregasi portofolio; `buildCashFlowChartSeries` tetap menjadi wrapper `number` untuk Recharts.
- **DTO:** `PortfolioMonthDTO` menambah `cashInRealized`, `cashOutPlanned`, `cashOutRealized`, `nettCashFlowRealized`, `cumulativeCashBalanceRealized`, `isRealizedDeficit`; `PortfolioProjectSummaryDTO` menambah `totalCashInRealized`, `totalCashOutPlanned`, `totalCashOutRealized`, `closingCashBalanceRealized`; `totals` menambah `totalCashInRealized`, `totalCashOutPlanned`, `totalCashOutRealized`, `nettCashFlowRealized`, `closingCashBalanceRealized`, `undatedCashOut`. Field lama tidak berubah makna.
- **Agregasi server:** `getPortfolioSummary` memanggil `computeProjectCashFlow` per proyek lalu `buildCashFlowSeriesAmounts` + `buildPortfolioCashFlowMatrix`; seluruh nominal `Decimal` sampai konversi string DTO. `undatedCashOut` = total termin seluruh proyek (termasuk tanpa tanggal) − total yang masuk kurva, ditampilkan sebagai catatan.
- **UI:** `portfolio-dashboard.tsx` (KPI + tabel), `portfolio-cash-flow-chart.tsx` (4 batang: Cash In/Cash Out rencana & realisasi; 2 garis: saldo proyeksi & realisasi), `portfolio-cash-flow-matrix.tsx` (matriks + total).
- **Batasan:** DP awal realisasi belum punya tabel pembayaran sendiri sehingga saldo realisasi mengikuti neto progres (tanpa DP awal); termin tanpa tanggal tidak masuk kurva; saldo awal proyek masih 0.
- **Verifikasi 2026-12-19:** `npx tsc --noEmit` lulus; `npx vitest run` 48 file / 437 test lulus; `npx next build` sukses. Rincian: `docs/PORTFOLIO_CASH_FLOW.md`.

## 18. Rencana Bayar Manual sebagai Sumber Tunggal Cash Out & Penghapusan Lead-Time MOS (Ditambahkan 2026-12-21)

- **Ringkasan:** MOS (`PurchaseOrderItem.mosTargetDate`) kini hanya penanda target material. Seluruh perhitungan mundur dari MOS (approval, PO, DP, giro, pelunasan) dan konfigurasi lead-time proyek dihapus. Rencana bayar manual (`PoPaymentTerm`) menjadi satu-satunya sumber jadwal Cash Out. Aturan ini menggantikan ketentuan lead-time/MOS dan fallback jadwal MOS pada §12 dan §16.
- **Schema (destruktif, sudah diterapkan):** `Project.approvalLeadDays`, `poLeadDays`, `dpLeadDays`, `giroLeadDays`; `PurchaseOrderItem.dpPercentage`, `settlementTermDays`, `productionLeadDays`, `maxApprovalDate`, `maxPoDate`, `dpDueDate`, `giroDate`, `settlementDueDate` dihapus. `Notification` mendapat `poPaymentTermId` + unique `[userId, poPaymentTermId, overdueCycle]`. Tabel `CashOutSchedule` dipertahankan sebagai arsip sampai migrasi terverifikasi.
- **Rencana bayar:** setiap PO wajib memiliki minimal satu termin. Editor termin tersedia langsung di form **buat PO** (draft dikirim bersama PO dalam satu transaksi) dan di mode ubah PO. Tanggal rencana bayar diisi manual; tidak ada prefill/interpolasi dari MOS. `PUT .../terms` menolak daftar kosong. `SUM(amount) = poValue` dijaga `buildReconciledPaymentTerms` (CQ = 0).
- **Server:** `procurementService` tidak lagi menghitung milestone atau membuat `CashOutSchedule`; `regenerateProjectCashOut` dan endpoint konfigurasi lead-time dihapus. `paymentTermService` tidak lagi meregenerasi jadwal MOS saat termin dihapus. `cashFlowService`, `financePoService`, dan `reminderService` membaca `PoPaymentTerm` (bukan `CashOutSchedule`). Aksi legacy `set-paid` pada cash flow dihapus.
- **Engine:** `scheduler.ts` dan `cashOutDistributor.ts` dihapus; helper tanggal pindah ke `calendarDate.ts`. `paymentTerms.ts` tidak lagi memiliki fallback ke MOS. `poSplitter.ts` hanya menyisakan agregasi Multi-PO (tanpa pemecahan DP/Pelunasan).
- **Migrasi data:** `scripts/migrate-cash-out-to-terms.ts` (default dry-run, `--apply`) memetakan `CashOutSchedule` ke `PoPaymentTerm` hanya untuk PO tanpa termin, mempertahankan nominal/status lunas/tanggal bayar, dan melewati PO dengan selisih nominal. Script idempoten; jadwal lama tidak dihapus. Perintah: `npm run db:migrate:cashout-to-terms -- --apply`.
- **UI:** form PO tidak lagi menampilkan DP %, termin pelunasan, lead-time produksi, atau milestone; MOS tetap tampil sebagai penanda. Tab pengadaan menampilkan ringkasan rencana bayar (total, dibayar, jumlah termin, jatuh tempo berikutnya). Master proyek tidak lagi memiliki bagian lead-time. Finance hanya menampilkan termin rencana bayar.
- **RBAC:** Purchasing/Admin mengelola PO dan rencana bayar; Keuangan/Admin mengelola status pembayaran/giro; PIC/PM Proyek hanya `mosTargetDate` dan tidak dipaksa mengisi termin saat hanya mengubah MOS.
- **Verifikasi 2026-12-21:** `npx prisma db push --accept-data-loss` + `npx prisma generate` sukses; migrasi data 9 PO / 18 termin (dry-run lalu apply, idempoten); `npx tsc --noEmit` lulus; `npx vitest run` 46 file / 402 test lulus; `npx next build` sukses. Rincian: `docs/PO_PAYMENT_TERMS.md`.

## 19. Ringkasan Arah Proyek di Workspace (Ditambahkan 2026-12-21)

- **Ringkasan:** Empat `KpiCard` statis di atas tab workspace (`project-workspace.tsx`) diganti `ProjectDirectionSummary`: enam tile nilai **Nilai Kontrak**, **Rencana Cash In**, **Realisasi Cash In**, **Rencana Cash Out**, **Realisasi Cash Out**, dan **Progres Kumulatif (%)**, plus baris **Nett Cash Flow**, **Saldo Kas Akhir**, dan badge defisit/tidak defisit.
- **Sumber data:** Hanya `ProjectDetailDTO` dan `CashFlowDTO` yang sudah dikirim ke halaman; tidak ada query, API, atau perubahan schema Prisma.
- **Engine murni:** `src/core/engine/projectDirectionSummary.ts` mengekspor `latestCumulativeProgress`, `calculateWeightedCumulativeProgress`, dan `buildProjectDirectionSummary` (diekspor lewat `index.ts`). Semua nominal uang dan persentase memakai `decimal.js`.
- **Rumus:** Progres kumulatif proyek = rata-rata tertimbang nilai kontrak dari progres terakhir tiap kontrak (kontrak belum diisi = 0%, fallback rata-rata sederhana bila seluruh nilai kontrak nol). Tingkat koleksi = realisasi ÷ rencana Cash In; tingkat pembayaran = realisasi ÷ (rencana + realisasi) Cash Out. Sisa Cash In = rencana − realisasi; sisa Cash Out = termin belum dibayar.
- **Interaksi:** Tombol **Lihat rincian / Tutup rincian** (`aria-expanded`/`aria-controls`) membuka panel di tempat berisi tabel Rekonsiliasi Kas (Rencana/Realisasi/Sisa) dan progres per kontrak; tidak berpindah tab. Progress bar memakai role `progressbar` dengan ARIA.
- **Komponen:** `src/components/projects/project-direction-summary.tsx` dan primitif `src/components/ui/progress-bar.tsx`.
- **Verifikasi 2026-12-21:** `npx tsc --noEmit` lulus; `npx vitest run` 48 file / 417 test lulus; `npx next build` sukses. Rincian: `docs/PROJECT_DIRECTION_SUMMARY.md`.
