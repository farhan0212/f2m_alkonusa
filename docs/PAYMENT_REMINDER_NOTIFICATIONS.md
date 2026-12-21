# Pengingat Jatuh Tempo Pembayaran Berulang (2 Mingguan)

Fitur ini mengirim notifikasi in-app kepada divisi **Keuangan** ketika **termin
rencana bayar PO** terlewat **14 hari atau lebih**, lalu mengulanginya setiap
kelipatan 14 hari. `ADMIN` dapat memantau seluruh notifikasi melalui lonceng
header. Tanggal pengerjaan: **2026-12-16**; sumber pengingat dipindahkan ke
`PoPaymentTerm` pada **2026-12-21**.

## 1. Skema Database

Model baru `Notification` pada `prisma/schema.prisma` (tabel `notifications`):

| Kolom | Tipe | Keterangan |
| --- | --- | --- |
| `id` | `String` (cuid) | Primary key. |
| `userId` | `String` | Penerima, yaitu anggota proyek ber-role `KEUANGAN`. |
| `projectId` | `String` | Proyek terkait. |
| `purchaseOrderId` | `String` | Item PO (`PurchaseOrderItem`). |
| `poPaymentTermId` | `String?` | Termin rencana bayar (`PoPaymentTerm`) sumber pengingat. |
| `installmentType` | `PaymentType?` | Kolom legacy `DP`/`PELUNASAN`; null untuk pengingat termin baru. |
| `overdueCycle` | `Int` | Siklus 2 mingguan ke-1, ke-2, dst. |
| `title`, `message` | `String` | Ringkasan dan pesan lengkap. |
| `dueDate` | `DateTime @db.Date` | Tanggal jatuh tempo saat notifikasi dibuat. |
| `amount` | `Decimal(18,2)` | Nominal tagihan saat notifikasi dibuat. |
| `isRead` | `Boolean` | Default `false`. |
| `createdAt` | `DateTime` | Default `now()`. |

**Anti-duplikasi:** `@@unique([userId, poPaymentTermId, overdueCycle])` untuk
pengingat termin. Constraint lama
`@@unique([userId, purchaseOrderId, installmentType, overdueCycle])` dan
`@@unique([userId, contractBillingId, billingCycle])` tetap dipertahankan untuk
data legacy/tagihan. Constraint ini yang menjamin cron boleh dijalankan
berkali-kali tanpa pernah mengirim notifikasi ganda untuk siklus yang sama.
Index tambahan: `[userId, isRead]`, `[projectId]`, `[createdAt]`.

Migrasi diterapkan dengan `npx prisma db push` (database lokal
`f2m_mos_cashflow`) lalu `npx prisma generate`.

## 2. Perhitungan `overdueCycle`

Implementasi: `src/server/services/reminderService.ts`.

- Semua tanggal dihitung pada kalender **WIB (Asia/Jakarta)**, bukan zona
  waktu server. Hari ini dikonversi ke tanggal UTC-tengah-malam dari komponen
  tahun/bulan/tanggal WIB.
- `daysOverdue = floor((todayWIB - dueDateWIB) / 86.400.000)`.
- `overdueCycle = floor(daysOverdue / 14)` bila `daysOverdue >= 14`, selain itu
  `0` (tidak ada notifikasi).

| Hari terlambat | Siklus | Notifikasi |
| --- | --- | --- |
| 0–13 | 0 | Tidak ada |
| 14–27 | 1 | Kirim siklus #1 |
| 28–41 | 2 | Kirim siklus #2 |
| 42–55 | 3 | Kirim siklus #3 |

**Penerima:** `ProjectMember` pada proyek terkait dengan `projectRole =
KEUANGAN`, atau `projectRole = null` dan role global user `KEUANGAN`, serta
user aktif. Hanya termin berstatus selain `LUNAS` yang dipindai; begitu termin
ditandai lunas, pengingat berhenti. Tanggal acuan memakai
`paymentTermDueDate` (`plannedDate`, atau `giroDueDate` saat giro beredar).

