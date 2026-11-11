import type { StatusTone } from '@sesizo/ui';
import type { AppointmentStatus } from '../../../lib/api.server';

export const TZ = 'Europe/Bucharest';

/** 09:30 (ora României). */
export const time = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );

/** „luni, 17 noiembrie” pentru o zi „2026-11-17”. */
export const longDay = (day: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${day}T00:00:00Z`));

export const shortDay = (day: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${day}T00:00:00Z`));

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Ziua (în ora României) a unui moment. */
export const localDay = (d: Date | string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));

/** Luni din săptămâna zilei date. */
export function mondayOf(day: string): string {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = duminică
  return addDays(day, -((wd + 6) % 7));
}

export function statusTone(status: AppointmentStatus, checkedIn: boolean): StatusTone {
  switch (status) {
    case 'pending_confirm':
      return 'new';
    case 'awaiting_approval':
      return 'validated';
    case 'confirmed':
      return checkedIn ? 'in_progress' : 'assigned';
    case 'completed':
      return 'resolved';
    default:
      return 'rejected';
  }
}
