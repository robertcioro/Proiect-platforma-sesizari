/*
 * Teste de atac (ca un hacker, doar pe date fictive): fiecare rută a serverului e încercată
 * din altă primărie, cu un rol prea mic, fără cont, cu parametri și corpuri „otrăvite”, cu
 * fișiere false și cu cookie-uri falsificate. Lista rutelor se ia automat din server, deci o
 * rută nouă intră singură în aceste verificări.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  altchaPayload,
  citizenEmail,
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sendConfirmed,
  startApp,
} from './helpers.js';

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

type Agent = ReturnType<typeof request.agent>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Route {
  method: Method;
  path: string;
}

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let routes: Route[];
let admin: Agent;
let operator: Agent;
let fieldWorker: Agent;
let owner: Agent;

/** Obiectele Primăriei Sud, pe care personalul Primăriei Nord încearcă să le atingă. */
const south = {} as {
  reportId: string;
  attachmentId: string;
  userId: string;
  departmentId: string;
  categoryId: string;
  templateId: string;
  passkeyId: string;
};
let northReportId: string;

const http = () => request(server as never);

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());

  const inst = app.getHttpAdapter().getInstance();
  const router = inst.router ?? inst._router;
  routes = router.stack
    .filter((l: { route?: unknown }) => l.route)
    .flatMap((l: { route: { path: string; methods: Record<string, boolean> } }) =>
      Object.keys(l.route.methods).map((m) => ({ method: m as Method, path: l.route.path })),
    );

  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
  operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
  fieldWorker = await loginFully(
    server,
    await createUser(db, config, { role: 'field_worker', withTotp: true }),
  );
  owner = await loginFully(
    server,
    await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
  );

  const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } })
    .jpeg()
    .toBuffer();
  const sent = await sendConfirmed(
    app,
    http()
      .post(`/public/institutions/${DEMO.south.slug}/reports`)
      .field('categoryId', DEMO.south.categoryId)
      .field('lat', '46.18')
      .field('lng', '21.31')
      .attach('photo', photo, { filename: 'p.jpg', contentType: 'image/jpeg' })
      .expect(201),
  );
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.code, sent.body.code),
        eq(schema.reports.institutionId, DEMO.south.institutionId),
      ),
    );
  south.reportId = r!.id;
  const [a] = await db
    .select({ id: schema.attachments.id })
    .from(schema.attachments)
    .where(eq(schema.attachments.reportId, south.reportId));
  south.attachmentId = a!.id;
  const southUser = await createUser(db, config, { institution: DEMO.south, withTotp: true });
  south.userId = southUser.id;
  const first = async <T extends { id: unknown; institutionId: unknown }>(table: T) => {
    const [row] = await db
      .select({ id: table.id as never })
      .from(table as never)
      .where(eq(table.institutionId as never, DEMO.south.institutionId))
      .limit(1);
    return (row as unknown as { id: string }).id;
  };
  south.departmentId = await first(schema.departments);
  south.categoryId = await first(schema.categories);
  south.templateId = await first(schema.responseTemplates);
  const [pk] = await db
    .insert(schema.userPasskeys)
    .values({
      institutionId: DEMO.south.institutionId,
      userId: south.userId,
      credentialId: randomBytes(16).toString('base64url'),
      publicKey: 'x',
      name: 'Cheia Sud',
    })
    .returning({ id: schema.userPasskeys.id });
  south.passkeyId = pk!.id;

  const n = await sendConfirmed(
    app,
    http()
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .expect(201),
  );
  const [nr] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.code, n.body.code),
        eq(schema.reports.institutionId, DEMO.north.institutionId),
      ),
    );
  northReportId = nr!.id;
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

function send(agent: Agent | ReturnType<typeof http>, r: Route, path: string, body?: unknown) {
  const req = (agent as Agent)[r.method](path);
  return body === undefined || r.method === 'get' ? req : req.send(body as object);
}

const ok = (status: number) => status >= 200 && status < 300;

