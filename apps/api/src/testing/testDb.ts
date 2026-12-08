import { Pool } from 'pg';
import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { expect } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', '..', '..', '..', 'drizzle');
const MIGRATION_LOCK = 0x534f4444;

export function assertTestDatabase(url: string): void {
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Create a separate test database (see README, "running the tests").',
    );
  }
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests against database "${name}": the name must end in _test so live data can never be wiped.`,
    );
  }
}

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';

export async function applyMigrations(pool: Pool): Promise<void> {
  assertTestDatabase(TEST_DATABASE_URL);
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const client = await pool.connect();
  try {
    // Serialize DDL across test files to avoid deadlocks on concurrent migrations.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    try {
      for (const file of files) {
        await client.query(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]);
    }
  } finally {
    client.release();
  }
}

/** Config for a test app: always the test database. Overrides win. */
export function testEnv(overrides: Record<string, string> = {}): Record<string, string> {
  assertTestDatabase(TEST_DATABASE_URL);
  return {
    NODE_ENV: 'test',
    PORT: '3000',
    HOST: '0.0.0.0',
    DATABASE_URL: TEST_DATABASE_URL,
    SITE_ADDRESS: 'localhost',
    TZ: 'Europe/Stockholm',
    POSTGRES_PASSWORD: 'unused-in-tests',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'admin-secret-test',
    MAX_UPLOAD_MB: '25',
    LOG_LEVEL: 'silent', // keep test output readable; logging.test.ts turns it on
    ...overrides,
  };
}

export async function appWithDb(): Promise<FastifyInstance> {
  assertTestDatabase(TEST_DATABASE_URL);
  const config = loadConfig({ ...process.env, ...testEnv() });
  return buildApp({ config });
}

export function jsonBody(body: unknown): { headers: Record<string, string>; body: string } {
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

export function sessionCookieOf(res: { headers: unknown }): string | undefined {
  const headers = res.headers as Record<string, string | string[] | undefined> | undefined;
  const raw = headers?.['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : [raw];
  const match = cookies.find((c) => typeof c === 'string' && c.startsWith('session='));
  return typeof match === 'string' ? match.split(';')[0].slice('session='.length) : undefined;
}

export async function loginAs(
  app: FastifyInstance,
  username: string,
  password: string,
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    ...jsonBody({ username, password }),
  });
  expect(res.statusCode).toBe(200);
  const token = sessionCookieOf(res);
  expect(token).toBeDefined();
  return token!;
}
