// useMemberNames tests — D2
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { IncidentMetaContext, type IncidentMeta } from '../contexts/IncidentMetaContext.js';
import '../i18n.ts';
import { useMemberNames } from './useMemberNames.js';

const meta: IncidentMeta = {
  incident: null,
  members: [
    { id: 'u1', username: 'anna', displayName: 'Anna Ek', role: 'staff_member', functionIds: ['f1'] },
    { id: 'u2', username: 'bo', displayName: null, role: 'observer', functionIds: [] },
  ],
  functions: [{ id: 'f1', name: 'Ledning' }],
  loaded: true,
  hasData: true,
  reload: async () => {},
};
const wrapper = ({ children }: { children: ReactNode }) => (
  <IncidentMetaContext.Provider value={meta}>{children}</IncidentMetaContext.Provider>
);

describe('useMemberNames', () => {
  it('prefers displayName and falls back to username', () => {
    const { result } = renderHook(() => useMemberNames(), { wrapper });
    expect(result.current.userName('u1')).toBe('Anna Ek');
    expect(result.current.userName('u2')).toBe('bo');
  });
  it('shows "Okänd användare" for an unknown user', () => {
    const { result } = renderHook(() => useMemberNames(), { wrapper });
    expect(result.current.userName('gone')).toBe('Okänd användare');
  });
  it('names functions, null as whole incident, unknown as unknown', () => {
    const { result } = renderHook(() => useMemberNames(), { wrapper });
    expect(result.current.functionName('f1')).toBe('Ledning');
    expect(result.current.functionName(null)).toBe('Hela insatsen');
    expect(result.current.functionName('zzz')).toBe('Okänd funktion');
  });
  it('does not crash outside a provider', () => {
    const { result } = renderHook(() => useMemberNames());
    expect(result.current.userName('u1')).toBe('Okänd användare');
  });
});
