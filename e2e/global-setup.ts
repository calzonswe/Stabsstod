// Playwright global setup. Runs after the isolated e2e stack is up
// (docker-compose.e2e.yml, port 3101) and before any test.
//
// API only: no direct database access. The stack is recreated for every run,
// so the bootstrap admin is fresh. We take it through the real
// change-password flow, then create the e2e users.
//
// Credentials for tests:
//   admin       E2E_ADMIN_PASSWORD (env)
//   e2e-chief   E2E_CHIEF_PASSWORD (env), usable immediately
//   e2e-staff2  known password, usable immediately (username/password in
//               e2e/.auth/credentials.json); used by two-users.test.ts
//   e2e-staff   temporary password with must-change-password ON (written to
//               e2e/.auth/credentials.json, git-ignored)
//
// Admin-created accounts must change their password at first login (final
// review I6). The usable users are therefore taken through change-password
// here, by API, with their own session.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE_URL = 'http://localhost:3101';
const here = dirname(fileURLToPath(import.meta.url));

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see e2e/.env.e2e.example)`);
  return v;
}

class Session {
  private cookie = '';

  async call(method: string, path: string, body?: unknown): Promise<Response> {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookies = res.headers.getSetCookie();
    if (setCookies.length > 0) {
      this.cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    }
    return res;
  }

  async must<T>(method: string, path: string, body: unknown, expected: number): Promise<T> {
    const res = await this.call(method, path, body);
    const text = await res.text();
    if (res.status !== expected) {
      throw new Error(`${method} ${path} -> ${res.status} (expected ${expected}): ${text}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }
}

export default async function globalSetup(): Promise<void> {
  const bootstrap = required('E2E_BOOTSTRAP_PASSWORD');
  const adminPassword = required('E2E_ADMIN_PASSWORD');
  const chiefPassword = required('E2E_CHIEF_PASSWORD');

  const admin = new Session();
  const login = await admin.must<{ user?: { mustChangePassword?: boolean }; mustChangePassword?: boolean }>(
    'POST',
    '/api/auth/login',
    { username: 'admin', password: bootstrap },
    200,
  );
  const must = login.mustChangePassword ?? login.user?.mustChangePassword;
  if (must !== true) {
    throw new Error(`Expected bootstrap admin to require a password change, got: ${JSON.stringify(login)}`);
  }
  await admin.must('POST', '/api/auth/change-password', {
    currentPassword: bootstrap,
    newPassword: adminPassword,
  }, 200);

  // Create a user and complete the first-login password change for them.
  const createUsable = async (username: string, password: string, displayName: string) => {
    const initial = `${password}-initial-0`;
    await admin.must('POST', '/api/admin/users', { username, password: initial, displayName }, 201);
    const own = new Session();
    const first = await own.must<{ user: { mustChangePassword: boolean } }>(
      'POST',
      '/api/auth/login',
      { username, password: initial },
      200,
    );
    if (first.user.mustChangePassword !== true) {
      throw new Error(`Expected new user ${username} to require a password change`);
    }
    await own.must('POST', '/api/auth/change-password', { currentPassword: initial, newPassword: password }, 200);
    await own.must('POST', '/api/auth/logout', undefined, 200);
  };

  // e2e-chief: known password, usable immediately.
  await createUsable('e2e-chief', chiefPassword, 'E2E Chief');

  // e2e-staff: admin-created, so must-change-password is ON and the
  // temporary password is known.
  const staffTempPassword = 'Staff-e2e-initial-2026';
  await admin.must('POST', '/api/admin/users', {
    username: 'e2e-staff',
    password: staffTempPassword,
    displayName: 'E2E Staff',
  }, 201);

  // e2e-staff2: usable staff user for tests that must not touch e2e-staff
  // (reserved for the first-login test, which changes its password).
  const staff2Password = 'Staff2-e2e-password-2026';
  await createUsable('e2e-staff2', staff2Password, 'E2E Staff2');

  mkdirSync(join(here, '.auth'), { recursive: true });
  writeFileSync(
    join(here, '.auth', 'credentials.json'),
    JSON.stringify(
      {
        staffUsername: 'e2e-staff',
        staffTempPassword,
        staff2Username: 'e2e-staff2',
        staff2Password,
      },
      null,
      2,
    ),
  );
}
