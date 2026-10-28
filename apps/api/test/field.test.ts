import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DemoInstitution } from '@sesizo/db/testing';
import type { AppConfig } from '../src/config.js';
import {
  citizenEmail,
  createUser,
  DEMO,
  loginFully,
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
let operator: Awaited<ReturnType<typeof loginFully>>;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  operator = await loginFully(
    server,
    await createUser(db, config, { role: 'operator', withTotp: true }),
  );
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

async function worker(
  departmentId: string | null = DEMO.north.departmentId,
  institution: DemoInstitution = DEMO.north,
) {
  const user = await createUser(db, config, {
    role: 'field_worker',
    institution,
    departmentId: departmentId ?? undefined,
    withTotp: true,
  });
  return { user, agent: await loginFully(server, user) };
}

/** Sesizare trimisă de cetățean și alocată de operator echipei Drumuri (fără responsabil). */
async function teamTask() {
  const email = citizenEmail();
  const res = await sendConfirmed(
    app,
    request(server as never)
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('description', 'Groapă pentru echipa din teren')
      .expect(201),
    email,
  );
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.code, res.body.code),
        eq(schema.reports.institutionId, DEMO.north.institutionId),
      ),
    );
  await operator
    .post(`/reports/${r!.id}/actions`)
    .send({ type: 'assign', expectedStatus: 'new', departmentId: DEMO.north.departmentId })
    .expect(200);
  return {
    id: r!.id,
    code: res.body.code as string,
    email,
    trackingToken: res.body.trackingToken as string,
  };
}

const jpeg = () =>
  sharp({ create: { width: 640, height: 480, channels: 3, background: '#4a7a3a' } })
    .jpeg()
    .toBuffer();

describe('lucrările echipei din teren', () => {
  it('lucrarea echipei apare la „Ale echipei”; după „Preiau eu” trece la „Ale mele”', async () => {
    const t = await teamTask();
    const { agent } = await worker();

    const team = (await agent.get('/field/tasks?scope=team').expect(200)).body;
    expect(team.items.map((i: { id: string }) => i.id)).toContain(t.id);
    expect(team.hasTeam).toBe(true);
    expect((await agent.get('/field/tasks?scope=mine').expect(200)).body.items).toHaveLength(0);

    const claimed = (await agent.post(`/field/tasks/${t.id}/claim`).expect(200)).body;
    expect(claimed).toMatchObject({ isMine: true, canClaim: false });
    const mine = (await agent.get('/field/tasks?scope=mine').expect(200)).body;
    expect(mine.items.map((i: { id: string }) => i.id)).toEqual([t.id]);
    expect(mine.counts.mine).toBe(1);
  });

  it('doi colegi preiau simultan aceeași lucrare: doar unul reușește', async () => {
    const t = await teamTask();
    const a = await worker();
    const b = await worker();
    const results = await Promise.all([
      a.agent.post(`/field/tasks/${t.id}/claim`),
      b.agent.post(`/field/tasks/${t.id}/claim`),
    ]);
    // Câștigătorul primește 200; celălalt fie 409 („deja preluată”), fie 404 (lucrarea nu mai e
    // a echipei fără responsabil, deci nu o mai vede) – în ambele cazuri, refuzat.
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect([404, 409]).toContain(statuses[1]);
    const [row] = await db
      .select({ a: schema.reports.assigneeId })
      .from(schema.reports)
      .where(eq(schema.reports.id, t.id));
    expect([a.user.id, b.user.id]).toContain(row!.a);
  });

  it('executanții altei echipe sau ai altei primării nu văd lucrarea', async () => {
    const t = await teamTask();
    const noTeam = await worker(null);
    expect((await noTeam.agent.get('/field/tasks?scope=team').expect(200)).body).toMatchObject({
      hasTeam: false,
      items: [],
    });
    await noTeam.agent.get(`/field/tasks/${t.id}`).expect(404);

    const south = await worker(DEMO.south.departmentId, DEMO.south);
    await south.agent.get(`/field/tasks/${t.id}`).expect(404);
    await south.agent.post(`/field/tasks/${t.id}/claim`).expect(404);
  });

  it('executantul nu vede emailul cetățeanului', async () => {
    const t = await teamTask();
    const { agent } = await worker();
    const detail = (await agent.get(`/field/tasks/${t.id}`).expect(200)).body;
    expect(JSON.stringify(detail)).not.toContain(t.email);
    expect(detail).not.toHaveProperty('reporterEmail');
  });

  it('drumul complet: preiau → încep → poze înainte/după → notiță → gata; cetățeanul e anunțat', async () => {
    const t = await teamTask();
    const { agent, user } = await worker();

    // Nu poate lucra la o lucrare pe care n-a preluat-o.
    const notMine = await agent.post(`/field/tasks/${t.id}/start`).expect(409);
    expect(notMine.body.code).toBe('not_mine');

    await agent.post(`/field/tasks/${t.id}/claim`).expect(200);
    const started = (await agent.post(`/field/tasks/${t.id}/start`).expect(200)).body;
    expect(started.status).toBe('in_progress');
    expect(sentMail(app).lastTo(t.email)!.subject).toBe(`Se lucrează la sesizarea ${t.code}`);

    await agent
      .post(`/field/tasks/${t.id}/photos`)
      .field('kind', 'before')
      .attach('photo', await jpeg(), { filename: 'inainte.jpg', contentType: 'image/jpeg' })
      .expect(201);
    // „Gata” fără poza „după” nu e permis.
    const noAfter = await agent.post(`/field/tasks/${t.id}/done`).send({}).expect(400);
    expect(noAfter.body.code).toBe('after_photo_required');

    await agent
      .post(`/field/tasks/${t.id}/photos`)
      .field('kind', 'after')
      .attach('photo', await jpeg(), { filename: 'dupa.jpg', contentType: 'image/jpeg' })
      .expect(201);
    await agent
      .post(`/field/tasks/${t.id}/notes`)
      .send({ text: 'Am folosit 2 saci de asfalt rece.' })
      .expect(201);

    const done = (
      await agent
        .post(`/field/tasks/${t.id}/done`)
        .send({ publicNote: 'Groapa a fost astupată.' })
        .expect(200)
    ).body;
    expect(done.status).toBe('resolved');
    expect(done.attachments.map((a: { kind: string }) => a.kind).sort()).toEqual([
      'after',
      'before',
    ]);

    const mail = sentMail(app).lastTo(t.email)!;
    expect(mail.subject).toBe(`Sesizarea ${t.code} a fost rezolvată`);
    expect(mail.text).toContain('Groapa a fost astupată.');

    // Operatorul vede notița și pozele echipei.
    const opView = (await operator.get(`/reports/${t.id}`).expect(200)).body;
    expect(opView.notes).toMatchObject([
      { text: 'Am folosit 2 saci de asfalt rece.', author: 'Utilizator Test' },
    ]);
    expect(opView.history.at(-1)).toMatchObject({ toStatus: 'resolved' });
    const [after] = await db
      .select({ uploadedBy: schema.attachments.uploadedBy })
      .from(schema.attachments)
      .where(and(eq(schema.attachments.reportId, t.id), eq(schema.attachments.kind, 'after')));
    expect(after!.uploadedBy).toBe(user.id);
  });

  it('rolurile: executantul nu are panoul operatorului, operatorul nu are vederea de teren', async () => {
    const { agent } = await worker();
    await agent.get('/reports').expect(403);
    await operator.get('/field/tasks').expect(403);
  });
});

