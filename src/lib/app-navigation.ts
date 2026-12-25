import { FINANCE_BILLING_ROLES, FINANCE_PO_ROLES, type Role } from './roles';

/**
 * Konfigurasi navigasi Sidebar aplikasi.
 *
 * Modul ini murni (tanpa React/DOM) agar aturan tampil/sembunyi menu dapat
 * diuji terpisah dan dipakai konsisten oleh komponen Sidebar.
 */
export interface NavItem {
  href: string;
  label: string;
  description: string;
  roles: readonly Role[];
}

export interface NavGroup {
  id: 'f2m' | 'finance';
  label: string;
  items: NavItem[];
}

const ALL_ROLES: readonly Role[] = [
  'ADMIN',
  'DIREKSI',
  'PIC_PROYEK',
  'PM_PROYEK',
  'PURCHASING',
  'KEUANGAN',
];

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'f2m',
    label: 'F2M',
    items: [
      {
        href: '/',
        label: 'Portfolio Eksekutif',
        description: 'Ringkasan gabungan seluruh proyek yang dapat Anda akses.',
        roles: ALL_ROLES,
      },
      {
        href: '/daftar-proyek',
        label: 'Daftar Proyek',
        description: 'Daftar proyek yang dapat Anda akses beserta status kesehatan.',
        roles: ALL_ROLES,
      },
      {
        href: '/admin/users',
        label: 'Kelola Anggota',
        description: 'Manajemen akun pengguna dan penugasan proyek.',
        roles: ['ADMIN'],
      },
      {
        href: '/admin/activity-logs',
        label: 'Activity Log',
        description: 'Jejak audit terpusat seluruh mutasi data.',
        roles: ['ADMIN'],
      },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    items: [
      {
        href: '/finance/po',
        label: 'Semua PO',
        description: 'Daftar Purchase Order lintas proyek beserta status pembayaran.',
        roles: FINANCE_PO_ROLES,
      },
      {
        href: '/finance/tagihan',
        label: 'Semua Tagihan',
        description: 'Daftar tagihan kontrak lintas proyek beserta status bayar dan jatuh tempo.',
        roles: FINANCE_BILLING_ROLES,
      },
    ],
  },
];

/**
 * Mengembalikan grup & item menu yang boleh dilihat oleh role tertentu.
 * Grup kosong dibuang agar sidebar tidak menampilkan judul tanpa isi.
 */
export function visibleNavigationFor(role: string): NavGroup[] {
  const castRole = role as Role;

  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(castRole)),
  })).filter((group) => group.items.length > 0);
}

/** Menandai item menu aktif: `/` hanya untuk root, sisanya prefix segmen. */
export function isNavItemActive(href: string, pathname: string): boolean {
  if (href === '/') {
    return pathname === '/';
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}
