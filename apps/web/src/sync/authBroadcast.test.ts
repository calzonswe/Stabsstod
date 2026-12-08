// B13 fix round 1: tell other tabs that this user's local data is being wiped.
import { describe, expect, it, vi, afterEach } from 'vitest';
import { announceWipe, onAuthBroadcast, AUTH_STORAGE_EVENT_KEY } from './authBroadcast.js';
import { MockBroadcastChannel } from './testBroadcastChannel.js';

afterEach(() => {
  vi.unstubAllGlobals();
  MockBroadcastChannel.reset();
  localStorage.clear();
});

describe('authBroadcast', () => {
  it('delivers a wipe announcement to other tabs over BroadcastChannel', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const otherTab = vi.fn();
    const off = onAuthBroadcast(otherTab);
    // Another tab's message (different sender id) is delivered.
    new MockBroadcastChannel('stabsstod-auth').postMessage({
      type: 'wipe',
      userId: 'u1',
      from: 'other-tab',
    });
    await vi.waitFor(() => expect(otherTab).toHaveBeenCalledWith({ type: 'wipe', userId: 'u1' }));
    // This tab's own announcement is posted but not acted on here.
    announceWipe('u1');
    expect(MockBroadcastChannel.posted.at(-1)).toEqual({
      name: 'stabsstod-auth',
      data: expect.objectContaining({ type: 'wipe', userId: 'u1' }),
    });
    await new Promise((r) => setTimeout(r, 5));
    expect(otherTab).toHaveBeenCalledTimes(1);
    off();
    new MockBroadcastChannel('stabsstod-auth').postMessage({ type: 'wipe', userId: 'u1' });
    await new Promise((r) => setTimeout(r, 5));
    expect(otherTab).toHaveBeenCalledTimes(1);
  });

  it('falls back to the storage event without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const otherTab = vi.fn();
    const off = onAuthBroadcast(otherTab);
    announceWipe('u2');
    expect(localStorage.getItem(AUTH_STORAGE_EVENT_KEY)).not.toBeNull();
    // Simulate the same write coming from another tab (other sender id).
    const raw = JSON.stringify({ type: 'wipe', userId: 'u2', from: 'other-tab', at: 1 });
    // Browsers fire 'storage' only in OTHER tabs; simulate that tab here.
    window.dispatchEvent(new StorageEvent('storage', { key: AUTH_STORAGE_EVENT_KEY, newValue: raw }));
    expect(otherTab).toHaveBeenCalledWith({ type: 'wipe', userId: 'u2' });
    off();
  });

  it('ignores malformed messages', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const handler = vi.fn();
    const off = onAuthBroadcast(handler);
    window.dispatchEvent(new StorageEvent('storage', { key: AUTH_STORAGE_EVENT_KEY, newValue: '{bad' }));
    window.dispatchEvent(
      new StorageEvent('storage', { key: AUTH_STORAGE_EVENT_KEY, newValue: '{"type":"x"}' }),
    );
    expect(handler).not.toHaveBeenCalled();
    off();
  });
});
