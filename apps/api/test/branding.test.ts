import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  altchaPayload,
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Awaited<ReturnType<typeof loginFully>>;
let adminId: string;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  const user = await createUser(db, config, { role: 'admin', withTotp: true });
  adminId = user.id;
  admin = await loginFully(server, user);
});

afterAll(async () => {
  // Celelalte teste găsesc primăria cu aspectul implicit.
  await admin.put('/admin/branding/color').send({ actionColor: null });
  await admin.delete('/admin/branding/logo');
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

describe('culoarea principală a instituției', () => {
  it('implicit fără culoare; adminul alege una bună → apare în panou, portal și emailuri', async () => {
    await admin.put('/admin/branding/color').send({ actionColor: null }).expect(200);
    expect((await admin.get('/admin/branding').expect(200)).body).toEqual({
      actionColor: null,
      defaultColor: '#1f4fd8',
      logo: null,
    });

    const saved = (
      await admin.put('/admin/branding/color').send({ actionColor: '#0B6B5D' }).expect(200)
    ).body;
    expect(saved.actionColor).toBe('#0b6b5d');

    const me = (await admin.get('/auth/me').expect(200)).body;
    expect(me.institution.branding).toMatchObject({ actionColor: '#0b6b5d' });
    expect(me.institution.branding.actionHoverColor).toMatch(/^#[0-9a-f]{6}$/);

    const page = (await http().get('/public/institutions/demo-nord').expect(200)).body;
    expect(page.branding).toEqual({
      actionColor: '#0b6b5d',
      actionHoverColor: me.institution.branding.actionHoverColor,
      logo: null,
    });

    // Emailurile primăriei folosesc culoarea ei pe buton.
    const email = `branding-${Date.now()}@example.test`;
    await http()
      .post('/public/institutions/demo-nord/reports')
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('email', email)
      .field('altcha', await altchaPayload(server))
      .expect(201);
    expect(sentMail(app).lastTo(email)!.html).toContain('#0b6b5d');
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.actorUserId, adminId),
          eq(schema.auditLog.action, 'institution.color_updated'),
        ),
      )
      .orderBy(schema.auditLog.id);
    expect(audit).toBeDefined();
  });

  it('butonul din emailuri ia culoarea instituției', async () => {
    await admin.put('/admin/branding/color').send({ actionColor: '#7a1f5c' }).expect(200);
    const { Notifier } = await import('../src/mail/notifier.js');
    const notifier = app.get(Notifier);
    const to = `buton-${Date.now()}@example.test`;
    await notifier.send(
      { institutionId: DEMO.north.institutionId, reportId: null, kind: 'test' },
      {
        to,
        subject: 'Test',
        text: 'Test',
        html: '<a style="display:inline-block;background:#1f4fd8;color:#ffffff">Vezi</a>',
      },
    );
    expect(sentMail(app).lastTo(to)!.html).toContain('background:#7a1f5c');
  });

  it('contrast slab sau valoare greșită → refuzat; nimic nu se schimbă', async () => {
    await admin.put('/admin/branding/color').send({ actionColor: '#0b6b5d' }).expect(200);
    const res = await admin
      .put('/admin/branding/color')
      .send({ actionColor: '#ffd400' })
      .expect(400);
    expect(res.body.code).toBe('low_contrast');
    expect(res.body.contrast).toBeLessThan(4.5);
    for (const bad of ['red', '#fff', 'url(x)', '#1f4fd8; color:red']) {
      await admin.put('/admin/branding/color').send({ actionColor: bad }).expect(400);
    }
    expect((await admin.get('/admin/branding').expect(200)).body.actionColor).toBe('#0b6b5d');
  });

  it('doar adminul; fiecare primărie își schimbă doar propriile culori', async () => {
    const operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
    await operator.get('/admin/branding').expect(403);
    await operator.put('/admin/branding/color').send({ actionColor: '#0b6b5d' }).expect(403);
    await http().get('/admin/branding').expect(401);

    await admin.put('/admin/branding/color').send({ actionColor: '#7a1f5c' }).expect(200);
    const south = (await http().get('/public/institutions/demo-sud').expect(200)).body;
    expect(south.branding.actionColor).not.toBe('#7a1f5c');
  });
});

describe('stema instituției', () => {
  const png = (width: number, height: number) =>
    sharp({
      create: { width, height, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } },
    })
      .png()
      .withExif({ IFD0: { Copyright: 'Date ascunse' } })
      .toBuffer();
  const upload = (data: Buffer, filename = 'stema.png', contentType = 'image/png') =>
    admin.put('/admin/branding/logo').attach('logo', data, { filename, contentType });

  it('PNG mare → micșorat la 256 px, fără metadate; apare pe portal și în panou', async () => {
    const res = await upload(await png(800, 400)).expect(200);
    expect(res.body.logo).toMatchObject({ width: 256, height: 128 });
    const version = res.body.logo.version as number;

    const page = (await http().get('/public/institutions/demo-nord').expect(200)).body;
    expect(page.branding.logo).toEqual({ version, width: 256, height: 128 });
    expect(JSON.stringify(page.branding)).not.toContain('key');
    const me = (await admin.get('/auth/me').expect(200)).body;
    expect(me.institution.branding.logoVersion).toBe(version);

    const img = await http()
      .get(`/public/institutions/demo-nord/logo?v=${version}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toContain('immutable');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    const meta = await sharp(img.body as Buffer).metadata();
    expect(meta).toMatchObject({ format: 'png', width: 256, height: 128 });
    expect(meta.exif).toBeUndefined();

    // O stemă nouă are altă versiune (altă adresă).
    const again = await upload(await png(100, 100)).expect(200);
    expect(again.body.logo).toMatchObject({ version: version + 1, width: 100, height: 100 });
  });

  it('refuză SVG, GIF, fișiere care nu sunt imagini și peste 1 MB', async () => {
    const svg = Buffer.from(
      // SVG valid (are dimensiuni), deci refuzul vine din regula „fără SVG”, nu din citire.
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/><script>alert(1)</script></svg>',
    );
    expect((await upload(svg, 'stema.svg', 'image/svg+xml').expect(400)).body.code).toBe(
      'invalid_logo',
    );
    // Un SVG numit .png: verificarea se face după conținut, nu după nume.
    await upload(svg, 'stema.png', 'image/png').expect(400);
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#000' },
    })
      .gif()
      .toBuffer();
    await upload(gif, 'stema.gif', 'image/gif').expect(400);
    await upload(Buffer.from('nu e o imagine'), 'stema.png').expect(400);
    await admin.put('/admin/branding/logo').expect(400);
    await upload(Buffer.alloc(1024 * 1024 + 10, 1), 'mare.png').expect(413);
  });

  it('doar adminul; ștergerea scoate stema; altă primărie nu are stema aceasta', async () => {
    await upload(await png(64, 64)).expect(200);
    const operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
    await operator
      .put('/admin/branding/logo')
      .attach('logo', await png(64, 64), { filename: 's.png', contentType: 'image/png' })
      .expect(403);
    await operator.delete('/admin/branding/logo').expect(403);

    await http().get('/public/institutions/demo-sud/logo').expect(404);

    const res = await admin.delete('/admin/branding/logo').expect(200);
    expect(res.body.logo).toBeNull();
    await http().get('/public/institutions/demo-nord/logo').expect(404);
    const actions = (
      await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.actorUserId, adminId))
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['institution.logo_updated', 'institution.logo_removed']),
    );
  });
});
