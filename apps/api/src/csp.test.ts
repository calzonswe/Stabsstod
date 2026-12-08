import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, tileOriginFrom } from './csp.js';

describe('tileOriginFrom (final review I5)', () => {
  it('takes the origin of an https tile URL template', () => {
    expect(tileOriginFrom('https://tiles.example.org/{z}/{x}/{y}.png')).toBe('https://tiles.example.org');
    expect(tileOriginFrom('https://tiles.example.org:8443/a/{z}/{x}/{y}.png?key=1')).toBe(
      'https://tiles.example.org:8443',
    );
  });
  it('refuses anything that is not a plain https URL', () => {
    for (const bad of [null, undefined, '', 42, 'http://tiles.example.org/{z}', 'javascript:alert(1)', 'not a url', "https://a.example; script-src *"]) {
      expect(tileOriginFrom(bad), String(bad)).toBeNull();
    }
  });
});

describe('buildContentSecurityPolicy', () => {
  it('is strictly self-only without a tile origin', () => {
    const csp = buildContentSecurityPolicy(null);
    expect(csp).toContain("img-src 'self' blob: data:;");
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toMatch(/https?:\/\//);
  });
  it('adds the tile origin to img-src and connect-src only', () => {
    const csp = buildContentSecurityPolicy('https://tiles.example.org');
    expect(csp).toContain("img-src 'self' blob: data: https://tiles.example.org;");
    expect(csp).toContain("connect-src 'self' https://tiles.example.org;");
    expect(csp).toContain("script-src 'self';");
    expect(csp.match(/https:\/\/tiles\.example\.org/g)).toHaveLength(2);
  });
});
