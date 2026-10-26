import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { DEMO_CATEGORIES } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { DEMO, ownerDb, sentMail, startApp, verifiedEmail } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

const TIMISOARA = { lat: '45.7537', lng: '21.2257' };

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

/** Poză de test cu metadate sensibile: model de telefon și coordonate GPS. */
async function photoWithExif(width = 3000, height = 2000): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 90, b: 60 } } })
    .jpeg()
    .withExif({
      IFD0: { Make: 'TelefonTest', Model: 'Model-Secret' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '45/1 45/1 13/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '21/1 13/1 32/1',
      },
    })
    .toBuffer();
}

/**
 * Trimite o sesizare (cu un email deja confirmat, dacă nu se dă altul) și verifică statusul.
 * expected = 0: fără verificare.
 */
async function sendReport(
  expected: number,
  slug: string,
  fields: Record<string, string>,
  photo?: Buffer,
  filename = 'poza.jpg',
) {
  const institution = slug === DEMO.south.slug ? DEMO.south : DEMO.north;
  const all = { emailToken: (await verifiedEmail(db, institution)).token, ...fields };
  const req = http().post(`/public/institutions/${slug}/reports`);
  for (const [k, v] of Object.entries(all)) req.field(k, v);
  if (photo) req.attach('photo', photo, { filename, contentType: 'image/jpeg' });
  const res = await req;
  if (expected) expect(res.status).toBe(expected);
  return res;
}

async function reportByCode(code: string, institutionId: string = DEMO.north.institutionId) {
  const [r] = await db
    .select()
    .from(schema.reports)
    .where(and(eq(schema.reports.code, code), eq(schema.reports.institutionId, institutionId)));
  return r;
}

describe('lista publică de primării', () => {
  it('conține primăriile demo, sortate alfabetic, doar cu nume și slug', async () => {
    const res = await http().get('/public/institutions').expect(200);
    const slugs = res.body.map((i: { slug: string }) => i.slug);
    expect(slugs.indexOf(DEMO.north.slug)).toBeLessThan(slugs.indexOf(DEMO.south.slug));
    expect(Object.keys(res.body[0]).sort()).toEqual(['name', 'slug']);
  });

  it('pagina primăriei arată numele și categoriile ei', async () => {
    const res = await http().get(`/public/institutions/${DEMO.north.slug}`).expect(200);
    expect(res.body.name).toBe(DEMO.north.name);
    expect(res.body.categories.map((c: { name: string }) => c.name)).toEqual(
      DEMO_CATEGORIES.map((c) => c.name),
    );
    expect(res.body).not.toHaveProperty('institutionId');
  });

  it('pagina primăriei include centrul hărții', async () => {
    const res = await http().get(`/public/institutions/${DEMO.north.slug}`).expect(200);
    expect(res.body.map).toEqual(DEMO.north.map);
  });

  it('o primărie inexistentă → 404; un slug invalid → 400', async () => {
    await http().get('/public/institutions/nu-exista').expect(404);
    await http().get("/public/institutions/x'%3B--").expect(400);
  });
});

