import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  TEST_PASSWORD,
  totpCode,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Awaited<ReturnType<typeof loginFully>>;
let adminUser: Awaited<ReturnType<typeof createUser>>;

beforeAll(async () => {
  ({ app, server, config } = await startApp({ STAFF_BASE_URL: 'http://panou.test' }));
  ({ db, close: closeDb } = ownerDb());
  adminUser = await createUser(db, config, { role: 'admin', withTotp: true });
  admin = await loginFully(server, adminUser);
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@primarie.example.test`;

function invitationToken(email: string): string {
  const mail = sentMail(app).lastTo(email);
  const m = mail?.text.match(/\/invitatie\/([A-Za-z0-9_-]{43})/);
  if (!m) throw new Error(`Nicio invitație pentru ${email}`);
  return m[1]!;
}

async function loginAs(role: 'operator' | 'admin', institution: DemoInstitution = DEMO.north) {
  return loginFully(server, await createUser(db, config, { role, institution, withTotp: true }));
}

describe('utilizatori și invitații', () => {
  it('adminul creează un cont; persoana primește invitația, își alege parola, apoi se autentifică', async () => {
    const email = uniqueEmail('nou');
    const created = await admin
      .post('/admin/users')
      .send({
        name: 'Elena Marin',
        email,
        role: 'field_worker',
        departmentId: DEMO.north.departmentId,
      })
      .expect(201);

    const list = (await admin.get('/admin/users').expect(200)).body;
    expect(list.find((u: { id: string }) => u.id === created.body.id)).toMatchObject({
      name: 'Elena Marin',
      role: 'field_worker',
      departmentName: 'Drumuri și trotuare',
      invitationPending: true,
      has2fa: false,
    });

    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toContain('Invitație');
    const token = invitationToken(email);
    expect(mail.text).toContain(`http://panou.test/invitatie/${token}`);

    const view = (await http().get(`/auth/invitations/${token}`).expect(200)).body;
    expect(view).toEqual({
      name: 'Elena Marin',
      email,
      institution: DEMO.north.name,
      purpose: 'invite',
    });

    // Parole slabe refuzate, cu motivul.
    for (const [password, code] of [
      ['scurta1!', 'password_too_short'],
      ['password2026!', 'password_common'],
      ['elena-marin-parola', 'password_contains_personal'],
    ] as const) {
      const res = await http().post(`/auth/invitations/${token}`).send({ password }).expect(400);
      expect(res.body.code).toBe(code);
    }

    const ok = await http()
      .post(`/auth/invitations/${token}`)
      .send({ password: 'cal verde pe dealul Floreasca' })
      .expect(200);
    expect(ok.body).toEqual({ status: 'ok', email });
    // Linkul nu mai poate fi folosit.
    await http()
      .post(`/auth/invitations/${token}`)
      .send({ password: 'altă frază destul de lungă' })
      .expect(404);
    await http().get(`/auth/invitations/${token}`).expect(404);

    // Autentificarea merge; urmează activarea 2FA.
    await http()
      .post('/auth/login')
      .send({ email, password: 'cal verde pe dealul Floreasca' })
      .expect(200, { state: 'mfa_setup_required' });
  });

  it('un email deja folosit (chiar și la altă primărie) e refuzat', async () => {
    const res = await admin
      .post('/admin/users')
      .send({ name: 'Dublură', email: 'operator@demo-sud.example.test', role: 'operator' })
      .expect(409);
    expect(res.body.code).toBe('email_taken');
  });

  it('retrimiterea invitației anulează linkul vechi; pentru conturi active nu se poate', async () => {
    const email = uniqueEmail('retrimis');
    const { body } = await admin
      .post('/admin/users')
      .send({ name: 'Ion Pop', email, role: 'operator' })
      .expect(201);
    const first = invitationToken(email);
    await admin.post(`/admin/users/${body.id}/resend-invitation`).expect(200);
    const second = invitationToken(email);
    expect(second).not.toBe(first);
    await http().get(`/auth/invitations/${first}`).expect(404);
    await http().get(`/auth/invitations/${second}`).expect(200);

    await admin.post(`/admin/users/${adminUser.id}/resend-invitation`).expect(409);
  });

  it('dezactivarea scoate imediat persoana din aplicație', async () => {
    const victim = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, victim);
    await agent.get('/reports').expect(200);
    await admin.patch(`/admin/users/${victim.id}`).send({ isActive: false }).expect(200);
    await agent.get('/reports').expect(401);
    await http()
      .post('/auth/login')
      .send({ email: victim.email, password: TEST_PASSWORD })
      .expect(401);
  });

  it('adminul nu își poate scoate singur rolul sau contul', async () => {
    const r1 = await admin
      .patch(`/admin/users/${adminUser.id}`)
      .send({ role: 'operator' })
      .expect(409);
    expect(r1.body.code).toBe('cannot_change_self');
    await admin.patch(`/admin/users/${adminUser.id}`).send({ isActive: false }).expect(409);
  });

  it('resetarea 2FA: sesiunile se închid, persoana e anunțată și scanează un cod QR nou', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, user);
    await admin.post(`/admin/users/${user.id}/reset-2fa`).expect(200);
    await agent.get('/auth/me').expect(401);
    expect(sentMail(app).lastTo(user.email)!.subject).toBe(
      'Autentificarea în doi pași a fost resetată',
    );
    await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200, { state: 'mfa_setup_required' });
  });

  it('deblocarea unui cont blocat după încercări greșite', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    await db
      .update(schema.users)
      .set({ lockedUntil: new Date(Date.now() + 600_000) })
      .where(eq(schema.users.id, user.id));
    expect(
      (await admin.get('/admin/users').expect(200)).body.find(
        (u: { id: string }) => u.id === user.id,
      ).isLocked,
    ).toBe(true);
    await admin.post(`/admin/users/${user.id}/unlock`).expect(200);
    const agent = request.agent(server as never);
    await agent
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);
    await agent
      .post('/auth/2fa/verify')
      .send({ code: totpCode(user.totpSecret!) })
      .expect(200);
  });

  it('un executant nu poate fi pus în echipa altei primării', async () => {
    const res = await admin
      .post('/admin/users')
      .send({
        name: 'Greșit',
        email: uniqueEmail('dep'),
        role: 'field_worker',
        departmentId: DEMO.south.departmentId,
      })
      .expect(400);
    expect(res.body.code).toBe('invalid_department');
  });

  it('doar adminul are acces; adminul altei primării nu vede și nu modifică nimic aici', async () => {
    const operator = await loginAs('operator');
    await operator.get('/admin/users').expect(403);
    await operator.get('/admin/categories').expect(403);

    const southAdmin = await loginAs('admin', DEMO.south);
    const southList = (await southAdmin.get('/admin/users').expect(200)).body;
    expect(southList.some((u: { id: string }) => u.id === adminUser.id)).toBe(false);
    await southAdmin
      .patch(`/admin/users/${DEMO.north.operatorId}`)
      .send({ name: 'Furat' })
      .expect(404);
    await southAdmin.post(`/admin/users/${DEMO.north.operatorId}/reset-2fa`).expect(404);
  });
});

