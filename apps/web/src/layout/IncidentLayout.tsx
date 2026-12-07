// B2: parent route element for every incidents/:id screen. Provides the one
// shared sync context and renders no chrome of its own, so the wall display
// stays full-screen and the workspace header stays inside IncidentDetail.
import { Outlet, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.js';
import { IncidentSyncProvider } from '../sync/IncidentSyncProvider.js';

export default function IncidentLayout() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  // Rendered under RequireAuth, so user is set; guard for type safety.
  if (!id || !user) return null;
  return (
    <IncidentSyncProvider key={`${user.id}:${id}`} incidentId={id} userId={user.id}>
      <Outlet />
    </IncidentSyncProvider>
  );
}
