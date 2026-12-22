// EntityHistory tests — M14

import { describe, expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.ts';
import { EntityHistory } from './EntityHistory.tsx';
import type { RecordEnvelope } from '@stabsstod/shared';
import { member, metaWrapper } from '../testMeta.js';

function makeHistoryRecord(
  id: string,
  entityId: string,
  authorId: string,
  hlc: string,
  kind: 'put' | 'retract' = 'put',
  payload: Record<string, unknown> = { text: 'test' },
): RecordEnvelope {
  return {
    id,
    entityId,
    entityType: 'log_entry',
    incidentId: 'incident-1',
    parentIds: [],
    functionId: null,
    authorId,
    deviceId: 'device-1',
    hlc,
    createdAtClient: new Date().toISOString(),
    kind,
    schemaVersion: 1,
    payload,
  };
}

describe('EntityHistory', () => {
  const history: RecordEnvelope[] = [
    makeHistoryRecord(
      'rec-1',
      'entity-1',
      'author-1',
      '000000000000001-00001-device-1',
      'put',
      { text: 'First version', category: 'info', eventTime: new Date().toISOString(), visibility: 'incident' },
    ),
    makeHistoryRecord(
      'rec-2',
      'entity-1',
      'author-2',
      '000000000000002-00001-device-2',
      'put',
      { text: 'Second version', category: 'info', eventTime: new Date().toISOString(), visibility: 'incident' },
    ),
    makeHistoryRecord(
      'rec-3',
      'entity-1',
      'author-1',
      '000000000000003-00001-device-1',
      'retract',
      { reason: 'Superseded' },
    ),
  ];

  it('shows stored codes as labels', () => {
    const snapshot = {
      ...makeHistoryRecord('s-1', 's', 'a', '000000000000001-00001-device-1', 'put', {
        protectedValues: ['life_health', 'environment', 'environment_economy'],
      }),
      entityType: 'situation_snapshot' as const,
    };
    const task = {
      ...makeHistoryRecord('t-1', 't', 'a', '000000000000002-00001-device-1', 'put', {
        title: 'high',
        priority: 'high',
      }),
      entityType: 'task' as const,
    };
    const { getByText, queryByText } = render(
      <I18nextProvider i18n={i18n}>
        <EntityHistory entityId="s" history={[snapshot, task]} isOpen onClose={vi.fn()} />
      </I18nextProvider>,
    );
    expect(getByText(/Människors liv och hälsa, Miljö och ekonomiska värden$/)).toBeInTheDocument();
    expect(queryByText(/life_health/)).toBeNull();
    expect(getByText(/priority/).closest('li')).toHaveTextContent('Hög');
    // Free text that happens to equal a code is left alone.
    expect(getByText(/title/).closest('li')).toHaveTextContent('high');
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <EntityHistory entityId="entity-1" history={history} isOpen={false} onClose={vi.fn()} />
      </I18nextProvider>,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders all history records when open', () => {
    const onClose = vi.fn();
    const { getAllByText, getByText } = render(
      <I18nextProvider i18n={i18n}>
        <EntityHistory entityId="entity-1" history={history} isOpen={true} onClose={onClose} />
      </I18nextProvider>,
      { wrapper: metaWrapper([member('author-1', 'Anna'), member('author-2', 'Bo')]) },
    );

    expect(getByText('Versionshistorik')).toBeInTheDocument();
    expect(getAllByText('Spara').length).toBe(2);
    expect(getAllByText('Återkalla').length).toBe(1);
    expect(getAllByText('Anna').length).toBe(2);
    expect(getAllByText('Bo').length).toBe(1);
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <EntityHistory entityId="entity-1" history={history} isOpen={true} onClose={onClose} />
      </I18nextProvider>,
    );

    // The dialog is portalled to <body> (cleanup runs after each test).
    const closeBtn = document.body.querySelector('button[aria-label="Stäng"]');
    expect(closeBtn).not.toBeNull();
    fireEvent.click(closeBtn!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
