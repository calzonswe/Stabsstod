// M38: security headers.
//
// The API sets HSTS, X-Content-Type-Options, Referrer-Policy and a strict
// Content-Security-Policy on every response (plan.md §7). The organisation
// runs its own reverse proxy in front of the API, so the headers are asserted
// here at the API level: whatever the proxy forwards, the headers are already
// present.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'path';
import { Pool } from 'pg';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { TEST_DATABASE_URL, applyMigrations } from './testing/testDb.js';

describe('security headers (M38)', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let distDir: string;
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    // No online tile service: the policy must then be self-only (an earlier
    // suite may have left one configured).
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ('map.onlineTileUrl', 'null')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    await pool.end();

    // A minimal "built web app" so the static + SPA-fallback routes exist.
    distDir = mkdtempSync(join(tmpdir(), 'stabsstod-webdist-'));
    writeFileSync(
      join(distDir, 'index.html'),
      '<!doctype html><html><head><title>stabsstod</title></head><body>app</body></html>',
    );
    writeFileSync(join(distDir, 'sw.js'), '/* service worker */');
    process.env.WEB_DIST = distDir;

    const config = loadConfig({
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      NODE_ENV: 'test',
      PORT: '3000',
      HOST: '0.0.0.0',
      SITE_ADDRESS: 'localhost',
      TZ: 'Europe/Stockholm',
      POSTGRES_PASSWORD: 'stabsstod',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'admin-secret-test',
      MAX_UPLOAD_MB: '25',
    });
    app = await buildApp({ config });
  });

  afterAll(async () => {
    delete process.env.WEB_DIST;
    rmSync(distDir, { recursive: true, force: true });
    await app.close();
  });

  function expectSecurityHeaders(res: { headers: unknown }) {
    const headers = res.headers as Record<string, string>;
    expect(headers['strict-transport-security']).toBe('max-age=31536000');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
    const csp = headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("img-src 'self' blob: data:");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    // No remote origin may appear anywhere in the policy.
    expect(csp).not.toMatch(/https?:\/\//);
  }

  it('sets the security headers on API responses', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expectSecurityHeaders(res);
  });

  it('sets the security headers on the SPA index (HTML navigation)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/incidents',
      headers: { accept: 'text/html' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('stabsstod');
    expectSecurityHeaders(res);
  });

  it('sets the security headers on static assets', async () => {
    const res = await app.inject({ method: 'GET', url: '/sw.js' });
    expect(res.statusCode).toBe(200);
    expectSecurityHeaders(res);
  });
});

// ---------------------------------------------------------------------------
// C1: cache headers, trustProxy and the SSE buffering header
// ---------------------------------------------------------------------------
describe('cache headers and reverse-proxy support (C1)', () => {
  let distDir: string;

  function baseEnv(extra: Record<string, string> = {}) {
    return loadConfig({
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      NODE_ENV: 'test',
      SITE_ADDRESS: 'localhost',
      POSTGRES_PASSWORD: 'stabsstod',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'admin-secret-test',
      ...extra,
    });
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    await pool.end();
    distDir = mkdtempSync(join(tmpdir(), 'stabsstod-webdist-c1-'));
    mkdirSync(join(distDir, 'assets'));
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body>app</body></html>');
    writeFileSync(join(distDir, 'sw.js'), '/* service worker */');
    writeFileSync(join(distDir, 'assets', 'index-ABC.js'), 'console.log(1);');
    process.env.WEB_DIST = distDir;
  });

  afterAll(() => {
    delete process.env.WEB_DIST;
    rmSync(distDir, { recursive: true, force: true });
  });

  it('never lets browsers keep a stale service worker or index.html', async () => {
    const app = await buildApp({ config: baseEnv() });
    try {
      for (const url of ['/sw.js', '/index.html']) {
        const res = await app.inject({ method: 'GET', url });
        expect(res.statusCode).toBe(200);
        expect(res.headers['cache-control']).toBe('no-cache');
      }
      const spa = await app.inject({
        method: 'GET',
        url: '/incidents/abc',
        headers: { accept: 'text/html' },
      });
      expect(spa.statusCode).toBe(200);
      expect(spa.headers['cache-control']).toBe('no-cache');
    } finally {
      await app.close();
    }
  });

  it('lets browsers keep hashed assets for a year', async () => {
    const app = await buildApp({ config: baseEnv() });
    try {
      const res = await app.inject({ method: 'GET', url: '/assets/index-ABC.js' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    } finally {
      await app.close();
    }
  });

  async function failedLogin(
    app: Awaited<ReturnType<typeof buildApp>>,
    xff: string,
    username: string,
  ) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-for': xff },
      payload: { username, password: 'wrong-password-1' },
    });
    return res.statusCode;
  }

  it('TRUST_PROXY=true: each forwarded address has its own lockout budget', async () => {
    const app = await buildApp({ config: baseEnv({ TRUST_PROXY: 'true' }) });
    try {
      for (let i = 0; i < 5; i++) expect(await failedLogin(app, '10.1.1.1', 'c1-trust')).toBe(401);
      expect(await failedLogin(app, '10.1.1.1', 'c1-trust')).toBe(429);
      // A different user behind the same proxy is not locked out.
      expect(await failedLogin(app, '10.2.2.2', 'c1-trust')).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('TRUST_PROXY=1: only the proxy-added (rightmost) address counts', async () => {
    const app = await buildApp({ config: baseEnv({ TRUST_PROXY: '1' }) });
    try {
      // The client rotates the first entry; the proxy-seen address stays 2.2.2.2.
      for (let i = 0; i < 5; i++) {
        expect(await failedLogin(app, `9.9.9.${i}, 2.2.2.2`, 'c1-hop')).toBe(401);
      }
      expect(await failedLogin(app, '9.9.9.77, 2.2.2.2', 'c1-hop')).toBe(429);
      expect(await failedLogin(app, '9.9.9.77, 3.3.3.3', 'c1-hop')).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('TRUST_PROXY=false: a spoofed X-Forwarded-For cannot dodge the lockout', async () => {
    const app = await buildApp({ config: baseEnv({ TRUST_PROXY: 'false' }) });
    try {
      for (let i = 0; i < 5; i++) expect(await failedLogin(app, `10.3.3.${i}`, 'c1-spoof')).toBe(401);
      expect(await failedLogin(app, '10.3.3.99', 'c1-spoof')).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('the live-updates stream tells nginx not to buffer it', async () => {
    const src = readFileSync(join(__dirname, 'sync.ts'), 'utf8');
    expect(src).toContain("'X-Accel-Buffering': 'no'");
  });
});
