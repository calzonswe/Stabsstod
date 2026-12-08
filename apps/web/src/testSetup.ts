import '@testing-library/jest-dom/vitest';
import { indexedDB } from 'fake-indexeddb';
(globalThis as { indexedDB: unknown }).indexedDB = indexedDB;

// Unmount every rendered tree after each test (B11 fix round 1). Dialogs are
// portalled into document.body, so without this a later test's `screen`
// queries could match a stale dialog left over from an earlier test.
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
afterEach(() => {
  cleanup();
});