describe('trimiterea unei sesizări', () => {
  it('cu poză: sesizarea se salvează, iar poza NU mai conține locația GPS sau modelul telefonului', async () => {
    const original = await photoWithExif();
    // Controlul testului: poza trimisă CHIAR conține metadatele sensibile.
    expect((await sharp(original).metadata()).exif).toBeDefined();
    expect(original.includes(Buffer.from('Model-Secret'))).toBe(true);

    const res = await sendReport(
      201,
      DEMO.north.slug,
      { categoryId: DEMO.north.categoryId, ...TIMISOARA, description: 'Groapă mare în asfalt' },
      original,
    );
    expect(res.body).toEqual({
      code: expect.stringMatching(/^SZ-\d{4}-\d{6}$/),
      status: 'new',
      trackingToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      registration: expect.stringMatching(/^Nr\. \d+ \/ \d{2}\.\d{2}\.\d{4}$/),
      confirmed: true,
    });

    const report = (await reportByCode(res.body.code))!;
    expect(report.institutionId).toBe(DEMO.north.institutionId);
    expect(report.location).toEqual({ x: 21.2257, y: 45.7537 });
    expect(report.status).toBe('new');
    // Termen = acum + SLA-ul categoriei „Drumuri” (240 h).
    const expectedDue = report.createdAt.getTime() + 240 * 3_600_000;
    expect(Math.abs(report.dueAt.getTime() - expectedDue)).toBeLessThan(5_000);

    const history = await db
      .select()
      .from(schema.reportStatusHistory)
      .where(eq(schema.reportStatusHistory.reportId, report.id));
    expect(history).toMatchObject([{ fromStatus: null, toStatus: 'new', actorUserId: null }]);

    const [att] = await db
      .select()
      .from(schema.attachments)
      .where(eq(schema.attachments.reportId, report.id));
    expect(att).toMatchObject({
      kind: 'citizen',
      contentType: 'image/jpeg',
      width: 2048,
      height: 1365,
    });

    const stored = await readFile(join(resolve(config.storageDir), att!.storageKey));
    const meta = await sharp(stored).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
    expect(stored.includes(Buffer.from('Model-Secret'))).toBe(false);
  });

  it('fără poză: emailul confirmat se salvează (nepublic); cetățeanul primește confirmarea', async () => {
    const { email, token } = await verifiedEmail(db, DEMO.south, 'Cetatean.Sud@Example.TEST');
    const res = await sendReport(201, DEMO.south.slug, {
      categoryId: DEMO.south.categoryId,
      ...TIMISOARA,
      emailToken: token,
      description: '',
    });
    expect(res.body.trackingToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const report = (await reportByCode(res.body.code, DEMO.south.institutionId))!;
    expect(report.reporterEmail).toBe('cetatean.sud@example.test');
    expect(report.description).toBeNull();

    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toBe(`Sesizarea ${res.body.code} a fost primită`);
    expect(mail.text).toContain(`http://portal.test/demo-sud/urmarire/${res.body.trackingToken}`);
  });

  it('fără email confirmat nu se poate trimite; un token se folosește o singură dată', async () => {
    const base = { categoryId: DEMO.north.categoryId, ...TIMISOARA };
    const missing = await http()
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', base.categoryId)
      .field('lat', base.lat)
      .field('lng', base.lng);
    expect(missing.status).toBe(400);

    const { token } = await verifiedEmail(db, DEMO.north);
    await sendReport(201, DEMO.north.slug, { ...base, emailToken: token });
    const again = await sendReport(400, DEMO.north.slug, { ...base, emailToken: token });
    expect(again.body.code).toBe('email_not_verified');
  });

  it('un token de email al altei primării nu e valabil', async () => {
    const { token } = await verifiedEmail(db, DEMO.south);
    const res = await sendReport(400, DEMO.north.slug, {
      categoryId: DEMO.north.categoryId,
      ...TIMISOARA,
      emailToken: token,
    });
    expect(res.body.code).toBe('email_not_verified');
  });

  it('limita de sesizări pe zi pentru același email', async () => {
    const limited = await startApp({ REPORTS_PER_EMAIL_PER_DAY: '2' });
    try {
      const email = `limita-${Date.now()}@example.test`;
      const send = async () => {
        const { token } = await verifiedEmail(db, DEMO.north, email);
        return request(limited.server as never)
          .post(`/public/institutions/${DEMO.north.slug}/reports`)
          .field('categoryId', DEMO.north.categoryId)
          .field('lat', TIMISOARA.lat)
          .field('lng', TIMISOARA.lng)
          .field('emailToken', token);
      };
      expect((await send()).status).toBe(201);
      expect((await send()).status).toBe(201);
      const third = await send();
      expect(third.status).toBe(429);
      expect(third.body.code).toBe('daily_limit');
    } finally {
      await limited.app.close();
    }
  });

  it('numerele sunt consecutive pe primărie: SZ-<an>-000001, 000002…', async () => {
    const send = (inst: typeof DEMO.north | typeof DEMO.south) =>
      sendReport(201, inst.slug, { categoryId: inst.categoryId, ...TIMISOARA });
    const a1 = (await send(DEMO.north)).body.code as string;
    const b1 = (await send(DEMO.south)).body.code as string;
    const a2 = (await send(DEMO.north)).body.code as string;
    const num = (c: string) => Number(c.split('-')[2]);
    expect(num(a2)).toBe(num(a1) + 1);
    // Numerotarea primăriei Sud e separată (nu „sare” numere ale primăriei Nord).
    expect(b1.split('-')[1]).toBe(a1.split('-')[1]);
  });

  it('10 sesizări trimise simultan primesc 10 numere diferite, fără goluri', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        sendReport(0, DEMO.north.slug, { categoryId: DEMO.north.categoryId, ...TIMISOARA }),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(10).fill(201));
    const nums = responses
      .map((r) => Number((r.body.code as string).split('-')[2]))
      .sort((x, y) => x - y);
    expect(new Set(nums).size).toBe(10);
    expect(nums[9]! - nums[0]!).toBe(9);
  });

  it('adresa sau reperul scris de cetățean se salvează', async () => {
    const res = await sendReport(201, DEMO.north.slug, {
      categoryId: DEMO.north.categoryId,
      ...TIMISOARA,
      address: '  Lângă stația de tramvai Piața Victoriei ',
    });
    expect((await reportByCode(res.body.code))!.addressText).toBe(
      'Lângă stația de tramvai Piața Victoriei',
    );
  });

  it('categoria altei primării este refuzată', async () => {
    const res = await sendReport(400, DEMO.north.slug, {
      categoryId: DEMO.south.categoryId,
      ...TIMISOARA,
    });
    expect(res.body.code).toBe('invalid_category');
  });

  it('locație în afara României → 400', async () => {
    await sendReport(400, DEMO.north.slug, {
      categoryId: DEMO.north.categoryId,
      lat: '48.8566',
      lng: '2.3522',
    });
  });

  it('un fișier care doar pretinde că e poză este refuzat și nu se salvează nimic', async () => {
    const before = await db.select({ id: schema.reports.id }).from(schema.reports);
    const res = await sendReport(
      400,
      DEMO.north.slug,
      { categoryId: DEMO.north.categoryId, ...TIMISOARA },
      Buffer.from('<?php echo "nu sunt o poză"; ?>'),
      'poza.jpg',
    );
    expect(res.body.code).toBe('invalid_photo');
    const after = await db.select({ id: schema.reports.id }).from(schema.reports);
    expect(after).toHaveLength(before.length);
  });

  it('o poză prea mare (peste 10 MB) → 413', async () => {
    await sendReport(
      413,
      DEMO.north.slug,
      { categoryId: DEMO.north.categoryId, ...TIMISOARA },
      Buffer.alloc(11 * 1024 * 1024, 1),
    );
  });

  it('descriere prea lungă → 400', async () => {
    await sendReport(400, DEMO.north.slug, {
      categoryId: DEMO.north.categoryId,
      ...TIMISOARA,
      description: 'x'.repeat(2001),
    });
  });

  it('prea multe sesizări de la aceeași adresă → 429', async () => {
    const limited = await startApp({ REPORT_RATE_LIMIT_PER_HOUR: '2' });
    try {
      const send = async () =>
        request(limited.server as never)
          .post(`/public/institutions/${DEMO.north.slug}/reports`)
          .field('categoryId', DEMO.north.categoryId)
          .field('lat', TIMISOARA.lat)
          .field('lng', TIMISOARA.lng)
          .field('emailToken', (await verifiedEmail(db, DEMO.north)).token);
      expect((await send()).status).toBe(201);
      expect((await send()).status).toBe(201);
      expect((await send()).status).toBe(429);
      // Limita sesizărilor nu afectează login-ul personalului.
      await request(limited.server as never)
        .post('/auth/login')
        .send({ email: 'nimeni@example.test', password: 'x' })
        .expect(401);
    } finally {
      await limited.app.close();
    }
  });
});
