// The user list for the member pickers (system admins only).
export interface PickableUser {
  id: string;
  username: string;
  displayName: string | null;
}

interface UserRow {
  id: string;
  username: string;
  // The user administration API answers in snake case.
  display_name?: string | null;
  disabled?: boolean;
}

/** Active users, sorted by the name they are shown with. */
export async function loadActiveUsers(): Promise<PickableUser[]> {
  const res = await fetch('/api/admin/users', { credentials: 'include' });
  if (!res.ok) throw new Error(`API /api/admin/users failed: ${res.status}`);
  const { users } = (await res.json()) as { users: UserRow[] };
  const shown = (u: PickableUser) => u.displayName || u.username;
  return users
    .filter((u) => !u.disabled)
    .map((u) => ({ id: u.id, username: u.username, displayName: u.display_name ?? null }))
    .sort((a, b) => shown(a).localeCompare(shown(b), 'sv'));
}
