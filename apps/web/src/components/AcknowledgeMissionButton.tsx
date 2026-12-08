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
import { canEditEntity } from '../writeContext.js';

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
  const [failed, setFailed] = useState(false);

  // Only the chief of staff acknowledges; the write itself must also be
  // accepted by the shared permission check (same as the server's push).
  const payload = mission?.current?.payload as MissionPayloadShape | undefined;
  if (!actor || actor.role !== 'chief_of_staff') return null;
  if (!mission || mission.retracted || !payload || payload.acknowledgedByChief) return null;
  // Check the exact record the click would write (plan §7: the chief may only
  // set acknowledgedByChief) with the same rule the server applies on push.
  const wouldWrite = {
    ...payload,
    acknowledgedByChief: { userId: actor.userId, at: new Date().toISOString() },
  };
  if (!canEditEntity(actor, 'mission', mission, wouldWrite, incidentStatus)) return null;

  async function onClick() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await acknowledge();
    } catch (err) {
      console.error('acknowledge mission failed', { incidentId, err });
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={busy}
        className="px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
      >
        {t('mission.acknowledge')}
      </button>
      {failed && (
        <span role="alert" className="text-xs text-red-700">
          {t('mission.acknowledgeFailed')}
        </span>
      )}
    </>
  );
}
