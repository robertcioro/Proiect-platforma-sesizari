import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import type { InstitutionStats } from '../src/platform/platform-stats.service.js';
import { plural, weeklyReport } from '../src/platform/weekly-report.js';
import { WeeklyReportService } from '../src/platform/weekly-report.service.js';
import { createUser, ownerDb, sentMail, startApp } from './helpers.js';

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

describe('raportul de luni: textul', () => {
  it('numerale corecte în română', () => {
    expect(plural(1, 'sesizare', 'sesizări')).toBe('o sesizare');
    expect(plural(3, 'sesizare', 'sesizări')).toBe('3 sesizări');
    expect(plural(21, 'sesizare', 'sesizări')).toBe('21 de sesizări');
    expect(plural(112, 'sesizare', 'sesizări')).toBe('112 sesizări');
  });

  it('cifre, cel mai bun, cine are nevoie de atenție', () => {
    const base = {
      state: 'active',
      receivedPrev: 0,
      resolvedPrev: 0,
      overdue: 0,
      health: { score: 100, level: 'good', reasons: [] },
    } as unknown as InstitutionStats;
    const r = weeklyReport([
      { ...base, name: 'Primăria A', received: 30, receivedPrev: 20, resolved: 25, avgDays: 2.5 },
      {
        ...base,
        name: 'Primăria B',
        received: 10,
        resolved: 3,
        avgDays: 9,
        overdue: 12,
        health: {
          score: 48,
          level: 'critical',
          reasons: [{ key: 'overdue', lost: 30, overdue: 12, open: 16 }],
        },
      },
      {
        ...base,
        name: 'Primăria Nouă',
        state: 'draft',
        onboardingStep: 4,
        received: 0,
        resolved: 0,
        avgDays: null,
      },
    ] as InstitutionStats[]);
    expect(r.subject).toBe('Săptămâna pe platformă: 40 de sesizări, 28 de rezolvate');
    const text = r.paragraphs.join('\n');
    expect(text).toContain('au intrat 40 de sesizări (+100% față de săptămâna dinainte)');
    expect(text).toContain(
      'Cel mai bine s-a descurcat Primăria A: a rezolvat 25 de sesizări, în medie în 2,5 zile.',
    );
    expect(text).toContain('• Primăria B: scor 48/100, 12 sesizări întârziate.');
    expect(text).toContain('În pregătire: Primăria Nouă (pasul 4 din 7).');
  });
});

describe('raportul de luni: trimiterea', () => {
  let app: INestApplication;
  let config: AppConfig;
  let db: Db;
  let closeDb: () => Promise<void>;

  beforeAll(async () => {
    ({ app, config } = await startApp());
    ({ db, close: closeDb } = ownerDb());
  });
  afterAll(async () => {
    await app.close();
    await closeDb();
  });

  it('luni după ora 7, o singură dată pe săptămână, către proprietarii platformei', async () => {
    const owner = await createUser(db, config, { institution: PLATFORM, role: 'super_admin' });
    const service = app.get(WeeklyReportService);
    // O zi de luni (în viitor, ca să nu se suprapună cu alte rulări): 06:30 → prea devreme.
    const early = new Date('2099-01-05T04:30:00Z'); // 06:30 în România (iarna, UTC+2)
    const later = new Date('2099-01-05T06:30:00Z'); // 08:30
    const tuesday = new Date('2099-01-06T08:00:00Z');
    expect(await service.maybeSend(early)).toBe(0);
    expect(await service.maybeSend(tuesday)).toBe(0);
    expect(await service.maybeSend(later)).toBeGreaterThanOrEqual(1);
    expect(sentMail(app).lastTo(owner.email)!.subject).toMatch(/^Săptămâna pe platformă: /);
    expect(sentMail(app).lastTo(owner.email)!.text).toContain('/platforma');
    expect(await service.maybeSend(later)).toBe(0);

    // Curățenie: rezervarea săptămânii de test nu rămâne în bază.
    await db
      .delete(schema.dailyDigests)
      .where(
        and(
          eq(schema.dailyDigests.institutionId, PLATFORM_INSTITUTION_ID),
          eq(schema.dailyDigests.day, 'week-2099-01-05'),
        ),
      );
  });
});
