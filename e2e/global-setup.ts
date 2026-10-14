import { hashPassword } from '@sesizo/db';
import { resetTestDatabase } from '@sesizo/db/testing';
import { E2E_PASSWORD } from './tests/fixtures';

// Bază de test curată la fiecare rulare: migrații + date demo, cu o parolă cunoscută de teste.
export default async function globalSetup() {
  await resetTestDatabase({ passwordHash: await hashPassword(E2E_PASSWORD) });
}
