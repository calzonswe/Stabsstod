import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const base = {
  DATABASE_URL: 'postgres://u:p@db:5432/x',
  POSTGRES_PASSWORD: 'p',
  ADMIN_PASSWORD: 'a-long-admin-password-1',
};

describe('loadConfig', () => {
  it('does not require SESSION_SECRET', () => {
    expect(() => loadConfig(base)).not.toThrow();
  });
  it('parses TRUST_PROXY', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(loadConfig(base).TRUST_PROXY).toBe(false);
  });
});