Fungsi murni `buildOverdueReminderPlan()` menyusun rencana notifikasi (dipakai
unit test), sedangkan `dispatchOverduePaymentReminders()` mengambil data dari
Prisma, menyaring notifikasi yang sudah ada, lalu menyimpan dengan
`notification.create()`. Jika terjadi race dengan proses lain, error Prisma
`P2002` dianggap aman dan dilewati (`remindersSkipped`).

### Format pesan

- Judul: `Jatuh Tempo Lewat 1 Minggu (Siklus #1)`
- Pesan: `Jatuh Tempo Lewat 14 Hari (Siklus #1): Pelunasan PO-001 (Proyek X)
  jatuh tempo 1 Jun 2026 sebesar Rp 10.000.000 belum dibayar.` Label `Pelunasan`
  berasal dari `PoPaymentTerm.label` (bebas, mis. `DP`, `Termin 2`, `On Site`).

## 3. Endpoint & Penjadwalan

### 3.1 Cron eksternal

`GET` atau `POST /api/cron/overdue-reminders`

Otorisasi salah satu:

1. Header `x-cron-secret: <CRON_SECRET>` (atau `Authorization: Bearer <CRON_SECRET>`).
2. Sesi login `ADMIN` (untuk pemanggilan manual/monitoring).

Respons ringkas:

```json
{
  "ok": true,
  "mode": "CRON",
  "checkedAt": "2026-12-16T01:00:00.000Z",
  "schedulesScanned": 12,
  "overdueSchedules": 3,
  "remindersCreated": 3,
  "remindersSkipped": 0,
  "projectIds": ["..."]
}
```

Konfigurasi `CRON_SECRET` ada di `.env`/`.env.example`. Bila kosong, endpoint
hanya dapat dipanggil dengan sesi `ADMIN`.

**Linux crontab (server zona WIB):**

```cron
0 8 * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" \
  https://app.f2m.local/api/cron/overdue-reminders >/dev/null
```

**Server UTC (08:00 WIB = 01:00 UTC):**

```cron
0 1 * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" \
  https://app.f2m.local/api/cron/overdue-reminders >/dev/null
```

**Docker sidecar:** jalankan image kecil dengan `crond`/loop, set `TZ=Asia/Jakarta`,
lalu panggil `http://app:3000/api/cron/overdue-reminders` dengan header
`x-cron-secret`. `CRON_SECRET` sudah diteruskan ke container `app` pada
`docker-compose.yml`.

### 3.2 Fallback otomatis saat KEUANGAN membuka aplikasi

- Komponen `NotificationBell` (client) menjalankan `POST /api/notifications/sync`
  maksimal **sekali per hari per sesi** (kunci `sessionStorage`
  `f2m:reminder-sync:<userId>:<YYYY-MM-DD>` WIB).
- Endpoint hanya menerima role `KEUANGAN` dan memanggil
  `syncRemindersForUser(user.id)` sehingga hanya proyek/user tersebut yang
  dipindai (ringan).
- Walaupun throttle browser dilewati (mis. banyak tab), unique constraint DB
  tetap mencegah duplikasi.

### 3.3 Endpoint notifikasi in-app

| Endpoint | Fungsi |
| --- | --- |
| `GET /api/notifications` | Daftar notifikasi + `unreadCount`. KEUANGAN: miliknya; ADMIN: seluruh notifikasi (monitoring). |
| `PATCH /api/notifications/[id]/read` | Tandai satu notifikasi dibaca (hanya pemilik). |
| `POST /api/notifications/read-all` | Tandai semua notifikasi milik user sebagai dibaca. |
| `POST /api/notifications/sync` | Fallback deteksi untuk user KEUANGAN yang login. |

### 3.4 Adapter Email/WhatsApp (masa depan)

