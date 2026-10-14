import { resetTestDatabase } from '../src/testing.ts';

export default async function setup() {
  await resetTestDatabase();
}
