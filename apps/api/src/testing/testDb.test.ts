import { describe, expect, it } from 'vitest';
import { assertTestDatabase } from './testDb.js';

describe('assertTestDatabase', () => {
  it('accepts a database whose name ends in _test', () => {
    expect(() =>
      assertTestDatabase('postgres://postgres:x@localhost:5432/stabsstod_test'),
    ).not.toThrow();
  });
  it('refuses the live database', () => {
    expect(() => assertTestDatabase('postgres://postgres:x@localhost:5432/stabsstod')).toThrow(
      /must end in _test/,
    );
  });
  it('refuses an empty value', () => {
    expect(() => assertTestDatabase('')).toThrow(/TEST_DATABASE_URL/);
  });
});
