# F2M Schedule MOS & Project Cash Flow Management

Aplikasi web manajemen jadwal MOS, pengadaan (PB/PO), dan arus kas proyek
multi-proyek. Stack: Next.js (App Router), TypeScript, PostgreSQL, Prisma 6.

## Menjalankan Lokal

```bash
npm install
cp .env.example .env            # sesuaikan DATABASE_URL, AUTH_SECRET, dst.
npx prisma db push
npx prisma db seed             # seed demo (NODE_ENV bukan production)
npm run dev
```

Buka [http://localhost:3000](http://localhost:3000). Akun demo dibuat oleh
`prisma/seed.ts` (5 role, password default `f2m12345` atau
`DEMO_ACCOUNT_PASSWORD`).

## Pengujian

```bash
npx vitest run
npx vitest run src/components
npx tsc --noEmit
npx next build
```

Status verifikasi terakhir (2026-12-21): 46 file / 402 test lulus, type check
dan build produksi sukses. MOS kini hanya penanda; jadwal Cash Out berasal dari
termin rencana bayar (`PoPaymentTerm`). Untuk memigrasikan jadwal MOS lama:
`npm run db:migrate:cashout-to-terms` (dry-run) lalu tambahkan `-- --apply`.

Rincian dokumentasi:

- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — build Docker Hub, docker-compose,
  perilaku startup (`db push` + seed admin), variabel admin.
- [`docs/TESTING_BUTTONS_UI.md`](docs/TESTING_BUTTONS_UI.md) — standar tombol &
  umpan balik UI.
- [`docs/AUDIT_ERROR_FEEDBACK.md`](docs/AUDIT_ERROR_FEEDBACK.md) — normalisasi
  error API dan toast global.
- [`docs/PROJECT_CASH_FLOW_CHART.md`](docs/PROJECT_CASH_FLOW_CHART.md) — grafik
  Cash Flow per proyek (Live Workspace & Snapshot).
- [`docs/PAYMENT_REMINDER_NOTIFICATIONS.md`](docs/PAYMENT_REMINDER_NOTIFICATIONS.md)
  — pengingat jatuh tempo 2 mingguan (cron + lonceng notifikasi).
- [`docs/FINANCE_SEMUA_PO.md`](docs/FINANCE_SEMUA_PO.md) — sidebar navigasi
  (F2M & Finance), halaman Semua PO lintas proyek (mode Per PO / Per Termin),
  API, KPI, dan aksi termin.
- [`docs/PO_PAYMENT_TERMS.md`](docs/PO_PAYMENT_TERMS.md) — rencana bayar PO
  (`PoPaymentTerm`), rekonsiliasi CQ = 0, arus kas berbasis tanggal efektif
  (termasuk giro mundur), migrasi jadwal lama, API, dan RBAC.

## Deployment Produksi

### Build & push image ke Docker Hub

```bash
docker build -t <dockerhub-user>/f2m-mos-cashflow:latest .
docker push <dockerhub-user>/f2m-mos-cashflow:latest
```

### Jalankan dengan docker-compose

```bash
cp .env.example .env      # isi POSTGRES_*, AUTH_SECRET, ADMIN_PASSWORD, dst.
docker compose up -d --build
docker compose logs -f app
```

`docker-compose.yml` membaca seluruh variabel aplikasi dari `.env` melalui
`env_file`, lalu meng-override `DATABASE_URL` ke service PostgreSQL internal
(`db:5432`). Tidak ada password database yang di-hardcode di compose.

Saat container start, entrypoint otomatis:

1. `prisma db push --skip-generate` — menyinkronkan tabel/kolom baru tanpa
   menghapus data lama (folder migrasi belum memuat seluruh model aktual).
2. `node prisma/seed.js` — seeder idempoten; pada `NODE_ENV=production` hanya
   membuat/menyegarkan akun **ADMIN** awal.
3. `node server.js` — server Next.js standalone.

Isi `.env` minimal `POSTGRES_*`, `DATABASE_URL`, `AUTH_SECRET`, dan
`ADMIN_PASSWORD` (minimal 8 karakter). Detail lengkap ada di
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
