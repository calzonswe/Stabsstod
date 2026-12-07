import { assertTestDatabase } from './src/testing/testDb.js';

export default function setup(): void {
  assertTestDatabase(process.env.TEST_DATABASE_URL ?? '');
}
