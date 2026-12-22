import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.js';
import './index.css';
import './i18n.ts';
import { registerSW } from 'virtual:pwa-register';
import { setSwRegistrationError } from './swStatus.js';
import { initTheme } from './theme.js';

initTheme();

// A lazily loaded chunk that is gone (stale tab after an update) cannot be
// recovered by retrying: reload once to pick up the new build. The session
// flag stops a reload loop if the reload does not help.
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem('chunkReloaded') === '1') return;
  sessionStorage.setItem('chunkReloaded', '1');
  event.preventDefault();
  window.location.reload();
});

// Register the PWA service worker for offline support.
registerSW({
  onNeedRefresh: () => {
    // A new service worker is waiting to be installed.
    // The page will reload automatically on next visit or when the SW takes over.
  },
  onRegisterError: (err) => {
    console.error('[offline] service worker registration failed:', err);
    setSwRegistrationError(err instanceof Error ? err.message : String(err));
  },
  onOfflineReady: () => {
    // The app is ready to work offline.
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
