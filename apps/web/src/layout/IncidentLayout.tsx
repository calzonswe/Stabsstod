// B2: parent route element for every incidents/:id screen. Provides the one
// shared sync context and renders no chrome of its own, so the wall display
// stays full-screen and the workspace header stays inside IncidentDetail.
// D2: also provides the incident's members and functions (cached offline) so
// every screen can show names instead of ids.
import { Suspense } from 'react';
import { Outlet, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.js';
import { IncidentMetaProvider } from '../contexts/IncidentMetaContext.js';
import { PageLoading } from '../components/PageLoading.js';
import { IncidentSyncProvider } from '../sync/IncidentSyncProvider.js';

export default function IncidentLayout() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  // Rendered under RequireAuth, so user is set; guard for type safety.
  if (!id || !user) return null;
  return (
    <IncidentSyncProvider key={`${user.id}:${id}`} incidentId={id} userId={user.id}>
      <IncidentMetaProvider key={`${user.id}:${id}`} incidentId={id} userId={user.id}>
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </IncidentMetaProvider>
    </IncidentSyncProvider>
  );
}
