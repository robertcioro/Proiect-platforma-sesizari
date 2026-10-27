import { describe, expect, it } from 'vitest';
import { healthScore, type HealthInput } from '../src/platform/health.js';

const perfect: HealthInput = {
  open: 10,
  overdue: 0,
  avgDays: 2,
  daysSinceLogin: 1,
  satisfied: 8,
  unsatisfied: 0,
  activeAdmins: 1,
};

describe('scorul de sănătate', () => {
  it('totul bine: 100, verde, fără motive', () => {
    expect(healthScore(perfect)).toEqual({ score: 100, level: 'good', reasons: [] });
  });

  it('întârzieri, lentoare, inactivitate: puncte pierdute, cu motive ordonate după impact', () => {
    const h = healthScore({ ...perfect, overdue: 5, avgDays: 9, daysSinceLogin: 20 });
    expect(h.reasons.map((r) => r.key)).toEqual(['overdue', 'inactive', 'slow']);
    expect(h.reasons[0]).toEqual({ key: 'overdue', lost: 20, overdue: 5, open: 10 });
    // 100 − 20 (jumătate întârziate) − 15 (inactivi) − 13 (9 zile) = 52
    expect(h.score).toBe(52);
    expect(h.level).toBe('warning');
  });

  it('fără administrator și fără activitate: roșu', () => {
    const h = healthScore({
      open: 4,
      overdue: 4,
      avgDays: null,
      daysSinceLogin: null,
      satisfied: 0,
      unsatisfied: 0,
      activeAdmins: 0,
    });
    expect(h.level).toBe('critical');
    expect(h.score).toBe(100 - 40 - 12 - 15 - 5 - 10);
  });

  it('o instituție nouă, fără sesizări: nu e penalizată pentru lipsa rezolvărilor', () => {
    const h = healthScore({ ...perfect, open: 0, avgDays: null, satisfied: 0 });
    expect(h.reasons.map((r) => r.key)).toEqual(['noFeedback']);
    expect(h.score).toBe(95);
  });
});
