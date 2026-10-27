import { writeFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});
afterAll(async () => {
  await app.close();
  await closeDb();
});

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('raportul lunar PDF', () => {
  it('adminul descarcă PDF-ul lunii (cu font cu diacritice); se notează în jurnal', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    const month = new Date().toISOString().slice(0, 7);
    const res = await admin
      .get(`/admin/reports/monthly.pdf?month=${month}`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain(`raport-lunar-${month}.pdf`);
    const pdf = res.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('NotoSans');
    if (process.env.MONTHLY_PDF_OUT) writeFileSync(process.env.MONTHLY_PDF_OUT, pdf);

    const audit = await db
      .select({ metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, DEMO.north.institutionId),
          eq(schema.auditLog.action, 'report.monthly_exported'),
        ),
      );
    expect(audit.map((a) => a.metadata)).toContainEqual({ month });
  });

  it('doar adminul; nu pentru o lună din viitor', async () => {
    const operator = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, withTotp: true }),
    );
    await operator.get('/admin/reports/monthly.pdf').expect(403);
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    await admin.get('/admin/reports/monthly.pdf?month=2999-01').expect(400);
  });
});
