import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, tileOriginFrom } from './csp.js';

describe('tileOriginFrom (final review I5)', () => {
  it('takes the origin of an https tile URL template', () => {
    expect(tileOriginFrom('https://tiles.example.org/{z}/{x}/{y}.png')).toBe('https://tiles.example.org');
    expect(tileOriginFrom('https://tiles.example.org:8443/a/{z}/{x}/{y}.png?key=1')).toBe(
      'https://tiles.example.org:8443',
    );
  });
  it('refuses wildcard hosts and CSP control characters (re-review N1)', () => {
    for (const bad of [
      'https://*/{z}/{x}/{y}.png',
      'https://*.x.org/{z}/{x}/{y}.png',
      'https://a;sandbox/x',
      'https://a;connect-src/x',
      'https://a%3bb.com/x',
      "https://a'unsafe-inline'/x",
      'https://a,b.org/x',
    ]) {
      expect(tileOriginFrom(bad), bad).toBeNull();
    }
  });
  it('accepts plain host names, ports and IP literals', () => {
    expect(tileOriginFrom('https://tiles.example.org')).toBe('https://tiles.example.org');
    expect(tileOriginFrom('https://Tiles.Example.org:8443/x')).toBe('https://tiles.example.org:8443');
    expect(tileOriginFrom('https://10.0.0.5/{z}')).toBe('https://10.0.0.5');
    expect(tileOriginFrom('https://[fd00::1]:8443/{z}')).toBe('https://[fd00::1]:8443');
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
