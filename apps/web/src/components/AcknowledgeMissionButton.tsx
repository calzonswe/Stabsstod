// AcknowledgeMissionButton — D4 / M20
//
// THE one place the chief of staff acknowledges the mission. Used on the
// Inriktning tab, the dashboard and the function home, so all three behave the
// same: one button, shown only while the current mission version is not yet
// acknowledged, calling useMission().acknowledge (a new mission version =
// the same content + acknowledgedByChief, parents = current heads).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Actor } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { useMission, type MissionPayloadShape } from '../hooks/useMissionDirection.js';
import { canCreate } from '../writeContext.js';

export interface AcknowledgeMissionButtonProps {
  store: LocalStore | null;
  incidentId: string;
  actor: Actor | null;
  incidentStatus?: string;
}

export function AcknowledgeMissionButton({
  store,
  incidentId,
  actor,
  incidentStatus,
}: AcknowledgeMissionButtonProps) {
  const { t } = useTranslation();
  const { mission, acknowledge } = useMission(store, incidentId, actor?.userId ?? '');
  const [busy, setBusy] = useState(false);

  // Only the chief of staff acknowledges; the write itself must also be
  // accepted by the shared permission check (same as the server's push).
  const allowed =
    actor?.role === 'chief_of_staff' &&
    canCreate(
      actor,
      { entityType: 'mission', functionId: null, payload: {}, kind: 'put' },
      incidentStatus,
    );
  const payload = mission?.current?.payload as MissionPayloadShape | undefined;
  if (!allowed || !mission || mission.retracted || !payload || payload.acknowledgedByChief) {
    return null;
  }

  async function onClick() {
    if (busy) return;
    setBusy(true);
    try {
      await acknowledge();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={busy}
      className="px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
    >
      {t('mission.acknowledge')}
    </button>
  );
}
