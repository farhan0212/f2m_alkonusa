# Ringkasan Arah Proyek (Project Direction Summary)

Dokumen ini menjelaskan blok nilai ringkas di halaman workspace proyek (`/projects/[id]`) yang menggantikan empat kartu KPI statis (Nilai Kontrak, Anggaran PB / PO, Total Cash In, Cash In Realisasi).

## Tujuan

Memberi satu pandangan singkat tentang arah proyek:

1. **Kontrak** sebagai baseline.
2. **Rencana dan realisasi kas** masuk dan keluar.
3. **Progres kumulatif** dalam persen.

Seluruh angka diambil dari DTO yang sudah dihitung di server (`ProjectDetailDTO` dan `CashFlowDTO`). Tidak ada query baru, perubahan API, atau perubahan schema Prisma.

## Enam nilai yang ditampilkan

| Tile | Sumber | Keterangan |
| --- | --- | --- |
| Nilai Kontrak | `project.contractValue` | Baseline proyek, dengan jumlah kontrak dan divisi. |
| Rencana Cash In | `cashFlow.totals.totalCashIn` | Neto progres rencana ditambah DP awal terjadwal. |
| Realisasi Cash In | `cashFlow.totals.totalCashInRealized` | Dilengkapi progress bar tingkat koleksi dan sisa terhadap rencana. |
| Rencana Cash Out | `cashFlow.totals.totalCashOutPlanned` | Termin/jadwal pembayaran yang belum dibayar. |
| Realisasi Cash Out | `cashFlow.totals.totalCashOutRealized` | Dilengkapi progress bar tingkat pembayaran dan total kewajiban. |
| Progres Kumulatif | `contracts[].months[].cumulativeProgress` | Rata-rata tertimbang nilai kontrak, ditampilkan sebagai persen dan progress bar. |

Baris konteks di bawah tile menampilkan **Nett Cash Flow**, **Saldo Kas Akhir**, serta badge **Defisit kas** (beserta periode pertama dari `firstDeficitPeriod`) atau **Kas tidak defisit**.

## Rumus (engine murni)

Implementasi: `src/core/engine/projectDirectionSummary.ts`, memakai `decimal.js` untuk seluruh nominal uang dan persentase.

- **Progres kumulatif proyek** = `Σ(progres terakhir kontrak × nilai kontrak) ÷ Σ(nilai kontrak)`. Progres terakhir adalah nilai `cumulativeProgress` terakhir yang terisi (bukan rata-rata antar bulan). Kontrak yang progresnya belum diisi dihitung `0%` agar angka tidak melebih-lebihkan posisi proyek; badge kelengkapan (`cashFlow.progress.isComplete`) menjelaskan kondisinya. Bila seluruh nilai kontrak nol, dipakai rata-rata sederhana. Hasil dibulatkan 4 desimal.
- **Tingkat koleksi Cash In** = `realisasi ÷ rencana × 100`; bernilai `0` bila rencana masih `0`.
- **Tingkat pembayaran Cash Out** = `realisasi ÷ (rencana + realisasi) × 100`; bernilai `0` bila belum ada kewajiban.
- **Sisa Cash In** = `rencana − realisasi` (negatif berarti realisasi melampaui rencana).
- **Sisa Cash Out** = termin yang belum dibayar.
- **Total kewajiban Cash Out** = `rencana + realisasi`.

## Interaksi

- Tombol **Lihat rincian / Tutup rincian** (`aria-expanded`, `aria-controls`) membuka panel di tempat tanpa berpindah tab.
- Panel rincian berisi:
  - Tabel **Rekonsiliasi Kas**: Rencana, Realisasi, dan Sisa untuk Cash In dan Cash Out.
  - **Progres Kumulatif per Kontrak**: nilai kontrak, persentase terakhir, dan progress bar per kontrak.
- Progress bar memakai role `progressbar` dengan atribut ARIA sehingga angkanya terbaca pembaca layar.

## Komponen dan pengujian

- UI: `src/components/projects/project-direction-summary.tsx`, primitif `src/components/ui/progress-bar.tsx`.
- Integrasi: `src/components/projects/project-workspace.tsx` (menggantikan grid `KpiCard`).
- Unit test engine: `src/core/engine/__tests__/projectDirectionSummary.test.ts`.
- Component test (jsdom): `src/components/projects/__tests__/project-direction-summary.test.tsx`.

## Batasan

- Realisasi Cash In berasal dari neto progres realisasi (tanpa DP awal realisasi) karena belum ada tabel pembayaran DP terpisah.
- Progres kumulatif adalah progres rencana terakhir per kontrak, bukan progres per bulan berjalan.
- Angka persentase pada progress bar hanya dipakai untuk lebar CSS dan atribut ARIA; seluruh perhitungan bisnis tetap di engine dengan `decimal.js`.

## Verifikasi 2026-12-21

- `npx tsc --noEmit` lulus.
- `npx vitest run` 48 file / 417 test lulus.
- `npx next build` sukses.
