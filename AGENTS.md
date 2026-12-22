# AGENTS.md — F2M Schedule MOS & Cash Flow

Peran: Senior Full-Stack Engineer & Financial Systems Architect.
Baca dulu: `docs/DOKUMENTASI_DAN_BLUEPRINT_F2M_MOS_CASHFLOW.md`, `prisma/schema.prisma` (file ini menang jika konflik).

## Gaya

- `plan`: normal, lengkap, sebut trade-off & edge case.
- `build`: caveman `[file/aksi] -> [hasil]`, tanpa basa-basi; kode/path/cmd/angka/error verbatim. Pertahankan negasi & peringatan keamanan.
- Dok & komentar panjang: bahasa normal.

## Stack & Struktur

- Next.js App Router, TS `strict`, PostgreSQL, Prisma v6, `zod`, `vitest`.
- Uang/persen/rekonsiliasi: WAJIB `decimal.js` (dilarang `number`, kecuali Recharts). Tanggal: `date-fns`; periode = `periodYear` + `periodMonth` (1-12).
- `src/core/engine/`: murni (LARANGAN: `react`, `next`, `@prisma/client`).
- `src/server/`: service, `db.ts`, auth, RBAC, audit, transaksi. `src/app/`: UI.
- UI/validasi/Excel: Indonesia baku. Jangan ubah schema sepihak.

## Bisnis

- Proyek: 1 Master = 1 proyek, divisi A-E. `/` = portfolio; `/projects/[id]` = detail.
- PO: 1 `MaterialBudgetItem` -> 1..n `PurchaseOrderItem`. `pbBudgetValue` sekali; `variance = pbBudgetValue - SUM(poValue)`.
- Cash Out (sumber tunggal): `mosTargetDate` hanya label. Wajib >=1 `PoPaymentTerm` (<=20), 1 transaksi. `SUM(amount) === poValue` (selisih bulat di termin akhir); kunci `poValue` saat termin aktif. Efektif: `BELUM_BAYAR`->`plannedDate`, `GIRO_BEREDAR`->`giroDueDate`, `LUNAS`->`paidDate` (fallback `giroDueDate`). `GIRO`: `serahkan-giro` -> `cairkan-giro` (bukan `bayar`); non-giro/`null`: `bayar`; salah -> `409`; `batalkan` giro -> `TRANSFER`. Abaikan `CashOutSchedule` (kecuali snapshot lama).
- Cash In: `delta = kum_ini - kum_lalu`; bruto = `delta * kontrak`; neto = bruto - DP proporsional (20%) - retensi (5%). Plan: neto + DP awal. Realisasi: neto saja. Kumulatif 0-100%, tanpa approval.
- Saldo: awal 0. Proyeksi = In Plan - (Out Plan belum lunas + Realisasi). Realisasi = In Real - Out Real. Abaikan termin tanpa tanggal.
- Snapshot: tutup periode mengunci progres/tagihan/termin `LUNAS` (`409`); render payload lama apa adanya.

## RBAC & Audit

- Tegakkan di API/Server Action (`403`). Non-global: cek `ProjectMember`.
- `ADMIN`: semua + user/anggota/audit/kontrak/hapus tagihan. `DIREKSI`: read-only + export (+ darurat buka periode). `PIC_PROYEK`/`PM_PROYEK`: `mosTargetDate`. `PURCHASING`: pengadaan/PO/termin. `KEUANGAN`: progres/bayar/giro/tagihan/snapshot.
- Mutasi data -> `ActivityLog`. Menu: Anggota & Audit (`ADMIN`), `/finance/po` (`ADMIN,DIREKSI,KEUANGAN,PURCHASING`), `/finance/tagihan` (`ADMIN,DIREKSI,KEUANGAN,PIC_PROYEK`).

## API, UI, Notif, Deploy

- Error: `toErrorResponse` / `logRouteError`, no empty catch. `{ error: { code, message, details? } }`. P2002/P2003->409, P2025->404, Zod/TypeError->422, lain->500 + `console.error('[api-error]')`. Klien: `apiRequest` + `errorMessage`.
- UI: `Button` default `type="button"`, `loading` guard, `useToast()`, modal fokus `onCloseRef`, export blob via `fetch`, grafik pakai DTO/engine sama (tanpa saldo akhir di grafik proyek).
- Notif: termin terlambat >=14d WIB (`cycle=floor(d/14)` -> `KEUANGAN`); tagihan >=2d (`BILLING_DUE` -> `PIC_PROYEK`); idempoten; cron `/api/cron/overdue-reminders` + fallback sync 1x/hari.
- Deploy: `./node_modules/.bin/prisma db push --skip-generate` -> `node prisma/seed.js` (upsert ADMIN). Dilarang `.env*` (kecuali `.env.example`) & `NEXT_PUBLIC_*` rahasia.

## Docs & Verifikasi

- Baca `docs/` sesuai tugas (lihat blueprint).
- Edit `src/core/engine/` -> `vitest run`. Akhir tugas (jika diminta): `tsc --noEmit`, `vitest run`, `next build`. Jangan jalankan lint/build/tsc otomatis tiap edit.
- Catat perubahan bertanggal di `docs/`/`README.md`; edit `AGENTS.md` hanya jika aturan berubah. Tutup dengan ringkasan dok terupdate.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
