import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { firstValueFrom, filter, timeout } from 'rxjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { PlatformStatsService } from '../src/platform/platform-stats.service.js';
import { PulseService } from '../src/platform/pulse.service.js';
import { createUser, DEMO, loginFully, ownerDb, startApp, verifiedEmail } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let platform: request.Agent;
const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;
type Inst = DemoInstitution & { categoryId: string };
let inst: Inst;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  const institutionId = randomUUID();
  const slug = `tablou-${Date.now()}`;
  await db.insert(schema.institutions).values({
    id: institutionId,
    slug,
    name: 'Primăria Tablou',
    settings: { map: { lat: 45.75, lng: 21.22, zoom: 13 } },
  });
  const [c] = await db
    .insert(schema.categories)
    .values({ institutionId, name: 'Iluminat', slaHours: 240 })
    .returning({ id: schema.categories.id });
  inst = { institutionId, slug, categoryId: c!.id } as unknown as Inst;
  platform = await loginFully(
    server,
    await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
  );
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function submit(lat = '45.75123') {
  const { token } = await verifiedEmail(db, inst);
  return http()
    .post(`/public/institutions/${inst.slug}/reports`)
    .field('categoryId', inst.categoryId)
    .field('lat', lat)
    .field('lng', '21.22345')
    .field('emailToken', token)
    .expect(201);
}

describe('tabloul de bord al platformei', () => {
  it('doar proprietarul platformei', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    await admin.get('/platform/dashboard').expect(403);
  });

  it('cifre pe platformă și pe instituție, oameni pe roluri, scor de sănătate, alerte', async () => {
    await createUser(db, config, { institution: inst, role: 'operator', withTotp: true });
    await submit();
    await submit();
    const d = (await platform.get('/platform/dashboard?period=month').expect(200)).body;
    expect(d.period).toBe('month');
    expect(d.totals.received).toBeGreaterThanOrEqual(2);
    expect(d.months).toHaveLength(8);
    expect(d.roles.map((r: { role: string }) => r.role)).toEqual([
      'admin',
      'operator',
      'field_worker',
    ]);

    const mine = d.institutions.find((i: { id: string }) => i.id === inst.institutionId);
    expect(mine).toMatchObject({ name: 'Primăria Tablou', state: 'active', received: 2, open: 2 });
    expect(mine.health.score).toBeGreaterThan(0);
    expect(mine.health.score).toBeLessThanOrEqual(100);
    // Fără administrator activ: apare la „De verificat” și pierde puncte.
    expect(mine.health.reasons.map((r: { key: string }) => r.key)).toContain('noAdmin');
    expect(d.alerts).toContainEqual(
      expect.objectContaining({ key: 'noAdmin', institutionId: inst.institutionId }),
    );
    // Evenimentele recente: fără date personale, locul rotunjit.
    const ev = d.recent.find((e: { institution: string }) => e.institution === 'Primăria Tablou');
    expect(ev).toMatchObject({ kind: 'received', category: 'Iluminat', lat: 45.751, lng: 21.223 });
    expect(Object.keys(ev).sort()).toEqual(['at', 'category', 'institution', 'kind', 'lat', 'lng']);
  });

  it('pulsul: o sesizare confirmată apare imediat', async () => {
    const pulse = app.get(PulseService);
    const next = firstValueFrom(
      pulse.events$.pipe(
        filter((e) => e.institution === 'Primăria Tablou'),
        timeout(5000),
      ),
    );
    await submit('45.76');
    const e = await next;
    expect(e).toMatchObject({ kind: 'received', category: 'Iluminat', lat: 45.76 });
  });

  it('istoricul scorului: o fotografie pe zi; tabloul arată scorul de acum o săptămână', async () => {
    const weekAgo = new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10);
    await db
      .insert(schema.institutionHealthDaily)
      .values({ institutionId: inst.institutionId, day: weekAgo, score: 42 });
    expect(await app.get(PlatformStatsService).snapshot()).toBeGreaterThan(0);
    await app.get(PlatformStatsService).snapshot(); // a doua oară, aceeași zi: doar actualizează
    const rows = await db
      .select()
      .from(schema.institutionHealthDaily)
      .where(and(eq(schema.institutionHealthDaily.institutionId, inst.institutionId)));
    expect(rows).toHaveLength(2);
    const d = (await platform.get('/platform/dashboard').expect(200)).body;
    const mine = d.institutions.find((i: { id: string }) => i.id === inst.institutionId);
    expect(mine.scoreWeekAgo).toBe(42);
  });

  it('sănătatea tehnică: emailuri, stocare, erori, lucrări automate (doar proprietarul platformei)', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    await admin.get('/platform/system').expect(403);
    const s = (await platform.get('/platform/system').expect(200)).body;
    expect(s.emails).toEqual({
      sent24h: expect.any(Number),
      failed24h: expect.any(Number),
      retrying: expect.any(Number),
    });
    expect(s.emails.sent24h).toBeGreaterThan(0);
    expect(s.storage.dbBytes).toBeGreaterThan(0);
    expect(s).toMatchObject({ errors24h: expect.any(Number), backup: null });
    expect(Date.parse(s.startedAt)).not.toBeNaN();
  });
});
