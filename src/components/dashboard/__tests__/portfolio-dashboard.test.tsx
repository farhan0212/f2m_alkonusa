// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makePortfolio } from '@/test/fixtures';
import { PortfolioDashboard } from '../portfolio-dashboard';

const KPI_LABELS = [
  'Cash In Rencana',
  'Cash In Realisasi',
  'Cash Out Rencana',
  'Cash Out Realisasi',
  'Total Anggaran PB',
  'Total Nilai Kontrak',
];

describe('PortfolioDashboard', () => {
  it('menampilkan enam KPI ringkas tanpa kartu saldo dan rekonsiliasi', () => {
    render(<PortfolioDashboard role="DIREKSI" portfolio={makePortfolio()} />);

    const kpi = within(screen.getByRole('region', { name: 'Ringkasan KPI portofolio' }));

    for (const label of KPI_LABELS) {
      expect(kpi.getByText(label)).toBeInTheDocument();
    }

    expect(screen.queryByText('Saldo Kas Akhir')).not.toBeInTheDocument();
    expect(screen.queryByText('Status Rekonsiliasi')).not.toBeInTheDocument();
    expect(screen.getByText('Matriks Arus Kas Portofolio')).toBeInTheDocument();
    // Daftar Proyek dipindah ke /daftar-proyek.
    expect(screen.queryByText('Daftar Proyek')).not.toBeInTheDocument();
  });

  it('menampilkan catatan termin tanpa tanggal hanya bila ada', () => {
    const base = makePortfolio();
    const { rerender } = render(
      <PortfolioDashboard
        role="DIREKSI"
        portfolio={{
          ...base,
          totals: { ...base.totals, undatedCashOut: '2500000.00' },
        }}
      />,
    );

    expect(screen.getByText(/kewajiban termin PO belum memiliki tanggal/)).toBeInTheDocument();

    rerender(<PortfolioDashboard role="DIREKSI" portfolio={base} />);

    expect(
      screen.queryByText(/kewajiban termin PO belum memiliki tanggal/),
    ).not.toBeInTheDocument();
  });

  it('tidak merender kartu KPI saat belum ada proyek', () => {
    const base = makePortfolio();

    render(
      <PortfolioDashboard
        role="DIREKSI"
        portfolio={{
          ...base,
          projects: [],
          months: [],
          totals: { ...base.totals, projectCount: 0 },
        }}
      />,
    );

    expect(
      screen.queryByRole('region', { name: 'Ringkasan KPI portofolio' }),
    ).not.toBeInTheDocument();
    // Empty state proyek ada di halaman /daftar-proyek, bukan dashboard.
    expect(screen.queryByText('Belum ada proyek')).not.toBeInTheDocument();
  });
});
