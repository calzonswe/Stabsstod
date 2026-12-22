// EntityActions tests — B9
//
// Conflict badge + "Versioner" button + dialog with per-field differences
// (labelled via fieldLabels) and resolve-by-choosing-a-version.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import type { RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from '../localStore.js';
import { LocalStore } from '../localStore.js';
import { EntityActions } from './EntityActions.tsx';
import { member, metaWrapper } from '../testMeta.js';

const resolveSpy = vi.fn(async () => {});
vi.mock('../hooks/useResolveConflict.js', () => ({
  useResolveConflict: () => resolveSpy,
}));

function rec(
  id: string,
  authorId: string,
  hlc: string,
  payload: Record<string, unknown>,
  parentIds: string[] = [],
): RecordEnvelope {
  return {
    id,
    entityId: 'e-1',
    entityType: 'task',
    incidentId: 'inc-1',
    parentIds,
    functionId: 'fn-1',
    authorId,
    deviceId: `dev-${authorId}`,
    hlc,
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    schemaVersion: 1,
    payload,
  };
}

const base = rec('r-0', 'author-0', '000000000000001-00000-dev-0', {
  title: 'Släck',
  status: 'open',
});
const headA = rec(
  'r-a',
  'author-a',
  '000000000000002-00000-dev-a',
  { title: 'Släck brand', status: 'open' },
  ['r-0'],
);
const headB = rec(
  'r-b',
  'author-b',
  '000000000000003-00000-dev-b',
  { title: 'Släck', status: 'done' },
  ['r-0'],
);

const conflicted: MaterializedEntity = {
  entityId: 'e-1',
  current: headB,
  heads: [headA, headB],
  conflict: true,
  history: [base, headA, headB],
  retracted: false,
};

const labels = { title: 'Rubrik', status: 'Status' };

function renderActions(entity: MaterializedEntity, canWrite: boolean, onResolved = vi.fn()) {
  const store = new LocalStore({ userId: 'u-ea' });
  render(
    <I18nextProvider i18n={i18n}>
      <EntityActions
        entity={entity}
        fieldLabels={labels}
        canWrite={canWrite}
        store={store}
        actorUserId="me"
        onResolved={onResolved}
      />
    </I18nextProvider>,
      { wrapper: metaWrapper([member('author-a', 'Anna'), member('author-b', 'Bo')]) },
    );
  return { onResolved };
}

afterEach(cleanup);

describe('EntityActions', () => {
  it('shows the Konflikt badge and the Versioner button for a conflicted entity', () => {
    renderActions(conflicted, true);
    expect(screen.getByRole('button', { name: 'Konflikt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
  });

  it('shows no badge without a conflict, but still the Versioner button', () => {
    renderActions(
      { ...conflicted, heads: [headB], conflict: false, history: [base, headB] },
      true,
    );
    expect(screen.queryByRole('button', { name: 'Konflikt' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
  });

  it('dialog lists both versions with per-field differences labelled by fieldLabels', () => {
    renderActions(conflicted, true);
    fireEvent.click(screen.getByRole('button', { name: 'Konflikt' }));
    const dialog = screen.getByRole('dialog');
    const banner = within(dialog).getByTestId('conflict-banner');
    // Both heads, with their authors.
    expect(within(banner).getByText('Anna')).toBeInTheDocument();
    expect(within(banner).getByText('Bo')).toBeInTheDocument();
    // Differing fields labelled with the i18n'd labels.
    expect(within(banner).getAllByText('Rubrik').length).toBe(2);
    expect(within(banner).getAllByText('Status').length).toBe(2);
    expect(within(banner).getByText('Släck brand')).toBeInTheDocument();
    expect(within(banner).getByText('Klart')).toBeInTheDocument();
    // History shows every version with per-field changes.
    const historyList = within(dialog).getByTestId('entity-history');
    expect(within(historyList).getAllByRole('row').length).toBeGreaterThanOrEqual(3);
    expect(within(historyList).getAllByText('Rubrik').length).toBeGreaterThan(0);
  });

  it('choosing a version calls the resolve hook with that payload', async () => {
    resolveSpy.mockClear();
    const { onResolved } = renderActions(conflicted, true);
    fireEvent.click(screen.getByRole('button', { name: 'Konflikt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Använd denna version' }));
    await waitFor(() => expect(resolveSpy).toHaveBeenCalledTimes(1));
    expect(resolveSpy).toHaveBeenCalledWith({
      entity: conflicted,
      chosenPayload: headA.payload,
      actorUserId: 'me',
      functionId: 'fn-1',
      kind: 'put',
    });
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    // Done: the dialog closes by itself.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('canWrite=false hides the resolve buttons but still shows history', () => {
    renderActions(conflicted, false);
    fireEvent.click(screen.getByRole('button', { name: 'Konflikt' }));
    expect(screen.queryByRole('button', { name: 'Använd denna version' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nuvarande version' })).not.toBeInTheDocument();
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
  });

  it('canResolveWith shows a keep button only on versions the user may keep', () => {
    const store = new LocalStore({ userId: 'u-ea-2' });
    render(
      <I18nextProvider i18n={i18n}>
        <EntityActions
          entity={conflicted}
          fieldLabels={labels}
          canWrite={true}
          canResolveWith={(h) => h.id === headA.id}
          store={store}
          actorUserId="me"
        />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Konflikt' }));
    expect(screen.getAllByRole('button', { name: 'Använd denna version' })).toHaveLength(1);
    // headB (current) may not be kept → no button for it.
    expect(screen.queryByRole('button', { name: 'Nuvarande version' })).not.toBeInTheDocument();
  });
});