/** Niciun răspuns nu dezvăluie cod, căi de fișiere sau urme de erori interne. */
function expectNoLeak(res: request.Response) {
  const text = res.text ?? '';
  expect(text).not.toMatch(/\bat [\w.<>]+ \(|node_modules|\/Users\/|\.ts:\d+|"stack"/);
}

describe('altă primărie: personalul Nord nu poate citi sau modifica nimic din Sud', () => {
  const bodies: Array<[RegExp, (s: typeof south) => unknown]> = [
    [/\/reports\/:id\/actions$/, () => ({ type: 'validate', expectedStatus: 'new' })],
    [/\/reports\/:id\/merge$/, () => ({ intoId: northReportId, expectedStatus: 'new' })],
    [/\/reports\/:id\/visibility$/, () => ({ isPublic: true })],
    [/\/admin\/users\/:id$/, () => ({ isActive: false, role: 'admin' })],
    [/\/admin\/departments\/:id$/, () => ({ name: 'Preluat de Nord' })],
    [/\/admin\/categories\/:id$/, () => ({ name: 'Preluat de Nord' })],
    [/\/admin\/templates\/:id$/, () => ({ title: 'Preluat', body: 'Preluat de Nord' })],
    [/\/field\/tasks\/:id\/notes$/, () => ({ text: 'Notă străină' })],
  ];

  function targetsFor(path: string): string[] {
    const ids = [
      south.reportId,
      south.userId,
      south.departmentId,
      south.categoryId,
      south.templateId,
      south.passkeyId,
    ];
    return ids.map((id) =>
      path
        .replace(':attachmentId', south.attachmentId)
        .replace(':userId', south.userId)
        .replace(':id', id),
    );
  }

  it('toate rutele personalului cu identificator: niciun răspuns de succes', async () => {
    const staffRoutes = routes.filter(
      (r) =>
        r.path.includes(':') && !r.path.startsWith('/public') && !r.path.startsWith('/platform'),
    );
    expect(staffRoutes.length).toBeGreaterThan(20);
    const leaks: string[] = [];
    for (const r of staffRoutes) {
      const body = bodies.find(([re]) => re.test(r.path))?.[1](south) ?? {};
      for (const agent of [admin, operator, fieldWorker]) {
        for (const path of targetsFor(r.path)) {
          const res = await send(agent, r, path, body);
          if (ok(res.status)) leaks.push(`${r.method.toUpperCase()} ${path} → ${res.status}`);
          expect(res.status).toBeLessThan(500);
          expectNoLeak(res);
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it('datele Primăriei Sud au rămas neatinse', async () => {
    const [r] = await db
      .select({ status: schema.reports.status, isPublic: schema.reports.isPublic })
      .from(schema.reports)
      .where(eq(schema.reports.id, south.reportId));
    expect(r).toEqual({ status: 'new', isPublic: false });
    const [u] = await db
      .select({ isActive: schema.users.isActive, role: schema.users.role })
      .from(schema.users)
      .where(eq(schema.users.id, south.userId));
    expect(u).toEqual({ isActive: true, role: 'operator' });
    for (const [table, id] of [
      [schema.departments, south.departmentId],
      [schema.categories, south.categoryId],
    ] as const) {
      const [row] = await db.select({ name: table.name }).from(table).where(eq(table.id, id));
      expect(row!.name).not.toBe('Preluat de Nord');
    }
    const keys = await db
      .select()
      .from(schema.userPasskeys)
      .where(eq(schema.userPasskeys.id, south.passkeyId));
    expect(keys).toHaveLength(1);
  });

  it('un antet sau un câmp „institutionId” nu schimbă primăria', async () => {
    const res = await operator
      .get('/reports')
      .set('X-Institution-Id', DEMO.south.institutionId)
      .query({ institutionId: DEMO.south.institutionId })
      .expect(200);
    expect(res.body.map((x: { id: string }) => x.id)).not.toContain(south.reportId);
  });
});

describe('rol prea mic: nicio rută peste drepturile lui', () => {
  const fill = (path: string) =>
    path.replace(/:[a-zA-Z]+/g, (p) => (p === ':slug' ? DEMO.north.slug : randomUUID()));

  it('operatorul și executantul nu ajung la administrare sau la platformă', async () => {
    const adminRoutes = routes.filter(
      (r) => r.path.startsWith('/admin') || r.path.startsWith('/platform'),
    );
    expect(adminRoutes.length).toBeGreaterThan(30);
    const leaks: string[] = [];
    for (const r of adminRoutes) {
      for (const [who, agent] of [
        ['operator', operator],
        ['executant', fieldWorker],
      ] as const) {
        const res = await send(agent, r, fill(r.path), {});
        if (ok(res.status)) leaks.push(`${who}: ${r.method.toUpperCase()} ${r.path}`);
        expect(res.status).toBeLessThan(500);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('executantul vede doar sarcinile lui, nu lista sesizărilor sau oamenii', async () => {
    for (const path of ['/reports', '/reports/stats', '/staff', '/response-templates']) {
      expect(ok((await fieldWorker.get(path)).status)).toBe(false);
    }
    expect(ok((await fieldWorker.get(`/reports/${northReportId}`)).status)).toBe(false);
  });

  it('adminul unei primării nu ajunge la rutele platformei', async () => {
    const leaks: string[] = [];
    for (const r of routes.filter((x) => x.path.startsWith('/platform'))) {
      const res = await send(admin, r, fill(r.path), {});
      if (ok(res.status)) leaks.push(`${r.method.toUpperCase()} ${r.path}`);
    }
    expect(leaks).toEqual([]);
  });
});

describe('fără cont', () => {
  // Publice prin natura lor: linkul din invitație, „Am uitat parola” (cu token sau cu email) și
  // linkul de confirmare a emailului nou (cu token).
  const PUBLIC = [
    /^\/health(\/ready)?$/,
    /^\/public\//,
    /^\/auth\/login$/,
    /^\/auth\/invitations\//,
    /^\/auth\/password-reset/,
    /^\/auth\/email-change\//,
    // Contul de cetățean: crearea, confirmarea și intrarea (restul cer sesiunea de cetățean).
    /^\/citizen\/(register|verify|login|login-link|password-reset)(\/|$)/,
  ];

  it('toate rutele care nu sunt publice cer autentificare (401)', async () => {
    const wrong: string[] = [];
    for (const r of routes.filter((x) => !PUBLIC.some((re) => re.test(x.path)))) {
      const path = r.path.replace(/:[a-zA-Z]+/g, () => randomUUID());
      const res = await send(http(), r, path, {});
      if (res.status !== 401) wrong.push(`${r.method.toUpperCase()} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('un cookie inventat, unul modificat sau unul după ieșire nu deschid nimic', async () => {
    await http()
      .get('/auth/me')
      .set('Cookie', `sid=${randomBytes(32).toString('base64url')}`)
      .expect(401);
    await http().get('/auth/me').set('Cookie', 'sid=../../etc/passwd').expect(401);
    await http()
      .get('/auth/me')
      .set('Cookie', `sid=${'A'.repeat(5000)}`)
      .expect(401);

    const user = await createUser(db, config, { withTotp: true });
    const agent = await loginFully(server, user);
    const cookie = (
      agent as unknown as { jar: { getCookie: (n: string, o: object) => { value: string } } }
    ).jar.getCookie('sid', {
      domain: '127.0.0.1',
      path: '/',
      secure: false,
      script: false,
    });
    await agent.post('/auth/logout').expect(204);
    await http().get('/auth/me').set('Cookie', `sid=${cookie.value}`).expect(401);
  });
});

describe('parametri și corpuri „otrăvite”: niciodată eroare internă', () => {
  const EVIL_PARAMS = [
    '..%2F..%2Fetc%2Fpasswd',
    "' OR '1'='1",
    '%00',
    '<script>alert(1)</script>',
    'a'.repeat(3000),
    '00000000-0000-0000-0000-000000000000',
    '%F0%9F%92%A9',
  ];
  const EVIL_BODIES: unknown[] = [
    [],
    'text',
    { __proto__: { isAdmin: true }, constructor: { prototype: { isAdmin: true } } },
    { a: JSON.parse('['.repeat(500) + ']'.repeat(500)) },
    { name: 'x'.repeat(60_000), email: 'a@b.c', code: '123456' },
    { id: { $ne: null }, email: { $gt: '' }, expectedStatus: ['new'] },
    { type: 'validate', expectedStatus: 'new', note: "'; DROP TABLE reports; --" },
  ];

  it('parametrii ciudați în adrese → 4xx, fără detalii interne', async () => {
    for (const r of routes.filter((x) => x.path.includes(':'))) {
      for (const evil of EVIL_PARAMS) {
        const path = r.path.replace(/:[a-zA-Z]+/g, evil);
        const agent = r.path.startsWith('/platform') ? owner : admin;
        const res = await send(agent, r, path, {});
        expect(res.status, `${r.method} ${path}`).toBeLessThan(500);
        expectNoLeak(res);
      }
    }
  });

  it('corpurile ciudate la toate modificările → 4xx, fără detalii interne', async () => {
    const writes = routes.filter(
      (r) => r.method !== 'get' && !['/auth/logout', '/auth/login'].includes(r.path),
    );
    for (const r of writes) {
      const path = r.path.replace(/:[a-zA-Z]+/g, (p) =>
        p === ':slug' ? DEMO.north.slug : randomUUID(),
      );
      const agent = r.path.startsWith('/platform') ? owner : admin;
      for (const body of EVIL_BODIES) {
        const res = await agent[r.method](path)
          .set('Content-Type', 'application/json')
          .send(JSON.stringify(body));
        expect(
          res.status,
          `${r.method} ${r.path} ${JSON.stringify(body).slice(0, 40)}`,
        ).toBeLessThan(500);
        expectNoLeak(res);
      }
    }
  });

  it('un corp JSON uriaș (peste 100 KB) e refuzat înainte de prelucrare', async () => {
    const res = await admin
      .post('/admin/departments')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'x'.repeat(200_000) }));
    expect(res.status).toBe(413);
  });

  it('JSON stricat → 400, fără detalii interne', async () => {
    const res = await admin
      .post('/admin/departments')
      .set('Content-Type', 'application/json')
      .send('{"name": "abc", ');
    expect(res.status).toBe(400);
    expectNoLeak(res);
  });
});

describe('formularul public: câmpuri în plus și texte periculoase', () => {
  it('câmpurile în plus (status, instituție, număr de înregistrare) sunt ignorate', async () => {
    const res = await http()
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('email', citizenEmail())
      .field('altcha', await altchaPayload(server))
      .field('status', 'resolved')
      .field('institutionId', DEMO.south.institutionId)
      .field('registrationNumber', '1')
      .expect(201);
    const [r] = await db
      .select({
        status: schema.reports.status,
        institutionId: schema.reports.institutionId,
        registrationNumber: schema.reports.registrationNumber,
      })
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.code, res.body.code),
          eq(schema.reports.institutionId, DEMO.north.institutionId),
        ),
      );
    expect(r).toEqual({
      status: 'new',
      institutionId: DEMO.north.institutionId,
      registrationNumber: null,
    });
  });

  it('textele cu cod HTML, SQL sau caractere de control se salvează ca text simplu', async () => {
    const evil = `<img src=x onerror=alert(1)> '; DROP TABLE reports; -- ‮\u0000`;
    const res = await http()
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('description', evil)
      .field('email', citizenEmail())
      .field('altcha', await altchaPayload(server));
    // Caracterul „nul” e refuzat politicos; restul textului ar fi fost salvat ca text simplu.
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_characters');
    const clean = await http()
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('description', evil.replace('\u0000', ''))
      .field('email', citizenEmail())
      .field('altcha', await altchaPayload(server))
      .expect(201);
    const [saved] = await db
      .select({ description: schema.reports.description })
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.code, clean.body.code),
          eq(schema.reports.institutionId, DEMO.north.institutionId),
        ),
      );
    expect(saved!.description).toBe(evil.replace('\u0000', '').trim());
    // Tabela există încă: textul a fost păstrat exact, nu executat.
    const rows = await db.select({ id: schema.reports.id }).from(schema.reports).limit(1);
    expect(rows).toHaveLength(1);
  });

  it('o locație din afara României sau coordonate absurde → 400', async () => {
    for (const [lat, lng] of [
      ['48.85', '2.35'],
      ['1e308', '1e308'],
      ['NaN', 'NaN'],
      ['-91', '0'],
    ]) {
      const res = await http()
        .post(`/public/institutions/${DEMO.north.slug}/reports`)
        .field('categoryId', DEMO.north.categoryId)
        .field('lat', lat!)
        .field('lng', lng!)
        .field('email', citizenEmail())
        .field('altcha', await altchaPayload(server));
      expect(res.status, `${lat},${lng}`).toBe(400);
    }
  });
});

describe('fișiere false', () => {
  async function upload(file: Buffer, filename: string, contentType: string) {
    return http()
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('email', citizenEmail())
      .field('altcha', await altchaPayload(server))
      .attach('photo', file, { filename, contentType });
  }

  it('un program redenumit „poza.jpg” → refuzat', async () => {
    const exe = Buffer.concat([Buffer.from('MZ\x90\x00\x03'), randomBytes(2000)]);
    const res = await upload(exe, 'poza.jpg', 'image/jpeg');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_photo');
  });

  it('un SVG (poate conține cod) → refuzat', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect((await upload(svg, 'poza.jpg', 'image/jpeg')).status).toBe(400);
  });

  it('o „bombă” de pixeli (fișier mic, imagine uriașă) → refuzată, fără a bloca serverul', async () => {
    const bomb = await sharp({
      create: { width: 12_000, height: 12_000, channels: 3, background: '#000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const started = Date.now();
    const res = await upload(bomb, 'poza.png', 'image/png');
    expect(res.status).toBe(400);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('o poză cu cod HTML lipit la final: se salvează doar imaginea, refăcută de la zero', async () => {
    const jpg = await sharp({
      create: { width: 50, height: 50, channels: 3, background: '#a33' },
    })
      .jpeg()
      .toBuffer();
    const polyglot = Buffer.concat([jpg, Buffer.from('<html><script>alert(1)</script></html>')]);
    const res = await upload(polyglot, 'poza.jpg', 'image/jpeg');
    expect(res.status).toBe(201);
    const [r] = await db
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.code, res.body.code),
          eq(schema.reports.institutionId, DEMO.north.institutionId),
        ),
      );
    const [a] = await db
      .select({ key: schema.attachments.storageKey, type: schema.attachments.contentType })
      .from(schema.attachments)
      .where(eq(schema.attachments.reportId, r!.id));
    expect(a!.type).toBe('image/jpeg');
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const stored = await readFile(join(config.storageDir, a!.key));
    expect(stored.includes(Buffer.from('<script>'))).toBe(false);
  });
});

describe('limitele de încercări nu pot fi ocolite', () => {
  it('schimbarea antetului X-Forwarded-For nu dă încercări noi la intrare', async () => {
    const limited = await startApp({ LOGIN_RATE_LIMIT_PER_MINUTE: '3' });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await request(limited.server as never)
          .post('/auth/login')
          .set('X-Forwarded-For', `10.0.0.${i}`)
          .send({ email: 'nimeni@example.test', password: 'gresit' });
        statuses.push(res.status);
      }
      expect(statuses.slice(-2)).toEqual([429, 429]);
    } finally {
      await limited.app.close();
    }
  });
});