`ReminderDeliveryAdapter` menyediakan hook `channel: 'EMAIL' | 'WHATSAPP'` dan
`send(payload)`. Kirim adapter melalui
`dispatchOverduePaymentReminders({ hooks: [adapter] })`. Kegagalan adapter
dicatat via `console.error('[reminder-delivery]', ...)` dan **tidak**
menggagalkan notifikasi in-app.

## 4. UI Lonceng Notifikasi

`src/components/layout/notification-bell.tsx`, dirender di `AppHeader` untuk
role `KEUANGAN` dan `ADMIN`:

- Badge merah berisi jumlah `unreadCount` (maksimal tampil `99+`).
- Panel menampilkan judul, proyek, nomor PO, jenis termin, tanggal jatuh tempo,
  lama keterlambatan (`Lewat 14 hari`), dan nominal tagihan.
- Klik item: `PATCH .../read` → toast sukses → `router.push('/projects/[id]')`.
  ADMIN (monitoring) langsung diarahkan tanpa mengubah status milik KEUANGAN.
- Tombol **Tandai Semua Dibaca** dengan guard loading + toast sukses/gagal.
- Panel menutup saat klik di luar atau tombol `Escape`.

## 5. File yang Ditambahkan/Diubah

| File | Perubahan |
| --- | --- |
| `prisma/schema.prisma` | Model `Notification`, relasi ke `User`, `Project`, `PurchaseOrderItem`, unique constraint anti-duplikasi. |
| `src/server/services/reminderService.ts` | **Baru.** Perhitungan siklus WIB, perencanaan murni, dispatch idempoten, adapter delivery, list/mark-read, sync per user. |
| `src/server/services/index.ts` | Ekspor `reminderService`. |
| `src/app/api/cron/overdue-reminders/route.ts` | **Baru.** GET/POST cron dengan `x-cron-secret` atau sesi ADMIN. |
| `src/app/api/notifications/route.ts` | **Baru.** Daftar notifikasi + unread. |
| `src/app/api/notifications/[id]/read/route.ts` | **Baru.** Tandai satu dibaca. |
| `src/app/api/notifications/read-all/route.ts` | **Baru.** Tandai semua dibaca. |
| `src/app/api/notifications/sync/route.ts` | **Baru.** Fallback sync KEUANGAN. |
| `src/components/layout/notification-bell.tsx` | **Baru.** Lonceng, badge, panel, aksi baca, throttle sync. |
| `src/components/layout/app-header.tsx` | Render lonceng untuk KEUANGAN/ADMIN. |
| `src/lib/dto.ts` | Ekspor tipe DTO notifikasi. |
| `.env.example`, `docker-compose.yml` | Konfigurasi `CRON_SECRET`. |
| `src/server/services/__tests__/reminderService.test.ts` | **Baru.** 11 test siklus & dedupe. |
| `src/components/layout/__tests__/notification-bell.test.tsx` | **Baru.** 5 test UI lonceng. |
| `src/components/layout/__tests__/rbac-navigation.test.tsx` | Mock `next/navigation` karena header kini memuat komponen client. |

## 6. Pengujian & Verifikasi (2026-12-16)

Cakupan unit test `reminderService`:

1. Hari ke-13 → tidak membuat notifikasi.
2. Hari ke-14 → membuat notifikasi `overdueCycle = 1` untuk KEUANGAN.
3. Hari ke-28 → membuat `overdueCycle = 2`.
4. Dipanggil ulang hari ke-15 → tidak membuat duplikat siklus 1.
5. `isPaid = true` → tidak membuat notifikasi.
6. Hak akses tandai baca: pemilik berhasil, user lain ditolak.

| Perintah | Hasil |
| --- | --- |
| `npx prisma db push` + `npx prisma generate` | Sukses, tabel `notifications` dibuat. |
| `npx tsc --noEmit` | Lulus. |
| `npx vitest run` | **29 file / 278 test lulus**. |
| `npx next build` | Sukses (exit 0). Log `[api-error]` `cookies()` saat prerender sama seperti baseline dan tidak menggagalkan build. |
