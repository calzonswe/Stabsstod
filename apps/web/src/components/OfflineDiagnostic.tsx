import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getSwRegistrationError, subscribeSwRegistrationError } from '../swStatus.js';

type State =
  | { kind: 'checking' }
  | { kind: 'active' }
  | { kind: 'unavailable'; reasonKey: string; detail?: string };

/**
 * Tells the user whether offline mode works on this device, and if not, why.
 * Offline mode needs a secure page (HTTPS or localhost) and a registered
 * service worker (the browser's built-in offline engine).
 */
export function OfflineDiagnostic() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ kind: 'checking' });

  useEffect(() => {
    let cancelled = false;
    const set = (s: State) => {
      if (!cancelled) setState(s);
    };
    void (async () => {
      if (!window.isSecureContext) {
        set({ kind: 'unavailable', reasonKey: 'offlineDiagnostic.reason.notHttps' });
        return;
      }
      if (!('serviceWorker' in navigator) || !navigator.serviceWorker) {
        set({ kind: 'unavailable', reasonKey: 'offlineDiagnostic.reason.noSupport' });
        return;
      }
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.active) {
          set({ kind: 'active' });
        } else if (getSwRegistrationError()) {
          set({
            kind: 'unavailable',
            reasonKey: 'offlineDiagnostic.reason.error',
            detail: getSwRegistrationError() ?? undefined,
          });
        } else {
          set({ kind: 'unavailable', reasonKey: 'offlineDiagnostic.reason.notRegistered' });
        }
      } catch (err) {
        console.error('[offline] could not check the service worker:', err);
        set({
          kind: 'unavailable',
          reasonKey: 'offlineDiagnostic.reason.error',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    // The registration error can arrive after this page has already looked.
    const unsubscribe = subscribeSwRegistrationError((message) => {
      if (!message) return;
      setState((prev) =>
        prev.kind === 'active'
          ? prev
          : { kind: 'unavailable', reasonKey: 'offlineDiagnostic.reason.error', detail: message },
      );
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return (
    <section className="mt-6 border border-slate-200 rounded-lg p-4" aria-live="polite">
      <h2 className="font-semibold text-slate-900">{t('offlineDiagnostic.title')}</h2>
      {state.kind === 'checking' && <p className="mt-3 text-slate-600">{t('offlineDiagnostic.checking')}</p>}
      {state.kind === 'active' && (
        <p className="mt-3 text-green-700">
          {t('offlineDiagnostic.active')}
        </p>
      )}
      {state.kind === 'unavailable' && (
        <div className="mt-3">
          <p className="text-red-700">{t('offlineDiagnostic.unavailable')}</p>
          <p className="mt-1 text-sm text-slate-600">
            {t(state.reasonKey)}
            {state.detail ? ` (${state.detail})` : ''}
          </p>
        </div>
      )}
    </section>
  );
}
