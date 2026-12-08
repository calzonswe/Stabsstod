// Dialog — shared modal dialog with focus management (M40).
//
// - role="dialog" + aria-modal + aria-label from the title
// - Escape closes; backdrop click closes
// - focus moves into the dialog on open (first focusable element)
// - Tab/Shift+Tab cycle within the dialog (focus trap)
// - focus is returned to the previously focused element on close
//
// Pages render the action buttons (cancel/confirm) as children, matching
// the existing dialog layouts.

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Open dialogs in opening order (D5.b). Only the top one reacts to Escape
// and Tab, so Escape in a dialog opened from another dialog closes just the
// inner one.
const openDialogs: symbol[] = [];

export interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Width class for the dialog box (default max-w-md). */
  widthClass?: string;
}

export function Dialog({ title, onClose, children, widthClass = 'max-w-md' }: DialogProps) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement | null>(null);
  // Keep the latest onClose in a ref so the effect below does not re-run on
  // every render (re-running would steal focus back to the first element).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const box = boxRef.current;
    if (!box) return;

    const me = Symbol('dialog');
    openDialogs.push(me);
    const focusables = () => Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
    (focusables()[0] ?? box).focus();

    function onKeyDown(e: KeyboardEvent) {
      if (openDialogs[openDialogs.length - 1] !== me) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || active === box) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || active === box) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const at = openDialogs.indexOf(me);
      if (at >= 0) openDialogs.splice(at, 1);
      previouslyFocused?.focus();
    };
  }, []);

  // Rendered into document.body (portal): a dialog opened from inside a card
  // or a sticky/transformed container would otherwise be trapped in that
  // container's stacking context and painted below the page (B11 e2e: the
  // conflict dialog's buttons were covered by its own backdrop).
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="fixed inset-0 bg-black/50"
        onClick={() => onCloseRef.current()}
        aria-hidden="true"
      />
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`relative bg-white rounded-lg p-6 ${widthClass} w-full max-h-[90vh] overflow-y-auto shadow-xl outline-none`}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            className="text-slate-600 hover:text-slate-900"
            aria-label={t('common.close')}
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
