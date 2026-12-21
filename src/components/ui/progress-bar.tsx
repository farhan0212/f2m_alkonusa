import { cn } from '@/lib/cn';

export type ProgressTone = 'default' | 'positive' | 'warning' | 'danger' | 'info';

const TONE_CLASS: Record<ProgressTone, string> = {
  default: 'bg-slate-500',
  positive: 'bg-emerald-500',
  warning: 'bg-amber-500',
  danger: 'bg-rose-500',
  info: 'bg-indigo-500',
};

/**
 * Progress bar tipis untuk menampilkan persentase tampilan.
 * Nilai `max`/`value` hanya dipakai untuk lebar CSS dan atribut ARIA;
 * seluruh perhitungan uang/persentase bisnis tetap dilakukan di engine.
 */
export function ProgressBar({
  value,
  max = 100,
  tone = 'default',
  label,
  valueLabel,
  className,
}: {
  value: number;
  max?: number;
  tone?: ProgressTone;
  label?: string;
  valueLabel?: string;
  className?: string;
}) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const clamped = Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), safeMax);
  const width = (clamped / safeMax) * 100;

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={clamped}
      aria-valuetext={valueLabel}
      aria-label={label}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-slate-100', className)}
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-300', TONE_CLASS[tone])}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}
