// Test helper (D2): provides IncidentMetaContext with named members so a
// component test can assert that names, not ids, are rendered.
import type { ReactNode } from 'react';
import { IncidentMetaContext, type MetaMember } from './contexts/IncidentMetaContext.js';

export function member(id: string, displayName: string): MetaMember {
  return { id, username: id, displayName, role: 'staff_member', functionIds: [] };
}

export function metaWrapper(members: MetaMember[]) {
  return function MetaWrapper({ children }: { children: ReactNode }) {
    return (
      <IncidentMetaContext.Provider
        value={{ incident: null, members, functions: [], loaded: true, hasData: true, reload: async () => {} }}
      >
        {children}
      </IncidentMetaContext.Provider>
    );
  };
}
