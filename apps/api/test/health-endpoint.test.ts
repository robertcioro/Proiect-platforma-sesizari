import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;

beforeAll(async () => {
  ({ app, server } = await startApp());
});

afterAll(async () => {
  await app.close();
});

describe('paginile de sănătate (supraveghere, publicare)', () => {
  it('/health: serverul răspunde; /health/ready: și baza de date, fără autentificare', async () => {
    await request(server as never)
      .get('/health')
      .expect(200, { status: 'ok' });
    await request(server as never)
      .get('/health/ready')
      .expect(200, { status: 'ok', database: 'ok' });
  });
});
