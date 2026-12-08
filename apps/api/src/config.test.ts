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
    expect(loadConfig({ ...base, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
    expect(loadConfig({ ...base, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(loadConfig({ ...base, TRUST_PROXY: '10.0.0.0/8, 192.168.1.5' }).TRUST_PROXY).toBe(
      '10.0.0.0/8, 192.168.1.5',
    );
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'yes' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'abc' })).toThrow(/IP addresses or CIDR/);
    expect(() => loadConfig({ ...base, TRUST_PROXY: '10.0.0.0/33' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ ...base, TRUST_PROXY: '10.0.0.1,,' })).toThrow(/TRUST_PROXY/);
    expect(loadConfig({ ...base, TRUST_PROXY: '::1,fd00::/8' }).TRUST_PROXY).toBe('::1,fd00::/8');
  });
  it('parses LOG_LEVEL (default info)', () => {
    expect(loadConfig(base).LOG_LEVEL).toBe('info');
    expect(loadConfig({ ...base, LOG_LEVEL: 'debug' }).LOG_LEVEL).toBe('debug');
    expect(() => loadConfig({ ...base, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});
