import { format, isValid, parseISO, startOfDay } from 'date-fns';

export type DateInput = Date | string;

/** Normalisasi tanggal ke awal hari (kalender) agar bebas dari pergeseran zona waktu. */
export function parseCalendarDate(value: DateInput, field = 'tanggal'): Date {
  const parsed = typeof value === 'string' ? parseISO(value) : new Date(value.getTime());

  if (!isValid(parsed)) {
    throw new RangeError(`Nilai ${field} bukan tanggal yang valid.`);
  }

  return startOfDay(parsed);
}

/** Format tanggal baku `yyyy-MM-dd` (aman untuk serialisasi & perbandingan). */
export function formatIsoDate(value: Date | null): string | null {
  return value === null ? null : format(value, 'yyyy-MM-dd');
}
