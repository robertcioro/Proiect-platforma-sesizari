/**
 * Scorul de sănătate al unei instituții (0–100): o singură cifră pentru proprietarul platformei,
 * cu motivele pentru care pierde puncte. Se calculează din cifre, fără date personale.
 *
 * Puncte (total 100):
 *  - 40: sesizările deschise sunt în termen (scade cu proporția celor întârziate);
 *  - 25: viteza de rezolvare (≤ 3 zile: tot; ≥ 15 zile: nimic; între: proporțional);
 *  - 15: personalul lucrează (ultima autentificare: ≤ 7 zile tot, ≤ 14 zile jumătate);
 *  - 10: mulțumirea cetățenilor (fără răspunsuri: jumătate, neutru);
 *  - 10: are un administrator activ.
 */

export interface HealthInput {
  open: number;
  overdue: number;
  /** Timpul mediu de rezolvare (zile, ultimele 90 de zile); null = nicio rezolvare. */
  avgDays: number | null;
  /** Zile de la ultima autentificare a personalului; null = niciodată. */
  daysSinceLogin: number | null;
  satisfied: number;
  unsatisfied: number;
  activeAdmins: number;
}

export type HealthReason =
  | { key: 'overdue'; lost: number; overdue: number; open: number }
  | { key: 'slow'; lost: number; days: number }
  | { key: 'noResolutions'; lost: number }
  | { key: 'inactive'; lost: number; days: number | null }
  | { key: 'unsatisfied'; lost: number; percent: number }
  | { key: 'noFeedback'; lost: number }
  | { key: 'noAdmin'; lost: number };

export interface Health {
  score: number;
  level: 'good' | 'warning' | 'critical';
  /** De ce pierde puncte, de la cel mai mare impact la cel mai mic. */
  reasons: HealthReason[];
}

const round = (n: number) => Math.round(n);

export function healthScore(i: HealthInput): Health {
  const reasons: HealthReason[] = [];

  // Termene (40).
  if (i.open > 0 && i.overdue > 0) {
    const lost = round(40 * Math.min(1, i.overdue / i.open));
    if (lost > 0) reasons.push({ key: 'overdue', lost, overdue: i.overdue, open: i.open });
  }

  // Viteză (25).
  if (i.avgDays === null) {
    // Nicio rezolvare încă: neutru dacă nici n-a primit sesizări, altfel jumătate.
    if (i.open > 0) reasons.push({ key: 'noResolutions', lost: 12 });
  } else if (i.avgDays > 3) {
    const lost = round(25 * Math.min(1, (i.avgDays - 3) / 12));
    if (lost > 0) reasons.push({ key: 'slow', lost, days: Math.round(i.avgDays * 10) / 10 });
  }

  // Activitate (15).
  if (i.daysSinceLogin === null || i.daysSinceLogin > 14) {
    reasons.push({ key: 'inactive', lost: 15, days: i.daysSinceLogin });
  } else if (i.daysSinceLogin > 7) {
    reasons.push({ key: 'inactive', lost: 8, days: i.daysSinceLogin });
  }

  // Mulțumire (10).
  const answers = i.satisfied + i.unsatisfied;
  if (answers === 0) {
    reasons.push({ key: 'noFeedback', lost: 5 });
  } else if (i.unsatisfied > 0) {
    const lost = round(10 * (i.unsatisfied / answers));
    if (lost > 0) {
      reasons.push({ key: 'unsatisfied', lost, percent: round((i.unsatisfied / answers) * 100) });
    }
  }

  // Administrator (10).
  if (i.activeAdmins === 0) reasons.push({ key: 'noAdmin', lost: 10 });

  reasons.sort((a, b) => b.lost - a.lost);
  const score = Math.max(0, 100 - reasons.reduce((s, r) => s + r.lost, 0));
  return { score, level: score >= 75 ? 'good' : score >= 50 ? 'warning' : 'critical', reasons };
}
