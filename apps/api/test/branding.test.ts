import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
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
  // Celelalte teste găsesc primăria cu culorile implicite.
  await admin.put('/admin/branding/color').send({ actionColor: null });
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
      .post('/public/institutions/demo-nord/email-verifications')
      .send({ email, altcha: await altchaPayload(server) })
      .expect(201);
    expect(sentMail(app).lastTo(email)).toBeDefined();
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
