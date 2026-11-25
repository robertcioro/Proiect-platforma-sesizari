import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvCell } from '../src/admin/dashboard.controller.js';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Awaited<ReturnType<typeof loginFully>>;
let adminId: string;

// O perioadă din trecut, folosită doar de acest fișier (celelalte teste creează sesizări „azi”).
const FROM = '2024-03-01';
const TO = '2024-03-10';

/** Sesizare fictivă cu date alese (ora României = UTC+2 în martie). */
async function seedReport(
  institution: DemoInstitution,
  opts: {
    code: string;
    createdAt: string;
    dueAt: string;
    lat?: number;
    lng?: number;
    resolvedAt?: string;
    status?: 'new' | 'resolved' | 'rejected' | 'in_progress';
    description?: string;
    feedback?: 'satisfied' | 'unsatisfied';
  },
) {
  const [r] = await db
    .insert(schema.reports)
    .values({
      institutionId: institution.institutionId,
      code: opts.code,
      categoryId: institution.categoryId,
      departmentId: institution.departmentId,
      status: opts.status ?? (opts.resolvedAt ? 'resolved' : 'new'),
      description: opts.description ?? null,
      reporterEmail: 'secret-cetatean@example.test',
      location: { x: opts.lng ?? 21.2272, y: opts.lat ?? 45.7537 },
      dueAt: new Date(opts.dueAt),
      createdAt: new Date(opts.createdAt),
      citizenFeedback: opts.feedback ?? null,
      citizenFeedbackAt: opts.feedback ? new Date(opts.resolvedAt ?? opts.createdAt) : null,
    })
    .returning({ id: schema.reports.id });
  if (opts.resolvedAt) {
    await db.insert(schema.reportStatusHistory).values({
      institutionId: institution.institutionId,
      reportId: r!.id,
      fromStatus: 'in_progress',
      toStatus: 'resolved',
      createdAt: new Date(opts.resolvedAt),
    });
  }
  if (opts.status === 'rejected') {
    await db.insert(schema.reportStatusHistory).values({
      institutionId: institution.institutionId,
      reportId: r!.id,
      fromStatus: 'new',
      toStatus: 'rejected',
      createdAt: new Date(opts.createdAt),
    });
  }
  return r!.id;
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  const user = await createUser(db, config, { role: 'admin', withTotp: true });
  adminId = user.id;
  admin = await loginFully(server, user);

  // Ziua 1 martie: două primite (una la 23:30 ora României = 21:30 UTC, tot pe 1 martie).
  await seedReport(DEMO.north, {
    code: 'SZ-2024-900001',
    createdAt: '2024-03-01T08:00:00Z',
    dueAt: '2024-03-05T08:00:00Z',
    resolvedAt: '2024-03-03T08:00:00Z', // la termen, 2 zile
    feedback: 'satisfied',
    description: '=HYPERLINK("http://rau.example")',
  });
  await seedReport(DEMO.north, {
    code: 'SZ-2024-900002',
    createdAt: '2024-03-01T21:30:00Z',
    dueAt: '2024-03-02T21:30:00Z',
    resolvedAt: '2024-03-05T21:30:00Z', // întârziată, 4 zile
    lat: 45.7538,
    lng: 21.2273, // aceeași zonă ca prima
    feedback: 'unsatisfied',
  });
  // Comentariul cetățeanului nemulțumit (ca la redeschiderea din pagina de urmărire).
  const [unhappy] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(eq(schema.reports.code, 'SZ-2024-900002'));
  await db.insert(schema.reportNotes).values({
    institutionId: DEMO.north.institutionId,
    reportId: unhappy!.id,
    authorUserId: null,
    text: 'Groapa a fost doar acoperită cu pietriș.',
  });
  // 22:30 UTC pe 9 martie = 00:30 pe 10 martie în România → intră în ziua de 10.
  await seedReport(DEMO.north, {
    code: 'SZ-2024-900003',
    createdAt: '2024-03-09T22:30:00Z',
    dueAt: '2024-03-12T22:30:00Z',
    status: 'rejected',
    lat: 45.7,
    lng: 21.3,
  });
  // În afara perioadei (11 martie, ora României) – nu se numără.
  await seedReport(DEMO.north, {
    code: 'SZ-2024-900004',
    createdAt: '2024-03-10T22:30:00Z',
    dueAt: '2024-03-12T22:30:00Z',
  });
  // Altă primărie, în aceeași perioadă – nu se vede.
  await seedReport(DEMO.south, {
    code: 'SZ-2024-900005',
    createdAt: '2024-03-02T08:00:00Z',
    dueAt: '2024-03-05T08:00:00Z',
  });
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

describe('dashboard', () => {
  it('doar adminul are acces; operatorul primește 403, fără login 401', async () => {
    await request(server as never)
      .get('/admin/dashboard')
      .expect(401);
    const operator = await loginFully(
      server,
      await createUser(db, config, { role: 'operator', withTotp: true }),
    );
    await operator.get('/admin/dashboard').expect(403);
    await operator.get('/admin/reports.csv').expect(403);
  });

  it('cifrele perioadei: primite, rezolvate, la termen, timp mediu, respinse', async () => {
    const body = (await admin.get(`/admin/dashboard?from=${FROM}&to=${TO}`).expect(200)).body;
    expect(body.period).toEqual({ from: FROM, to: TO });
    expect(body.totals).toMatchObject({
      received: 3,
      resolved: 2,
      resolutionRate: 66.7,
      onTimeRate: 50,
      avgResolutionDays: 3,
      rejectedOrRedirected: 1,
      satisfied: 1,
      unsatisfied: 1,
    });
  });

  it('pe zile, în ora României (miezul nopții nu mută sesizarea în altă zi)', async () => {
    const { daily } = (await admin.get(`/admin/dashboard?from=${FROM}&to=${TO}`).expect(200)).body;
    expect(daily).toHaveLength(10);
    expect(daily[0]).toEqual({ day: '2024-03-01', received: 2, resolved: 0 });
    expect(daily[2]).toEqual({ day: '2024-03-03', received: 0, resolved: 1 });
    // 21:30 UTC = 23:30 în România → tot pe 5 martie.
    expect(daily[4]).toEqual({ day: '2024-03-05', received: 0, resolved: 1 });
    expect(daily[5]).toEqual({ day: '2024-03-06', received: 0, resolved: 0 });
    expect(daily[9]).toEqual({ day: '2024-03-10', received: 1, resolved: 0 });
  });

  it('satisfacția: pe categorii și ce spun cetățenii nemulțumiți (cu comentariul lor)', async () => {
    const body = (await admin.get(`/admin/dashboard?from=${FROM}&to=${TO}`).expect(200)).body;
    expect(body.byCategory[0]).toMatchObject({ name: 'Drumuri', satisfied: 1, unsatisfied: 1 });
    expect(body.complaints).toEqual([
      expect.objectContaining({
        code: 'SZ-2024-900002',
        category: 'Drumuri',
        comment: 'Groapa a fost doar acoperită cu pietriș.',
      }),
    ]);
    // Fără emailul cetățeanului.
    expect(JSON.stringify(body.complaints)).not.toContain('secret-cetatean');
  });

  it('pe categorii și departamente; categoriile fără sesizări apar cu zero', async () => {
    const body = (await admin.get(`/admin/dashboard?from=${FROM}&to=${TO}`).expect(200)).body;
    expect(body.byCategory[0]).toMatchObject({
      name: 'Drumuri',
      received: 3,
      resolved: 2,
      avgResolutionDays: 3,
    });
    expect(body.byCategory.length).toBeGreaterThanOrEqual(6);
    expect(body.byCategory.at(-1).received).toBe(0);
    // Pe căi: toate apar (și cele cu zero); aici, toate din portal.
    expect(body.byChannel).toEqual([
      { channel: 'online', received: 3 },
      { channel: 'phone', received: 0 },
      { channel: 'counter', received: 0 },
      { channel: 'paper', received: 0 },
      { channel: 'email', received: 0 },
    ]);
    expect(
      body.byDepartment.find((d: { name: string }) => d.name === 'Drumuri și trotuare'),
    ).toMatchObject({ assigned: 3, resolved: 2 });
  });

  it('harta zonelor: punctele apropiate sunt grupate, cele mai dese primele', async () => {
    const { heatmap } = (await admin.get(`/admin/dashboard?from=${FROM}&to=${TO}`).expect(200))
      .body;
    expect(heatmap).toHaveLength(2);
    expect(heatmap[0].count).toBe(2);
    expect(heatmap[0].lat).toBeCloseTo(45.754, 2);
    expect(heatmap[1].count).toBe(1);
  });

  it('centrul hărții vine din setările primăriei', async () => {
    const { map } = (await admin.get(`/admin/dashboard?from=${FROM}&to=${TO}`).expect(200)).body;
    expect(map).toEqual({ lat: 45.7537, lng: 21.2257, zoom: 14 });
  });

  it('perioadă invalidă → 400', async () => {
    await admin.get('/admin/dashboard?from=2024-03-10&to=2024-03-01').expect(400);
    await admin.get('/admin/dashboard?from=2022-01-01&to=2024-01-01').expect(400);
    await admin.get('/admin/dashboard?from=ieri').expect(400);
  });

  it('fără perioadă: ultimele 30 de zile', async () => {
    const { period, daily } = (await admin.get('/admin/dashboard').expect(200)).body;
    expect(daily).toHaveLength(30);
    expect(daily.at(-1).day).toBe(period.to);
  });
});

describe('export CSV', () => {
  it('Excel-friendly, fără emailul cetățeanului, cu protecție la formule; se notează în jurnal', async () => {
    const res = await admin
      .get(`/admin/reports.csv?from=${FROM}&to=${TO}`)
      .buffer(true)
      .parse((r, cb) => {
        let s = '';
        r.setEncoding('utf8');
        r.on('data', (c: string) => (s += c));
        r.on('end', () => cb(null, s));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain(`sesizari_${FROM}_${TO}.csv`);
    expect(res.headers['cache-control']).toContain('no-store');
    const text = res.body as string;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trim().split('\r\n');
    expect(lines[0]).toContain('"Număr";"Nr. înregistrare";"Primită";"Cale";"Status"');
    expect(lines).toHaveLength(4); // antet + 3 sesizări
    // (Sesizările din acest test sunt create direct în bază, fără număr de înregistrare.)
    expect(text).toContain('"SZ-2024-900001";;"2024-03-01 10:00";"Portal";"Rezolvată"');
    expect(text).toContain('"\'=HYPERLINK(""http://rau.example"")"');
    expect(text).toContain('"mulțumit"');
    expect(text).not.toContain('secret-cetatean');
    expect(text).not.toContain('SZ-2024-900004');
    expect(text).not.toContain('SZ-2024-900005');

    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.actorUserId, adminId),
          eq(schema.auditLog.action, 'report.exported'),
        ),
      );
    expect(entry?.metadata).toEqual({ from: FROM, to: TO, rows: 3 });
  });

  it('celulele CSV: ghilimele dublate, formulele neutralizate, gol pentru lipsă', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell('a "b"; c')).toBe('"a ""b""; c"');
    expect(csvCell('+40 722')).toBe('"\'+40 722"');
    expect(csvCell('-1')).toBe('"\'-1"');
    expect(csvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
    expect(csvCell(12)).toBe('"12"');
  });
});
