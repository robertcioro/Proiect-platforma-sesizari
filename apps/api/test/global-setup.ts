import { hashPassword } from '@sesizo/db';
import { resetTestDatabase } from '@sesizo/db/testing';
import { TEST_PASSWORD } from './constants.js';

export default async function setup() {
  await resetTestDatabase({ passwordHash: await hashPassword(TEST_PASSWORD) });
}
