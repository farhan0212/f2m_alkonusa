// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameState = vi.hoisted(() => ({ value: '/' }));

vi.mock('next/navigation', () => ({
  usePathname: () => pathnameState.value,
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import type { AuthUser } from '@/server/auth';
import type { Role } from '@/lib/roles';
import { Sidebar } from '../sidebar';

function makeUser(role: Role): AuthUser {
  return {
    id: `user-${role.toLowerCase()}`,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@f2m.local`,
    name: `Pengguna ${role}`,
    role,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  pathnameState.value = '/';
});

describe('Sidebar', () => {
  it('ADMIN melihat grup F2M lengkap dan grup Finance', () => {
    render(<Sidebar user={makeUser('ADMIN')} />);

    expect(screen.getByText('F2M')).toBeInTheDocument();
    expect(screen.getByText('Finance')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Portfolio Eksekutif' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Daftar Proyek' })).toHaveAttribute(
      'href',
      '/daftar-proyek',
    );
    expect(screen.getByRole('link', { name: 'Kelola Anggota' })).toHaveAttribute(
      'href',
      '/admin/users',
    );
    expect(screen.getByRole('link', { name: 'Activity Log' })).toHaveAttribute(
      'href',
      '/admin/activity-logs',
    );
    expect(screen.getByRole('link', { name: 'Semua PO' })).toHaveAttribute('href', '/finance/po');
  });

  it.each(['DIREKSI', 'KEUANGAN', 'PURCHASING'] as Role[])(
    'role %s dapat melihat menu Finance → Semua PO',
    (role) => {
      render(<Sidebar user={makeUser(role)} />);

      expect(screen.getByText('Finance')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Semua PO' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Kelola Anggota' })).not.toBeInTheDocument();
    },
  );

  it('PIC Proyek hanya melihat Finance → Semua Tagihan', () => {
    render(<Sidebar user={makeUser('PIC_PROYEK')} />);

    expect(screen.getByText('Finance')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Semua Tagihan' })).toHaveAttribute(
      'href',
      '/finance/tagihan',
    );
    expect(screen.queryByRole('link', { name: 'Semua PO' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Kelola Anggota' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Portfolio Eksekutif' })).toBeInTheDocument();
  });

  it('PM Proyek tidak melihat grup Finance maupun menu admin', () => {
    render(<Sidebar user={makeUser('PM_PROYEK')} />);

    expect(screen.queryByText('Finance')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Semua PO' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Semua Tagihan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Kelola Anggota' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Portfolio Eksekutif' })).toBeInTheDocument();
  });

  it('menandai menu aktif sesuai pathname', () => {
    pathnameState.value = '/finance/po';
    render(<Sidebar user={makeUser('KEUANGAN')} />);

    expect(screen.getByRole('link', { name: 'Semua PO' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Portfolio Eksekutif' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('tombol collapse menyembunyikan label grup dan dapat diperluas kembali', async () => {
    const user = userEvent.setup();
    render(<Sidebar user={makeUser('ADMIN')} />);

    await user.click(screen.getByRole('button', { name: 'Ciutkan sidebar' }));

    expect(screen.getByRole('button', { name: 'Perluas sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByText('F2M')).not.toBeInTheDocument();
    // Link tetap ada dan tetap punya nama aksesibel via aria-label.
    expect(screen.getByRole('link', { name: 'Portfolio Eksekutif' })).toBeInTheDocument();
    expect(window.localStorage.getItem('f2m.sidebar.collapsed')).toBe('1');

    await user.click(screen.getByRole('button', { name: 'Perluas sidebar' }));

    expect(screen.getByText('F2M')).toBeInTheDocument();
  });

  it('drawer mobile dibuka dari tombol menu dan ditutup dengan Escape', async () => {
    const user = userEvent.setup();
    render(<Sidebar user={makeUser('KEUANGAN')} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Menu Navigasi' }));

    expect(screen.getByRole('dialog', { name: 'Navigasi aplikasi' })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
