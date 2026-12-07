import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { testEnv } from './testing/testDb.js';

describe('GET /api/health', () => {
  it('returns ok: true and db: true when Postgres is reachable', async () => {
    const app = await buildApp({ config: loadConfig(testEnv()) });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true, db: true });
    } finally {
      await app.close();
    }
  });
});
