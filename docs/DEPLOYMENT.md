# Deployment Docker Hub & Startup Produksi

Dokumen ini menjelaskan cara membuat image produksi, mendorongnya ke Docker Hub,
menjalankannya lewat `docker-compose`, dan perilaku otomatis saat container start.

## 1. Prasyarat

- Docker / Docker Desktop dengan BuildKit.
- Akses ke Docker Hub: `docker login`.
- Database PostgreSQL 16 (bisa memakai service `db` pada `docker-compose.yml`).
- Salin `.env.example` menjadi `.env`, lalu isi minimal:
  - `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`
  - `DATABASE_URL`
  - `AUTH_SECRET` (minimal 16 karakter)
  - `ADMIN_PASSWORD` (minimal 8 karakter)

## 2. Build & Push ke Docker Hub

```bash
# Ganti <dockerhub-user> dan tag sesuai kebutuhan.
docker build -t <dockerhub-user>/f2m-mos-cashflow:latest .
docker push <dockerhub-user>/f2m-mos-cashflow:latest
```

Untuk banyak arsitektur (server amd64 + Apple Silicon/local arm64):

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t <dockerhub-user>/f2m-mos-cashflow:latest \
  --push .
```

Image berdiri sendiri: Prisma CLI dan `@prisma/client` berasal dari
`package-lock.json` yang sama (versi `6.19.x`), sehingga tidak ada unduhan
Prisma lain saat runtime.

## 3. Menjalankan dengan docker-compose

```bash
cp .env.example .env      # wajib sebelum `docker compose up`
docker compose up -d --build
# atau, jika memakai image dari Docker Hub, ganti `build:` dengan `image:`
```

`docker-compose.yml` memakai `env_file: .env` untuk service `app`, lalu
meng-override `DATABASE_URL` menjadi
`postgresql://<user>:<password>@db:5432/<database>?schema=public` agar selalu
mengarah ke service PostgreSQL internal. `POSTGRES_*`, `AUTH_SECRET`, dan
`ADMIN_PASSWORD` divalidasi fail-fast bila belum diisi.

Contoh memakai image hasil push:

```yaml
services:
  app:
    image: <dockerhub-user>/f2m-mos-cashflow:latest
```

Lihat log startup dan status kesehatan:

```bash
docker compose logs -f app
docker compose ps
```

Akses aplikasi di `http://localhost:${APP_PORT:-3000}`.

## 4. Perilaku Startup Container

`CMD` pada `Dockerfile` menjalankan urutan berikut:

```sh
./node_modules/.bin/prisma db push --skip-generate   # 1. sinkronisasi skema
node prisma/seed.js                                   # 2. akun ADMIN awal
exec node server.js                                   # 3. server Next.js
```

1. **`prisma db push`** dipakai karena folder `prisma/migrations` belum memuat
   seluruh model aktual (mis. `notifications` ditambahkan lewat `db push`).
   Perintah ini membuat tabel/kolom/index yang belum ada tanpa menghapus data
   lama. Perubahan yang bersifat destruktif tetap memerlukan review manual.
   **Sejak 2026-12-21** schema menghapus kolom lead-time/milestone; pada database
   lama jalankan sekali secara manual sebelum deploy:
   `npx prisma db push --accept-data-loss` lalu
   `npm run db:migrate:cashout-to-terms -- --apply`. Tanpa langkah manual itu,
   startup container akan berhenti karena `db push` menolak penghapusan kolom.
2. **`prisma/seed.js`** adalah hasil kompilasi `prisma/seed.ts` (esbuild) pada
   stage `builder`. Seeder bersifat idempoten (`upsert`).
   - `NODE_ENV=production`: hanya membuat/menyegarkan akun **ADMIN** awal.
   - Mode lain: seed demo lengkap (5 akun, proyek sampel, PO, jadwal cash out,
     progres) untuk pengembangan lokal.
3. **`node server.js`** menjalankan output standalone Next.js.

Jika database belum siap, startup gagal dan container restart sesuai kebijakan
`restart` (pada compose, `db` menunggu `healthcheck` sehat terlebih dahulu).

