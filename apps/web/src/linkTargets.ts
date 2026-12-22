// What a record can be linked to, by name. The link itself is still stored as
// the entity's id.
import { useMemo } from 'react';
import type { LocalStore } from './localStore.js';
import { useEntityVersions } from './hooks/useEntityVersions.js';

export const LINKABLE_TYPES = [
  'log_entry',
  'fact_item',
  'task',
  'decision_request',
  'decision',
  'scenario',
  'briefing',
  'actor',
  'resource',
  'map_feature',
] as const;

export type LinkableType = (typeof LINKABLE_TYPES)[number];

export interface LinkTarget {
  entityId: string;
  type: LinkableType;
  /** The entity's own words: its title, name, question, label or text. */
  title: string;
  /** A retracted target keeps its name but is not offered for new links. */
  retracted: boolean;
}

function titleOf(payload: unknown): string {
  const p = (payload ?? {}) as Record<string, unknown>;
  for (const key of ['title', 'name', 'question', 'label', 'text']) {
    const value = p[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** Everything of the given types in the incident, newest first. */
export function useLinkTargets(
  store: LocalStore | null,
  incidentId: string,
  types: readonly LinkableType[] = LINKABLE_TYPES,
): LinkTarget[] {
  const versions = useEntityVersions(store, incidentId, types);
  return useMemo(
    () =>
      [...versions]
        .map(([entityId, entity]) => ({
          entityId,
          put: [...entity.history].reverse().find((r) => r.kind === 'put'),
          retracted: entity.retracted,
        }))
        .filter((e) => e.put !== undefined && titleOf(e.put.payload) !== '')
        .sort((a, b) => b.put!.hlc.localeCompare(a.put!.hlc))
        .map((e) => ({
          entityId: e.entityId,
          type: e.put!.entityType as LinkableType,
          title: titleOf(e.put!.payload),
          retracted: e.retracted,
        })),
    [versions],
  );
}

/** Option texts stay readable in a drop-down. */
export function shortTitle(title: string, max = 80): string {
  return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}
