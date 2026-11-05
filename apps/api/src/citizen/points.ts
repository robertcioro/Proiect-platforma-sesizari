/*
 * Punctele, nivelurile și insignele contului de cetățean. Se calculează la fiecare citire, din
 * faptele înregistrate de primării (validare, rezolvare, părerea dată): nu se pot „cumpăra”,
 * nu se dau de două ori pentru aceeași faptă și se dau doar pentru sesizări utile.
 */

/** Tabelul de puncte (aprobat de proprietar). */
export const POINTS = {
  /** Sesizarea e validată de primărie. */
  validated: 10,
  /** Sesizarea e rezolvată. */
  resolved: 20,
  /** Cetățeanul și-a dat părerea după rezolvare (poza „după”). */
  feedback: 5,
  /** O sesizare susținută de cetățean s-a rezolvat. */
  supportedResolved: 3,
} as const;

/** Nivelurile, de la 0 puncte. Numele afișate vin din fișierul de traduceri. */
export const LEVELS = [
  { key: 'spotter', min: 0, emoji: '👀' },
  { key: 'explorer', min: 50, emoji: '🧭' },
  { key: 'fixer', min: 150, emoji: '🛠️' },
  { key: 'gameChanger', min: 400, emoji: '🔥' },
  { key: 'localHero', min: 1000, emoji: '👑' },
] as const;
export type LevelKey = (typeof LEVELS)[number]['key'];

export const BADGES = [
  { key: 'firstResolved', emoji: '🏅' },
  { key: 'fiveResolved', emoji: '🏆' },
  { key: 'steady', emoji: '📅' },
  { key: 'goodNeighbour', emoji: '🤝' },
  { key: 'checker', emoji: '🔎' },
  { key: 'noBorders', emoji: '🗺️' },
] as const;
export type BadgeKey = (typeof BADGES)[number]['key'];

/** Faptele unei sesizări din istoric (vezi citizen_history). */
export interface PointsFacts {
  role: 'reporter' | 'supporter';
  institution: string;
  createdAt: string;
  wasValidated: boolean;
  wasResolved: boolean;
  gaveFeedback: boolean;
  supporters: number;
}

export function itemPoints(f: PointsFacts): number {
  if (f.role === 'supporter') return f.wasResolved ? POINTS.supportedResolved : 0;
  return (
    (f.wasValidated ? POINTS.validated : 0) +
    (f.wasResolved ? POINTS.resolved : 0) +
    (f.gaveFeedback ? POINTS.feedback : 0)
  );
}

export function levelFor(points: number) {
  let index = 0;
  LEVELS.forEach((l, i) => {
    if (points >= l.min) index = i;
  });
  const level = LEVELS[index]!;
  const next = LEVELS[index + 1] ?? null;
  return {
    number: index + 1,
    key: level.key,
    emoji: level.emoji,
    min: level.min,
    next: next ? { key: next.key, emoji: next.emoji, min: next.min } : null,
    /** Cât din drumul până la nivelul următor (0–1); 1 la ultimul nivel. */
    progress: next ? (points - level.min) / (next.min - level.min) : 1,
  };
}

/** Luna (în ora României) a unei date, ex. „2026-11”. */
function month(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Bucharest',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date(iso));
}

export function progressFor(facts: PointsFacts[]) {
  const own = facts.filter((f) => f.role === 'reporter');
  const supported = facts.filter((f) => f.role === 'supporter');
  const points = facts.reduce((sum, f) => sum + itemPoints(f), 0);
  const ownResolved = own.filter((f) => f.wasResolved).length;
  const earned: Record<BadgeKey, boolean> = {
    firstResolved: ownResolved >= 1,
    fiveResolved: ownResolved >= 5,
    steady: new Set(own.map((f) => month(f.createdAt))).size >= 3,
    goodNeighbour: supported.length >= 5,
    checker: own.filter((f) => f.gaveFeedback).length >= 3,
    noBorders: new Set(own.map((f) => f.institution)).size >= 2,
  };
  // Orașul „lui”: primăria cu cele mai multe sesizări trimise (pentru cardul de story).
  const byInstitution = new Map<string, number>();
  for (const f of own)
    byInstitution.set(f.institution, (byInstitution.get(f.institution) ?? 0) + 1);
  const topInstitution =
    [...byInstitution.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ??
    null;
  const firstAt = facts.map((f) => f.createdAt).sort()[0] ?? null;
  return {
    points,
    level: levelFor(points),
    stats: {
      reported: own.length,
      supported: supported.length,
      resolved: facts.filter((f) => f.wasResolved).length,
      supporters: own.reduce((sum, f) => sum + f.supporters, 0),
      institutions: new Set(facts.map((f) => f.institution)).size,
      since: firstAt,
    },
    badges: BADGES.map((b) => ({ key: b.key, emoji: b.emoji, earned: earned[b.key] })),
    topInstitution,
  };
}
