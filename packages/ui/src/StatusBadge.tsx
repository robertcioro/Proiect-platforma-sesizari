import { cx } from './cx';

export const STATUS_TONES = [
  'new',
  'validated',
  'assigned',
  'in_progress',
  'resolved',
  'rejected',
] as const;
export type StatusTone = (typeof STATUS_TONES)[number];

export interface StatusBadgeProps {
  tone: StatusTone;
  /** Textul statusului, din fișierul de traduceri (ex. „În lucru”). */
  label: string;
  /** Termen depășit: culoare + semnul „!” + text, nu doar culoare (WCAG 1.4.1). */
  overdue?: boolean;
  /** Textul pentru termen depășit, din traduceri (ex. „Termen depășit”). */
  overdueLabel?: string;
}

export function StatusBadge({ tone, label, overdue = false, overdueLabel }: StatusBadgeProps) {
  if (overdue) {
    return (
      <span className={cx('ui-status', 'ui-status--overdue')}>
        <span aria-hidden="true">!</span>
        {label}
        {overdueLabel && <span>· {overdueLabel}</span>}
      </span>
    );
  }
  return <span className={cx('ui-status', `ui-status--${tone}`)}>{label}</span>;
}