describe('configurare: departamente, categorii, șabloane, jurnal', () => {
  it('categorie nouă: apare în formularul cetățeanului; dezactivată: dispare', async () => {
    const created = await admin
      .post('/admin/categories')
      .send({
        name: 'Semafoare',
        examples: 'Semafoare defecte',
        slaHours: 48,
        defaultDepartmentId: DEMO.north.departmentId,
      })
      .expect(201);
    let page = (await http().get(`/public/institutions/${DEMO.north.slug}`).expect(200)).body;
    expect(page.categories.map((c: { name: string }) => c.name)).toContain('Semafoare');

    await admin.patch(`/admin/categories/${created.body.id}`).send({ isActive: false }).expect(200);
    page = (await http().get(`/public/institutions/${DEMO.north.slug}`).expect(200)).body;
    expect(page.categories.map((c: { name: string }) => c.name)).not.toContain('Semafoare');
  });

  it('termenul unei categorii nu poate depăși 30 de zile (OG 27/2002)', async () => {
    await admin.post('/admin/categories').send({ name: 'Prea lung', slaHours: 721 }).expect(400);
    await admin
      .patch(`/admin/categories/${DEMO.north.categoryId}`)
      .send({ slaHours: 0 })
      .expect(400);
  });

  it('ordinea categoriilor se schimbă în formular', async () => {
    const list = (await admin.get('/admin/categories').expect(200)).body as Array<{
      id: string;
      isActive: boolean;
    }>;
    const ids = list.map((c) => c.id).reverse();
    try {
      await admin.post('/admin/categories/order').send({ ids }).expect(200);
      const page = (await http().get(`/public/institutions/${DEMO.north.slug}`).expect(200)).body;
      const activeIds = ids.filter((id) => list.find((c) => c.id === id)!.isActive);
      expect(page.categories.map((c: { id: string }) => c.id)).toEqual(activeIds);
    } finally {
      // Ordinea inițială, ca celelalte teste să găsească formularul neschimbat.
      await admin
        .post('/admin/categories/order')
        .send({ ids: list.map((c) => c.id) })
        .expect(200);
    }
  });

  it('departamente: creare și modificare (emailul pentru alerte)', async () => {
    const { body } = await admin
      .post('/admin/departments')
      .send({ name: 'Iluminat public', email: 'iluminat@primarie.example.test' })
      .expect(201);
    await admin
      .patch(`/admin/departments/${body.id}`)
      .send({ email: 'lumini@primarie.example.test' })
      .expect(200);
    const list = (await admin.get('/admin/departments').expect(200)).body;
    expect(list.find((d: { id: string }) => d.id === body.id)).toMatchObject({
      email: 'lumini@primarie.example.test',
    });
  });

  it('șabloane: cel nou apare la operator; cel dezactivat nu', async () => {
    const operator = await loginAs('operator');
    const { body } = await admin
      .post('/admin/templates')
      .send({
        title: 'Lucrare în licitație',
        body: 'Lucrarea este inclusă în programul de reparații.',
      })
      .expect(201);
    let tpl = (await operator.get('/response-templates').expect(200)).body;
    expect(tpl.map((t: { id: string }) => t.id)).toContain(body.id);
    await admin.patch(`/admin/templates/${body.id}`).send({ isActive: false }).expect(200);
    tpl = (await operator.get('/response-templates').expect(200)).body;
    expect(tpl.map((t: { id: string }) => t.id)).not.toContain(body.id);
  });

  it('jurnalul de audit arată acțiunile adminului, cu filtre', async () => {
    const all = (await admin.get('/admin/audit').expect(200)).body as Array<{
      action: string;
      actorName: string;
    }>;
    expect(all.map((e) => e.action)).toEqual(
      expect.arrayContaining(['user.created', 'category.created']),
    );
    const filtered = (await admin.get('/admin/audit?action=user.2fa_reset').expect(200))
      .body as Array<{ action: string }>;
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((e) => e.action === 'user.2fa_reset')).toBe(true);
    // Jurnalul altei primării nu apare.
    const south = await loginAs('admin', DEMO.south);
    const southLog = (await south.get('/admin/audit?action=user.2fa_reset').expect(200)).body;
    expect(southLog).toHaveLength(0);
  });
});

describe('verificarea jurnalului (lanțul de amprente)', () => {
  it('adminul vede că jurnalul instituției e intact; operatorul nu are acces', async () => {
    const res = (await admin.get('/admin/audit/integrity').expect(200)).body;
    expect(res).toMatchObject({ intact: true, brokenAt: null });
    expect(res.checked).toBeGreaterThan(0);
    const operator = await loginFully(
      server,
      await createUser(db, config, { role: 'operator', withTotp: true }),
    );
    await operator.get('/admin/audit/integrity').expect(403);
  });
});
