import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { makeMyReportsToken, parseMyReportsToken } from '../src/public/my-reports-link.js';
import { MY_REPORTS_LINKS_PER_HOUR } from '../src/public/my-reports.service.js';
import {
  altchaPayload,
  citizenEmail,
  ownerDb,
  sendConfirmed,
  sentMail,
  startApp,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
type Inst = DemoInstitution & { categoryId: string };
// Instituții doar pentru acest fișier: listele nu sunt încurcate de alte teste.
let inst: Inst;
let other: Inst;

async function newInstitution(tag: string): Promise<Inst> {
  const institutionId = randomUUID();
  const slug = `sesizarile-mele-${tag}-${Date.now()}`;
  await db.insert(schema.institutions).values({ id: institutionId, slug, name: `Primăria ${tag}` });
  const [c] = await db
    .insert(schema.categories)
    .values({ institutionId, name: 'Iluminat', slaHours: 240 })
    .returning({ id: schema.categories.id });
  return { institutionId, slug, categoryId: c!.id } as unknown as Inst;
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  inst = await newInstitution('a');
  other = await newInstitution('b');
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function submit(i: Inst, address?: string) {
  const email = citizenEmail();
  const req = http()
    .post(`/public/institutions/${i.slug}/reports`)
    .field('categoryId', i.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.22')
    .expect(201);
  if (address) req.field('address', address);
  const res = await sendConfirmed(app, req, email);
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.institutionId, i.institutionId),
        eq(schema.reports.code, res.body.code),
      ),
    );
  return { code: res.body.code as string, id: r!.id, email };
}

async function askLink(i: Inst, email: string) {
  return http()
    .post(`/public/institutions/${i.slug}/my-reports-link`)
    .send({ email, altcha: await altchaPayload(server) })
    .expect(202);
}

/** Trimiterea se face în fundal: așteptăm emailul (sau confirmăm că nu vine). */
async function linkMail(email: string, before: number, expectMail = true) {
  for (let i = 0; i < 40; i++) {
    const mail = sentMail(app).lastTo(email);
    if (sentMail(app).sent.length > before && mail?.subject.startsWith('Sesizările tale')) {
      return mail;
    }
    await new Promise((r) => setTimeout(r, expectMail ? 50 : 10));
  }
  return null;
}

function tokenFrom(text: string, slug: string): string {
  const m = text.match(new RegExp(`/${slug}/sesizarile-mele/([A-Za-z0-9_-]+)`));
  return m![1]!;
}

describe('linkul „Sesizările mele”', () => {
  const key = Buffer.alloc(32, 7);

  it('se citește înapoi; refuzat dacă e modificat, expirat sau făcut cu altă cheie', () => {
    const token = makeMyReportsToken('inst-1', 'a@example.test', key, 1_000);
    expect(parseMyReportsToken(token, key, 2_000)).toEqual({
      institutionId: 'inst-1',
      email: 'a@example.test',
    });
    // Emailul nu apare în link.
    expect(Buffer.from(token, 'base64url').toString('latin1')).not.toContain('a@example.test');
    expect(parseMyReportsToken(token, key, 1_000 + 25 * 3_600_000)).toBeNull();
    expect(parseMyReportsToken(token, Buffer.alloc(32, 8), 2_000)).toBeNull();
    const raw = Buffer.from(token, 'base64url');
    raw[20] = raw[20]! ^ 1;
    expect(parseMyReportsToken(raw.toString('base64url'), key, 2_000)).toBeNull();
    expect(parseMyReportsToken('scurt', key)).toBeNull();
  });
});

describe('„Sesizările mele” (API)', () => {
  it('trimite linkul doar adreselor cu sesizări; lista are sesizările trimise și cele susținute', async () => {
    const first = await submit(inst, 'Lângă blocul 4');
    const { id: secondId, code: secondCode } = await submit(inst);
    // Aceeași adresă de email trimite și a doua sesizare.
    await db
      .update(schema.reports)
      .set({ reporterEmail: first.email })
      .where(eq(schema.reports.id, secondId));
    // ... și susține o sesizare a altcuiva.
    const supported = await submit(inst, 'Adresa altcuiva');
    await db.insert(schema.reportSupporters).values({
      institutionId: inst.institutionId,
      reportId: supported.id,
      email: first.email,
    });

    // O adresă necunoscută: același răspuns, niciun email.
    const before = sentMail(app).sent.length;
    const unknown = await askLink(inst, `necunoscut-${Date.now()}@example.test`);
    const known = await askLink(inst, first.email.toUpperCase());
    expect(known.body).toEqual(unknown.body);
    const mail = await linkMail(first.email, before);
    expect(mail).not.toBeNull();
    expect(sentMail(app).sent.length).toBe(before + 1);

    const token = tokenFrom(mail!.text, inst.slug);
    const res = await http()
      .get(`/public/institutions/${inst.slug}/my-reports/${token}`)
      .expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.reported.map((r: { code: string }) => r.code)).toEqual([
      secondCode,
      first.code,
    ]);
    const own = res.body.reported.find((r: { code: string }) => r.code === first.code);
    expect(own).toMatchObject({ category: 'Iluminat', address: 'Lângă blocul 4', status: 'new' });
    expect(own.registration).toMatch(/^Nr\. \d+ \/ \d{2}\.\d{2}\.\d{4}$/);
    // Linkul de urmărire al autorului deschide sesizarea.
    const view = await http().get(`/public/track/${own.trackingToken}`).expect(200);
    expect(view.body).toMatchObject({ code: first.code, viewer: 'reporter' });

    // Susținute: fără adresa scrisă de autor; linkul e de susținător (doar citire).
    expect(res.body.supported).toHaveLength(1);
    expect(res.body.supported[0]).toMatchObject({ code: supported.code, address: null });
    const sview = await http().get(`/public/track/${res.body.supported[0].trackingToken}`);
    expect(sview.body.viewer).toBe('supporter');
  });

  it('linkul unei instituții nu deschide nimic la alta; link fals → 404', async () => {
    const a = await submit(inst);
    const token = makeMyReportsToken(inst.institutionId, a.email, config.myReportsKey);
    await http().get(`/public/institutions/${inst.slug}/my-reports/${token}`).expect(200);
    const res = await http()
      .get(`/public/institutions/${other.slug}/my-reports/${token}`)
      .expect(404);
    expect(res.body.code).toBe('link_expired');
    const forged = makeMyReportsToken(inst.institutionId, a.email, Buffer.alloc(32, 1));
    await http().get(`/public/institutions/${inst.slug}/my-reports/${forged}`).expect(404);
  });

  it(`cel mult ${MY_REPORTS_LINKS_PER_HOUR} emailuri pe oră pentru aceeași adresă`, async () => {
    const a = await submit(other);
    for (let i = 0; i < MY_REPORTS_LINKS_PER_HOUR; i++) {
      const before = sentMail(app).sent.length;
      await askLink(other, a.email);
      expect(await linkMail(a.email, before)).not.toBeNull();
    }
    const before = sentMail(app).sent.length;
    await askLink(other, a.email);
    expect(await linkMail(a.email, before, false)).toBeNull();
  });
});
