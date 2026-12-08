// Live incident status — D5 fix round 1 (F4b)
//
// The server announces status changes over SSE ('incident-status'); the sync
// engine re-fires them as INCIDENT_STATUS_EVENT on window. Pages that loaded
// the incident from the API call this hook to apply the new status at once
// (a closed incident becomes read-only without a reload).

import { useEffect, useRef } from 'react';
import { INCIDENT_STATUS_EVENT } from '../syncEngine.js';

export function useIncidentStatusUpdates(
  incidentId: string | undefined,
  onStatus: (status: string) => void,
): void {
  const cb = useRef(onStatus);
  cb.current = onStatus;
  useEffect(() => {
    if (!incidentId) return;
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ incidentId?: string; status?: string }>).detail;
      if (detail?.incidentId === incidentId && typeof detail.status === 'string') {
        cb.current(detail.status);
      }
    };
    window.addEventListener(INCIDENT_STATUS_EVENT, handler);
    return () => window.removeEventListener(INCIDENT_STATUS_EVENT, handler);
  }, [incidentId]);
}
