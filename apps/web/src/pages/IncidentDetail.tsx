// Incident workspace shell — plan.md §5 / M15
//
// Route /incidents/:id with navigation tabs:
//   Läge (Situation), Inriktning (Direction), Samordning (Coordination),
//   Logg (Logbook), Karta (Map), Stab (Staff), Rapporter (Reports).
//
// Role-aware: write actions are hidden using can() from @stabs/shared.
// Header shows incident name, status, elapsed time, my function,
// sync chip, language switch, bell placeholder.

import { useIncidentStatusUpdates } from '../sync/useIncidentStatusUpdates.js';
import { useNow } from '../time.js';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.js';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { type Actor, type IncidentRole } from '@stabsstod/shared';
import { loadActiveUsers, type PickableUser } from '../users.js';
import MemberEditor from './MemberEditor.js';
import Logbook from './Logbook.js';
import FactBoard from './FactBoard.js';
import SituationEditor from './SituationEditor.js';
import ScenarioBoard from './ScenarioBoard.js';
import MissionDirection from './MissionDirection.js';
import Decisions from './Decisions.js';
import Tasks from './Tasks.js';
import Timeline from './Timeline.js';
import Actors from './Actors.js';
import Attachments from './Attachments.js';
import Briefings from './Briefings.js';
import { PageLoading } from '../components/PageLoading.js';
import { LoadErrorBoundary } from '../components/LoadErrorBoundary.js';
import Resources from './Resources.js';
import Shifts from './Shifts.js';
import Reports from './Reports.js';
import { NotificationBell } from '../components/NotificationBell.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { SyncStatusBadge } from '../sync/SyncStatusBadge.js';
import { useIncidentMeta } from '../contexts/IncidentMetaContext.js';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { useIncidentSync } from '../sync/IncidentSyncProvider.js';

// maplibre-gl, terra-draw and pmtiles live in this on-demand chunk.
const Map = lazy(() => import('./Map.js'));

