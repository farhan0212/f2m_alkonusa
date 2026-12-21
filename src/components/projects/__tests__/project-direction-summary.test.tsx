// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { formatCurrency } from '@/lib/format';
import { makeCashFlow, makeProject } from '@/test/fixtures';
import { ProjectDirectionSummary } from '../project-direction-summary';

function normalized(value: string): string {
  return value.replace(/\u00a0/g, ' ');
}

describe('ProjectDirectionSummary', () => {
  it('menampilkan enam nilai ringkasan dari DTO yang sudah ada', () => {
    render(<ProjectDirectionSummary project={makeProject()} cashFlow={makeCashFlow()} />);

    for (const label of [
      'Nilai Kontrak',
      'Rencana Cash In',
      'Realisasi Cash In',
      'Rencana Cash Out',
      'Realisasi Cash Out',
      'Progres Kumulatif',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    expect(
      screen.getAllByText(normalized(formatCurrency('1000000000.00'))).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Kas tidak defisit')).toBeInTheDocument();
  });

  it('menghitung tingkat koleksi Cash In dari rencana dan realisasi', () => {
    const cashFlow = makeCashFlow();
    cashFlow.totals.totalCashInRealized = '50000000.00';

    render(<ProjectDirectionSummary project={makeProject()} cashFlow={cashFlow} />);

    const collectionBar = screen.getByRole('progressbar', { name: 'Tingkat koleksi Cash In' });
    expect(collectionBar).toHaveAttribute('aria-valuenow', '25');

    const paymentBar = screen.getByRole('progressbar', { name: 'Tingkat pembayaran Cash Out' });
    expect(paymentBar).toHaveAttribute('aria-valuenow', '0');
  });

  it('menampilkan progres kumulatif kontrak pada tile dan rincian', () => {
    const cashFlow = makeCashFlow();
    cashFlow.contracts[0].months[0].cumulativeProgress = '50.00';

    render(<ProjectDirectionSummary project={makeProject()} cashFlow={cashFlow} />);

    const progressBar = screen.getByRole('progressbar', { name: 'Progres kumulatif proyek' });
    expect(progressBar).toHaveAttribute('aria-valuenow', '50');

    fireEvent.click(screen.getByRole('button', { name: /lihat rincian/i }));

    expect(screen.getByText('Rekonsiliasi Kas')).toBeInTheDocument();
    expect(screen.getByText('Progres Kumulatif per Kontrak')).toBeInTheDocument();
    expect(screen.getByText('Kontrak Utama')).toBeInTheDocument();
  });

  it('membuka dan menutup rincian tanpa berpindah tab', () => {
    render(<ProjectDirectionSummary project={makeProject()} cashFlow={makeCashFlow()} />);

    expect(screen.queryByText('Rekonsiliasi Kas')).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /lihat rincian/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: /tutup rincian/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: /tutup rincian/i }));
    expect(screen.queryByText('Rekonsiliasi Kas')).not.toBeInTheDocument();
  });

  it('menandai defisit kas beserta periode pertama bila ada', () => {
    render(
      <ProjectDirectionSummary
        project={makeProject()}
        cashFlow={makeCashFlow({
          hasDeficitAlert: true,
          firstDeficitPeriod: { periodYear: 2026, periodMonth: 3 },
        })}
      />,
    );

    expect(screen.getByText(/Defisit kas mulai/i)).toBeInTheDocument();
  });
});
