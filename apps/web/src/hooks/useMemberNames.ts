// D2: people and functions by name, never by id.
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useIncidentMeta } from '../contexts/IncidentMetaContext.js';

export interface MemberNames {
  /** Display name, else username, else "Okänd användare" (e.g. left the incident). */
  userName(id: string): string;
  /** Function name; null = "Hela insatsen"; unknown id = "Okänd funktion". */
  functionName(id: string | null): string;
  /** The name when the id is a known member or function, else null. */
  knownName(id: string): string | null;
  /** All members with their display names (for pickers). */
  members: { id: string; name: string; role: string; functionIds: string[] }[];
}

export function useMemberNames(): MemberNames {
  const { t } = useTranslation();
  const meta = useIncidentMeta();
  const members = meta?.members;
  const functions = meta?.functions;

  const userName = useCallback(
    (id: string) => {
      const m = members?.find((x) => x.id === id);
      if (m) return m.displayName || m.username;
      // Not loaded yet: neutral placeholder, never a wrong label.
      if (meta && !meta.loaded) return '…';
      // Offline with nothing cached: keep entries distinguishable.
      if (meta && !meta.hasData) return t('common.userShort', { id: id.slice(-4) });
      return t('common.unknownUser');
    },
    [members, meta, t],
  );
  const functionName = useCallback(
    (id: string | null) => {
      if (id === null) return t('common.incidentWide');
      const name = functions?.find((f) => f.id === id)?.name;
      if (name) return name;
      if (meta && !meta.loaded) return '…';
      return t('common.unknownFunction');
    },
    [functions, meta, t],
  );
  const knownName = useCallback(
    (id: string) => {
      const m = members?.find((x) => x.id === id);
      if (m) return m.displayName || m.username;
      return functions?.find((f) => f.id === id)?.name ?? null;
    },
    [members, functions],
  );
  const list = useMemo(
    () => (members ?? []).map((m) => ({
        id: m.id,
        name: m.displayName || m.username,
        role: m.role,
        functionIds: m.functionIds,
      })),
    [members],
  );
  return { userName, functionName, knownName, members: list };
}