/** The server could not be reached (e.g. a reverse proxy answering 502/503/504). */
class ServerUnreachableError extends Error {}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: 'include', ...init });
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new ServerUnreachableError(`API ${path} failed: ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json();
}

type IncidentDetail = {
  id: string;
  name: string;
  type: string | null;
  startedAt: string | null;
  status: string;
  createdBy: string;
  createdAt: string;
  role: string;
};
type FunctionRow = { id: string; name: string };
type MemberRow = {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
  functionIds: string[];
};

type TabId =
  'situation' | 'direction' | 'coordination' | 'log' | 'timeline' | 'map' | 'staff' | 'reports';

const TABS: { id: TabId; labelKey: string }[] = [
  { id: 'situation', labelKey: 'incidents.workspace.situation' },
  { id: 'direction', labelKey: 'incidents.workspace.direction' },
  { id: 'coordination', labelKey: 'incidents.workspace.coordination' },
  { id: 'log', labelKey: 'incidents.workspace.log' },
  { id: 'timeline', labelKey: 'incidents.workspace.timeline' },
  { id: 'map', labelKey: 'incidents.workspace.map' },
  { id: 'staff', labelKey: 'incidents.workspace.staff' },
  { id: 'reports', labelKey: 'incidents.workspace.reports' },
];

type StaffSection = 'briefings' | 'shifts' | 'actors' | 'resources' | 'attachments' | 'people';

const STAFF_SECTIONS: { id: StaffSection; labelKey: string }[] = [
  { id: 'briefings', labelKey: 'incidents.staff.briefings' },
  { id: 'shifts', labelKey: 'incidents.staff.shifts' },
  { id: 'actors', labelKey: 'incidents.staff.actors' },
  { id: 'resources', labelKey: 'incidents.staff.resources' },
  { id: 'attachments', labelKey: 'incidents.staff.attachments' },
  { id: 'people', labelKey: 'incidents.staff.people' },
];

function formatElapsed(startedAt: string | null, now: number): string {
  if (!startedAt) return '--:--:--';
  const start = new Date(startedAt).getTime();
  const diffMs = now - start;
  const totalSeconds = Math.floor(diffMs / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export default function IncidentWorkspace() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams<{ id: string }>();
  const now = useNow(1000); // ticking elapsed-time counter
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  // D5 fix round 1: apply status changes announced by the server live.
  useIncidentStatusUpdates(id, (status) =>
    setIncident((prev) => (prev ? { ...prev, status } : prev)),
  );
  const [functions, setFunctions] = useState<FunctionRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  // B5: admin-only member editor. 'new' = add form, otherwise the edited user id.
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [allUsers, setAllUsers] = useState<PickableUser[]>([]);
  // The open tab (and the part of the Stab tab) is in the URL: links, reload
  // and the browser's back button all lead to the right place.
  const activeTab = TABS.find((tab) => tab.id === searchParams.get('tab'))?.id ?? 'situation';
  const activeSection =
    STAFF_SECTIONS.find((s) => s.id === searchParams.get('section'))?.id ?? 'briefings';
  const openTab = (tab: TabId) => setSearchParams({ tab });
  const openSection = (section: StaffSection) => setSearchParams({ tab: 'staff', section });
  // B2: the shared per-incident store (synced by IncidentSyncProvider).
  const { store: localStore } = useIncidentSync();
  const meta = useIncidentMeta();
  const { functionName } = useMemberNames();

  // M39/B2: the sync pipeline (push, pull, live SSE stream) now runs in
  // IncidentSyncProvider for every incident screen, not only the workspace.

  useEffect(() => {
    if (id) {
      void loadIncident();
    }
  }, [id]);

  async function loadIncident() {
    try {
      setError('');
      const data = await api(`/api/incidents/${id}`);
      setIncident(data.incident);
      setFunctions(data.functions);
      setMembers(data.members);
      // Keep the shared names (IncidentMetaContext) in step after edits.
      void meta?.reload();
    } catch (err) {
      // Offline or server down (fetch itself failed, or a proxy answered 502/503/504): fall back to the copy
      // the shared incident context cached for this user, so a reload with no
      // network still opens the workspace (E1). HTTP errors are not masked.
      if (
        (err instanceof TypeError || err instanceof ServerUnreachableError) &&
        meta?.hasData &&
        meta.incident
      ) {
        console.warn('Could not load the incident; using the cached copy:', err);
        setIncident(meta.incident as unknown as IncidentDetail);
        setFunctions(meta.functions);
        setMembers(meta.members as unknown as MemberRow[]);
      } else {
        setError(err instanceof Error ? err.message : 'failed to load incident');
      }
    } finally {
      setLoading(false);
    }
  }

  async function renameFunction(functionId: string, newName: string) {
    try {
      setSaveError('');
      await api(`/api/incidents/${id}/functions/${functionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      });
      await loadIncident();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'rename failed');
    }
  }

  async function saveMember(v: { userId: string; role: IncidentRole; functionIds: string[] }) {
    const isNew = editing === 'new';
    await api(isNew ? `/api/incidents/${id}/members` : `/api/incidents/${id}/members/${v.userId}`, {
      method: isNew ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(v),
    });
    setEditing(null);
    await loadIncident();
  }

  // Build actor for can() permission checks
  const myMember = user && incident && id ? members.find((m) => m.id === user.id) : undefined;
  const actor: Actor | null =
    user && incident && id && myMember
      ? {
          userId: user.id,
          incidentId: id,
          role: incident.role as Actor['role'],
          functionIds: myMember.functionIds,
        }
      : null;

  // Function names: chief/deputy (or admin) of an open incident — the same
  // rule the API enforces on PATCH .../functions/:id (D5).
  const isChiefOrDeputy = incident?.role === 'chief_of_staff' || incident?.role === 'deputy_chief';
  const isAdmin = user?.role === 'admin';

  // B5: only system admins can change members (the API enforces it too), so
  // only they load the user list.
  useEffect(() => {
    if (!isAdmin) return;
    loadActiveUsers()
      .then(setAllUsers)
      .catch(() => setSaveError(t('members.usersLoadFailed')));
  }, [isAdmin]);

  // M32/M33: role-specific landing page —
  //   chief_of_staff / deputy_chief → the dashboard,
  //   every other role             → the function home.
  // Each redirect happens once per browser session per incident (a
  // sessionStorage flag, read synchronously during render so the workspace
  // never flashes first), which keeps the workspace reachable via the
  // landing page's link without a redirect loop. A URL that names a tab is
  // always followed.
  let landing: { path: string; flag: string } | null = null;
  if (incident && !searchParams.has('tab')) {
    const landingPath = isChiefOrDeputy
      ? `/incidents/${incident.id}/dashboard`
      : `/incidents/${incident.id}/home`;
    const landingFlag = isChiefOrDeputy
      ? `dashboard-visited-${incident.id}`
      : `home-visited-${incident.id}`;
    let visited: boolean;
    try {
      visited = sessionStorage.getItem(landingFlag) !== null;
    } catch {
      // sessionStorage unavailable — still redirect.
      visited = false;
    }
    if (!visited) {
      landing = { path: landingPath, flag: landingFlag };
    }
  }
  const landingPath = landing?.path ?? null;
  const landingFlag = landing?.flag ?? null;

  useEffect(() => {
    if (landingPath === null || landingFlag === null) return;
    try {
      sessionStorage.setItem(landingFlag, '1');
    } catch {
      // Ignore: the redirect itself still happens.
    }
    navigate(landingPath, { replace: true });
  }, [landingPath, landingFlag, navigate]);

  if (loading) {
    return <div className="text-center py-10">{t('incidents.loading')}</div>;
  }

  if (error) {
    return (
      <div className="max-w-md mx-auto py-20 text-center">
        <ErrorNotice message={error} onRetry={() => void loadIncident()} />
      </div>
    );
  }

  if (!incident) {
    return <div className="text-center py-10">{t('incidents.detail.notFound')}</div>;
  }

  const elapsed = formatElapsed(incident.startedAt, now);

  return (
    <div className="max-w-7xl mx-auto py-6 space-y-6">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white px-4 py-3 md:sticky md:top-0 z-10">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">{incident.name}</h1>
            <span
              className={`px-2 py-0.5 rounded text-xs font-medium ${
                incident.status === 'active'
                  ? 'bg-green-100 text-green-700'
                  : incident.status === 'winding_down'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-slate-100 text-slate-700'
              }`}
            >
              {t(`incidents.status.${incident.status}`, { defaultValue: incident.status })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <div className="flex items-center gap-2 text-slate-600">
              <span className="font-medium">{t('incidents.header.myFunction')}</span>
              <span>
                {myMember && myMember.functionIds.length > 0
                  ? Array.from(
                      new Set(
                        myMember.functionIds.map(
                          (fid) => functions.find((f) => f.id === fid)?.name ?? functionName(fid),
                        ),
                      ),
                    ).join(', ')
                  : '—'}
              </span>
            </div>
            {incident.status !== 'closed' && (
              <div className="flex items-center gap-2 text-slate-600">
                <span className="font-medium">{t('incidents.header.elapsed')}</span>
                <span>{elapsed}</span>
              </div>
            )}
            <Link
              to={`/incidents/${incident.id}/dashboard`}
              className="text-indigo-600 hover:text-indigo-700"
            >
              {t('incidents.header.overview')}
            </Link>
            <Link
              to={`/incidents/${incident.id}/home`}
              className="text-indigo-600 hover:text-indigo-700"
            >
              {t('incidents.header.myFunctionLink')}
            </Link>
            <SyncStatusBadge />
            {localStore && user && (
              <NotificationBell
                store={localStore}
                incidentId={id!}
                me={{
                  userId: user.id,
                  functionIds: myMember?.functionIds ?? [],
                  role: incident.role as IncidentRole,
                }}
              />
            )}
          </div>
        </div>
      </header>

      {/* Navigation tabs */}
      <nav className="border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 flex gap-1 overflow-x-auto">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                aria-current={isActive ? 'true' : undefined}
                onClick={() => openTab(tab.id)}
                className={`shrink-0 whitespace-nowrap py-3 px-4 text-sm font-medium border-b-2 transition-colors ${
                  isActive
                    ? 'border-indigo-600 text-indigo-600 bg-indigo-50'
                    : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            );
          })}
        </div>
      </nav>

      {error && (
        <div className="max-w-7xl mx-auto px-4">
          <div className="rounded bg-red-50 p-4 text-sm text-red-700 border border-red-100 inline-block">
            {error}
          </div>
        </div>
      )}
      {saveError && (
        <div className="max-w-7xl mx-auto px-4">
          <div className="rounded bg-red-50 p-4 text-sm text-red-700 border border-red-100 inline-block">
            {saveError}
          </div>
        </div>
      )}

      {/* Tab content */}
      <main className="max-w-7xl mx-auto px-4 py-4 min-h-[400px]">
        {activeTab === 'situation' && (
          <>
            <FactBoard
              store={localStore}
              incidentId={id!}
              authorId={user?.id ?? ''}
              actor={actor}
              incidentStatus={incident.status}
              functions={functions}
            />
            <SituationEditor
              store={localStore}
              incidentId={id!}
              authorId={user?.id ?? ''}
              actor={actor}
              incidentStatus={incident.status}
              functions={functions}
            />
            <ScenarioBoard
              store={localStore}
              incidentId={id!}
              authorId={user?.id ?? ''}
              actor={actor}
              incidentStatus={incident.status}
              functions={functions}
              onTaskClick={() => openTab('coordination')}
            />
          </>
        )}
        {activeTab === 'direction' && (
          <>
            <MissionDirection
              store={localStore}
              incidentId={id!}
              authorId={user?.id ?? ''}
              actor={actor}
              incidentStatus={incident.status}
            />
            <Decisions
              store={localStore}
              incidentId={id!}
              authorId={user?.id ?? ''}
              actor={actor}
              incidentStatus={incident.status}
              functions={functions}
              onNavigate={(tab) => openTab(tab)}
            />
          </>
        )}
        {activeTab === 'coordination' && (
          <Tasks
            store={localStore}
            incidentId={id!}
            authorId={user?.id ?? ''}
            actor={actor}
            functions={functions}
            incidentStatus={incident.status}
          />
        )}
        {activeTab === 'log' && (
          <Logbook
            store={localStore}
            incidentId={id!}
            authorId={user?.id ?? ''}
            actor={actor}
            incidentStatus={incident.status}
            functions={functions}
          />
        )}
        {activeTab === 'timeline' && (
          <Timeline
            store={localStore}
            incidentId={id!}
            authorId={user?.id ?? ''}
            actor={actor}
            incidentStatus={incident.status}
            functions={functions}
          />
        )}
        {activeTab === 'map' && (
          <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">
              {t('incidents.workspace.map')}
            </h2>
            {/* Tall enough to draw on, but never taller than what is left of the
                screen below the headers, so the panels on it fit. */}
            <div className="h-[calc(100dvh-22rem)] max-h-[70vh] min-h-96 w-full">
              <LoadErrorBoundary>
                <Suspense fallback={<PageLoading />}>
                  <Map
                    store={localStore}
                    incidentId={id!}
                    authorId={user?.id ?? ''}
                    actor={actor}
                    incidentStatus={incident.status}
                    functions={functions}
                  />
                </Suspense>
              </LoadErrorBoundary>
            </div>
          </div>
        )}
        {activeTab === 'staff' && (
          <div className="space-y-4">
            <nav aria-label={t('incidents.workspace.staff')} className="flex flex-wrap gap-2">
              {STAFF_SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  aria-current={activeSection === sec.id ? 'true' : undefined}
                  onClick={() => openSection(sec.id)}
                  className={`px-3 py-1.5 text-sm rounded border ${
                    activeSection === sec.id
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 font-medium'
                      : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {t(sec.labelKey)}
                </button>
              ))}
            </nav>
            {activeSection !== 'people' && (
            <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
              {activeSection === 'briefings' && (
                <Briefings
                  store={localStore}
                  incidentId={id!}
                  authorId={user?.id ?? ''}
                  actor={actor}
                  functions={functions}
                  incidentStatus={incident.status}
                />
              )}
              {activeSection === 'shifts' && (
                <Shifts
                  store={localStore}
                  incidentId={id!}
                  authorId={user?.id ?? ''}
                  actor={actor}
                  functions={functions}
                  incidentStatus={incident.status}
                  members={members}
                />
              )}
              {activeSection === 'actors' && (
                <Actors
                  store={localStore}
                  incidentId={id!}
                  authorId={user?.id ?? ''}
                  actor={actor}
                  incidentStatus={incident.status}
                  functions={functions}
                />
              )}
              {activeSection === 'resources' && (
                <Resources
                  store={localStore}
                  incidentId={id!}
                  authorId={user?.id ?? ''}
                  actor={actor}
                  functions={functions}
                  incidentStatus={incident.status}
                  members={members}
                />
              )}
              {activeSection === 'attachments' && (
                <Attachments
                  store={localStore}
                  incidentId={id!}
                  authorId={user?.id ?? ''}
                  actor={actor}
                  incidentStatus={incident.status}
                  functions={functions}
                />
              )}
            </div>
            )}
            {activeSection === 'people' && (
              <>
            {/* Functions and members: only on the Stab tab (D4) */}
            <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
              <h2 className="text-lg font-semibold text-slate-900 mb-4">
                {t('incidents.detail.functions')}
              </h2>
              <div className="space-y-3">
                {functions.map((f) => (
                  <div key={f.id} className="flex items-center gap-4">
                    {(isChiefOrDeputy || isAdmin) && incident.status !== 'closed' ? (
                      <input
                        type="text"
                        defaultValue={f.name}
                        aria-label={t('incidents.function.name')}
                        onBlur={(e) =>
                          e.target.value !== f.name && renameFunction(f.id, e.target.value)
                        }
                        className="flex-1 px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
                      />
                    ) : (
                      <>
                        <span className="text-sm text-slate-900 font-medium">{f.name}</span>
                        <span className="text-sm text-slate-500">
                          {t('incidents.detail.viewOnly')}
                        </span>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
              <h2 className="text-lg font-semibold text-slate-900 mb-4">
                {t('incidents.detail.members')}
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                        {t('incidents.col.username')}
                      </th>
                      <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                        {t('incidents.col.displayName')}
                      </th>
                      <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                        {t('incidents.col.memberRole')}
                      </th>
                      <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                        {t('incidents.col.functions')}
                      </th>
                      {isAdmin && <th scope="col" className="px-4 py-3" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {members.length === 0 ? (
                      <tr>
                        <td
                          colSpan={isAdmin ? 5 : 4}
                          className="px-4 py-8 text-center text-slate-500"
                        >
                          {t('incidents.detail.membersEmpty')}
                        </td>
                      </tr>
                    ) : (
                      members.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 text-sm text-slate-900 font-medium">
                            {m.username}
                          </td>
                          <td className="px-4 py-3 text-sm text-slate-600">
                            {m.displayName || t('incidents.col.noDisplayName')}
                          </td>
                          <td className="px-4 py-3 text-sm text-slate-600">
                            {t(`shifts.role.${m.role}`, { defaultValue: m.role })}
                          </td>
                          <td className="px-4 py-3 text-sm text-slate-600">
                            {m.functionIds.length === 0 ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              m.functionIds
                                .map(
                                  (fid) =>
                                    functions.find((f) => f.id === fid)?.name ?? functionName(fid),
                                )
                                .join(', ')
                            )}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-3 text-sm">
                              <button
                                type="button"
                                onClick={() => setEditing(m.id)}
                                className="text-indigo-600 hover:underline"
                              >
                                {t('members.edit')}
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {isAdmin && (
              <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
                <h2 className="text-lg font-semibold text-slate-900 mb-4">
                  {editing && editing !== 'new'
                    ? t('members.edit')
                    : t('incidents.detail.addMember')}
                </h2>
                {editing === null ? (
                  <button
                    type="button"
                    onClick={() => setEditing('new')}
                    className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 transition-colors"
                  >
                    {t('incidents.detail.addMember')}
                  </button>
                ) : (
                  <MemberEditor
                    key={editing}
                    users={
                      editing === 'new'
                        ? allUsers.filter((u) => !members.some((m) => m.id === u.id))
                        : allUsers.filter((u) => u.id === editing)
                    }
                    functions={functions}
                    initial={(() => {
                      const m = members.find((x) => x.id === editing);
                      return m
                        ? { userId: m.id, role: m.role as IncidentRole, functionIds: m.functionIds }
                        : undefined;
                    })()}
                    onSave={saveMember}
                    onCancel={() => setEditing(null)}
                  />
                )}
              </div>
            )}
              </>
            )}
          </div>
        )}
        {activeTab === 'reports' && (
          <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
            <h2 className="text-lg font-semibold text-slate-900 mb-4">
              {t('incidents.workspace.reports')}
            </h2>
            <Reports
              incidentId={id!}
              actor={actor}
              incidentName={incident.name}
              incidentStatus={incident.status}
            />
          </div>
        )}
      </main>
    </div>
  );
}
