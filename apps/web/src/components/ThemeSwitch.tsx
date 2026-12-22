import { useTranslation } from 'react-i18next';
import { setTheme, useTheme } from '../theme.js';

/** Header switch between the light and the dark theme. */
export function ThemeSwitch() {
  const { t } = useTranslation();
  const dark = useTheme() === 'dark';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={t('theme.dark')}
      title={t('theme.dark')}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${
        dark ? 'bg-indigo-600' : 'bg-slate-300'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#fff] text-[#334155] shadow transition-transform ${
          dark ? 'translate-x-5' : ''
        }`}
      >
        <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor">
          {dark ? (
            <path d="M16.5 12.6A7 7 0 0 1 7.4 3.5a.5.5 0 0 0-.7-.6 7.5 7.5 0 1 0 10.4 10.4.5.5 0 0 0-.6-.7Z" />
          ) : (
            <path d="M10 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-.6-4.5h1.2v2.4H9.4V1.5Zm0 14.6h1.2v2.4H9.4v-2.4ZM1.5 9.4h2.4v1.2H1.5V9.4Zm14.6 0h2.4v1.2h-2.4V9.4ZM3.6 4.4l.8-.8 1.7 1.7-.8.8-1.7-1.7Zm10.3 10.3.8-.8 1.7 1.7-.8.8-1.7-1.7Zm1.7-11.1.8.8-1.7 1.7-.8-.8 1.7-1.7ZM5.3 13.9l.8.8-1.7 1.7-.8-.8 1.7-1.7Z" />
          )}
        </svg>
      </span>
    </button>
  );
}