## 5. Variabel Akun Admin

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `ADMIN_USERNAME` | `admin` | Kunci `upsert` akun admin. |
| `ADMIN_EMAIL` | `admin@f2m.co.id` | Email unik akun admin. |
| `ADMIN_NAME` | `Administrator Sistem` | Nama tampilan. |
| `ADMIN_PASSWORD` | — (wajib) | Minimal 8 karakter; dipakai saat akun dibuat. |
| `ADMIN_RESET_PASSWORD` | `false` | `true` = timpa password hash setiap startup. |

`ADMIN_PASSWORD` hanya di-set saat akun pertama kali dibuat. Perubahan password
dari UI tidak tertimpa saat container restart kecuali `ADMIN_RESET_PASSWORD=true`.

### Audit Variabel Environment

Seluruh `process.env.*` yang dibaca aplikasi dan seeder sudah tercantum di
`.env.example`:

| Variabel | Dibaca oleh | Wajib di produksi |
| --- | --- | --- |
| `DATABASE_URL` | Prisma (`db.ts`, seed, CLI) | Ya (di-override compose ke `db`) |
| `AUTH_SECRET` | `src/server/auth/token.ts` | Ya, minimal 16 karakter |
| `AUTH_SESSION_TTL_HOURS` | `src/server/auth/token.ts` | Tidak (default 8 jam) |
| `COOKIE_SECURE` | `src/server/auth/session.ts` | Tidak (default `false`) |
| `BCRYPT_COST` | auth password & seed | Tidak (default 12) |
| `CRON_SECRET` | `/api/cron/overdue-reminders` | Opsional (cron nonaktif bila kosong) |
| `DEMO_ACCOUNT_PASSWORD` | seed demo & quick fill dev | Tidak |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_NAME` | seed produksi | Tidak (ada default) |
| `ADMIN_PASSWORD` | seed produksi | Ya, minimal 8 karakter |
| `ADMIN_RESET_PASSWORD` | seed produksi | Tidak (default `false`) |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | service `db` & interpolasi compose | Ya untuk compose |
| `DB_PORT`, `APP_PORT` | port publik compose | Tidak (default 5432/3000) |
| `ALLOWED_DEV_ORIGINS` | `next.config.ts` | Tidak (khusus development) |
| `DUMP_FILE` | `scripts/dump-xlsx.mjs` | Tidak (utilitas dev) |
| `NODE_ENV`, `PORT`, `HOSTNAME` | runtime Next/Prisma | Diatur Dockerfile/compose |

Tidak ada variabel `NEXT_PUBLIC_*` di kode aplikasi, sehingga tidak ada nilai
environment yang di-inline ke bundle client. Semua konfigurasi tetap server-side
dan dibaca saat runtime container.

## 6. Pengembangan Lokal

```bash
npm install
npx prisma db push
npx prisma db seed        # demo lengkap (NODE_ENV bukan production)
npm run dev
```

Seed produksi dapat diuji lokal (agar hanya akun admin yang disentuh):

```bash
npm run build:seed
NODE_ENV=production ADMIN_PASSWORD="..." node prisma/seed.js
```

> Di Windows PowerShell: `$env:NODE_ENV='production'; $env:ADMIN_PASSWORD='...'; node prisma/seed.js`

## 7. Verifikasi

Tanggal 2026-12-16:

| Pemeriksaan | Hasil |
| --- | --- |
| Kompilasi `prisma/seed.ts` → `seed.js` (esbuild, CJS) | Sukses |
| Seed produksi 2× pada database lokal | Sukses & idempoten |
| Seed demo pada schema sementara (`seed_test`) | Sukses, CQ = 0, schema dibersihkan |
| `docker build -t f2m-mos-cashflow:verify .` | Sukses |
| Smoke test container (`db push` + seed admin + server) | Sukses, `GET /login` → HTTP 200 |
| `docker compose --env-file .env.example config` | Valid; `DATABASE_URL` → `db:5432` |
| `npx tsc --noEmit` | Lulus |
| `npx vitest run` | 29 file / 278 test lulus |
| `npx next build` | Sukses |