describe('părerea cetățeanului', () => {
  async function resolvedTask() {
    const t = await teamTask();
    const { agent } = await worker();
    await agent.post(`/field/tasks/${t.id}/claim`).expect(200);
    await agent.post(`/field/tasks/${t.id}/start`).expect(200);
    await agent
      .post(`/field/tasks/${t.id}/photos`)
      .field('kind', 'after')
      .attach('photo', await jpeg(), { filename: 'dupa.jpg', contentType: 'image/jpeg' })
      .expect(201);
    await agent.post(`/field/tasks/${t.id}/done`).send({}).expect(200);
    return { ...t, agent };
  }

  it('„Mulțumit”: sesizarea se închide; a doua oară nu se mai poate', async () => {
    const t = await resolvedTask();
    const view = (
      await request(server as never)
        .get(`/public/track/${t.trackingToken}`)
        .expect(200)
    ).body;
    expect(view).toMatchObject({ hasAfterPhoto: true, canGiveFeedback: true, feedback: null });
    const photo = await request(server as never)
      .get(`/public/track/${t.trackingToken}/photo?kind=after`)
      .expect(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');

    await request(server as never)
      .post(`/public/track/${t.trackingToken}/feedback`)
      .send({ satisfied: true })
      .expect(204);
    const after = (
      await request(server as never)
        .get(`/public/track/${t.trackingToken}`)
        .expect(200)
    ).body;
    expect(after).toMatchObject({
      status: 'closed',
      feedback: 'satisfied',
      canGiveFeedback: false,
    });
    await request(server as never)
      .post(`/public/track/${t.trackingToken}/feedback`)
      .send({ satisfied: false })
      .expect(409);
  });

  it('„Nemulțumit”: sesizarea se redeschide, echipa primește comentariul; după o nouă rezolvare se poate răspunde din nou', async () => {
    const t = await resolvedTask();
    await request(server as never)
      .post(`/public/track/${t.trackingToken}/feedback`)
      .send({ satisfied: false, comment: 'Groapa e tot acolo, doar acoperită cu pietriș.' })
      .expect(204);

    const opView = (await operator.get(`/reports/${t.id}`).expect(200)).body;
    expect(opView).toMatchObject({ status: 'in_progress', citizenFeedback: 'unsatisfied' });
    expect(opView.notes[0]).toMatchObject({
      text: 'Groapa e tot acolo, doar acoperită cu pietriș.',
      author: null,
    });
    const teamMail = sentMail(app).lastTo('drumuri@demo-nord.example.test')!;
    expect(teamMail.subject).toBe(`Sesizarea ${t.code} a fost redeschisă de cetățean`);
    expect(teamMail.text).toContain('doar acoperită cu pietriș');

    await t.agent.post(`/field/tasks/${t.id}/done`).send({}).expect(200);
    const again = (
      await request(server as never)
        .get(`/public/track/${t.trackingToken}`)
        .expect(200)
    ).body;
    expect(again).toMatchObject({ status: 'resolved', canGiveFeedback: true, feedback: null });
  });

  it('nu se poate da părerea înainte de rezolvare', async () => {
    const t = await teamTask();
    await request(server as never)
      .post(`/public/track/${t.trackingToken}/feedback`)
      .send({ satisfied: true })
      .expect(409);
  });
});
