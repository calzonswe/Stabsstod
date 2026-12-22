import { Forbidden } from '../components/Forbidden.js';
import { clearIncidentMetaCache } from './IncidentMetaContext.js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { LocalStore } from '../localStore.js';
import { shutdownAllSync } from '../sync/activeSync.js';
import { announceWipe, onAuthBroadcast } from '../sync/authBroadcast.js';

export interface AuthUser {
  id: string;
  username: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: (opts?: { wipeLocal?: boolean }) => Promise<void>;
  /** True after a 401 from the sync API: the re-login dialog is shown. */
  sessionExpired: boolean;
  markSessionExpired: () => void;
  /** True when the last logout could not delete the local data. */
  logoutError: boolean;
  changePassword: (current: string, newPassword: string) => Promise<void>;
  isAuthenticated: () => boolean;
}

/** The server refused the change; carries its answer so the page can say why. */
export class ChangePasswordError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`change password failed: ${status}`);
    this.name = 'ChangePasswordError';
  }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Like useAuth, but returns undefined outside an AuthProvider (used by the sync provider). */
export function useOptionalAuth(): AuthContextType | undefined {
  return useContext(AuthContext);
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

// Offline-first session: the last server-verified user is persisted so the
// app stays signed in across reloads while the network is down (the M13
// smoke test depends on this).
const AUTH_STORAGE_KEY = 'stabsstod-auth-user';

function readStoredUser(): AuthUser | null {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null',
    ) as Partial<AuthUser> | null;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.username !== 'string') {
      return null;
    }
    return {
      id: parsed.id,
      username: parsed.username,
      role: parsed.role === 'user' ? 'user' : 'admin',
      mustChangePassword: parsed.mustChangePassword === true,
    };
  } catch {
    return null;
  }
}

function persistUser(user: AuthUser | null): void {
  try {
    if (user) {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Storage unavailable (quota, private mode) — in-memory session only.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  useEffect(() => {
    void fetchMe();
  }, []);

  // B13 fix round 1: another tab is wiping this user's local data. Stop all
  // sync here and close the stores so this tab neither blocks the delete nor
  // re-creates the database, then sign out (the router shows the login page).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    return onAuthBroadcast((evt) => {
      if (evt.type !== 'wipe' || evt.userId !== userId) return;
      console.warn('Local data is being deleted in another tab: stopping sync and signing out.');
      // Same as the wiping tab: drop the names cache and block late re-writes.
      clearIncidentMetaCache();
      void shutdownAllSync()
        .catch((err: unknown) => console.error('Could not stop sync for the wipe:', err))
        .finally(() => {
          setSessionExpired(false);
          setUser(null);
          persistUser(null);
        });
    });
  }, [userId]);

  async function fetchMe() {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        persistUser(data.user);
      } else {
        // The server says we are signed out (expired or invalid session).
        setUser(null);
        persistUser(null);
      }
    } catch {
      // Offline (or transient network error): keep the last known session so
      // the app remains usable after a reload while the network is down.
      setUser(readStoredUser());
    } finally {
      setLoading(false);
    }
  }

  async function login(username: string, password: string) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      throw new Error('login failed');
    }
    const data = await res.json();
    setUser(data.user);
    persistUser(data.user);
    setSessionExpired(false);
  }

  async function logout(opts: { wipeLocal?: boolean } = {}) {
    const userId = user?.id;
    setLogoutError(false);
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Offline: server-side cleanup is best-effort; the local session is
      // cleared regardless.
    }
    if (opts.wipeLocal && userId) {
      // Names cache first and independently: it must go even if the database
      // delete below fails.
      clearIncidentMetaCache();
      try {
        // Tell other tabs first (they stop their sync and close the
        // database), then stop every engine here so none can re-create it.
        // delete() waits (bounded) while another tab still holds it open.
        announceWipe(userId);
        await shutdownAllSync();
        await new LocalStore({ userId }).delete();
      } catch (err) {
        console.error('Could not delete local data on logout:', err);
        setLogoutError(true);
      }
    }
    setSessionExpired(false);
    setUser(null);
    persistUser(null);
  }

  async function changePassword(current: string, newPassword: string) {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: current, newPassword }),
    });
    if (!res.ok) {
      throw new ChangePasswordError(res.status, await res.json().catch(() => null));
    }
    if (user) {
      const updated: AuthUser = { ...user, mustChangePassword: false };
      setUser(updated);
      persistUser(updated);
    }
  }

  const value: AuthContextType = {
    user,
    loading,
    login,
    logout,
    sessionExpired,
    logoutError,
    markSessionExpired: () => setSessionExpired(true),
    changePassword,
    isAuthenticated: () => !!user,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return null;
  }
  if (!user || user.role !== 'admin') {
    return <Forbidden />;
  }
  return <>{children}</>;
}
