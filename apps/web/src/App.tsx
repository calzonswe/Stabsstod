import { createBrowserRouter, Navigate, Outlet, RouterProvider, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { AuthProvider, useAuth, RequireAdmin } from './contexts/AuthContext.js';
import Login from './pages/Login.js';
import ChangePassword from './pages/ChangePassword.js';
import Incidents from './pages/Incidents.js';
import CreateIncident from './pages/CreateIncident.js';
import IncidentDetail from './pages/IncidentDetail.js';
import DashboardPage from './pages/Dashboard.js';
import FunctionHomePage from './pages/FunctionHome.js';
import Account from './pages/Account.js';
import { ReloginDialog } from './components/ReloginDialog.js';
import { LogoutDialog } from './components/LogoutDialog.js';
import IncidentLayout from './layout/IncidentLayout.js';
import { useBackgroundSync } from './sync/useBackgroundSync.js';
import { GlobalSyncIndicator } from './sync/GlobalSyncIndicator.js';
import { PageLoading } from './components/PageLoading.js';
import { LoadErrorNotice } from './components/LoadErrorBoundary.js';

// Heavy, rarely-first pages load on demand. Their chunks are in the offline
// cache (checked at build time by scripts/check-precache.mjs).
const SitrepPage = lazy(() => import('./pages/Sitrep.js'));
const ClosurePlanPage = lazy(() => import('./pages/ClosurePlan.js'));
const EvaluationPage = lazy(() => import('./pages/Evaluation.js'));
const WallPage = lazy(() => import('./pages/Wall.js'));
const Users = lazy(() => import('./pages/Users.js'));
const Settings = lazy(() => import('./pages/Settings.js'));

function Layout() {
  const { t, i18n } = useTranslation();
  const { user, logout, sessionExpired, markSessionExpired } = useAuth();
  // B13: push changes of incidents whose screens are not open.
  const { pendingTotal, problemTotal } = useBackgroundSync(
    user?.id ?? null,
    sessionExpired,
    markSessionExpired,
  );
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const switchLang = () => i18n.changeLanguage(i18n.language === 'sv' ? 'en' : 'sv');
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' && navigator.onLine);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="max-w-7xl mx-auto flex justify-between items-center">
          <Link to="/" className="font-semibold text-slate-900">
            {t('app.name')}
          </Link>
          <div className="flex items-center gap-2">
            <nav className="hidden md:flex items-center gap-4" aria-label={t('nav.main')}>
              <Link
                to="/"
                className={`text-sm ${
                  window.location.pathname === '/'
                    ? 'text-indigo-600 font-medium'
                    : 'text-slate-600 hover:text-indigo-600'
                }`}
              >
                {t('nav.home')}
              </Link>
              {user?.role === 'admin' && (
                <>
                  <Link
                    to="/users"
                    className={`text-sm ${
                      window.location.pathname === '/users'
                        ? 'text-indigo-600 font-medium'
                        : 'text-slate-600 hover:text-indigo-600'
                    }`}
                  >
                    {t('nav.users')}
                  </Link>
                  <Link
                    to="/settings"
                    className={`text-sm ${
                      window.location.pathname === '/settings'
                        ? 'text-indigo-600 font-medium'
                        : 'text-slate-600 hover:text-indigo-600'
                    }`}
                  >
                    {t('nav.settings')}
                  </Link>
                  <Link
                    to="/incidents"
                    className={`text-sm ${
                      window.location.pathname === '/incidents'
                        ? 'text-indigo-600 font-medium'
                        : 'text-slate-600 hover:text-indigo-600'
                    }`}
                  >
                    {t('nav.incidents')}
                  </Link>
                </>
              )}
              <Link
                to="/account"
                className={`text-sm ${
                  window.location.pathname === '/account'
                    ? 'text-indigo-600 font-medium'
                    : 'text-slate-600 hover:text-indigo-600'
                }`}
              >
                {t('nav.account')}
              </Link>
            </nav>
            {user ? (
              <>
                <span className="hidden md:block text-sm text-slate-600">{user.username}</span>
                <GlobalSyncIndicator
                  isOnline={isOnline}
                  pendingTotal={pendingTotal}
                  problemTotal={problemTotal}
                />
                <button
                  onClick={() => setConfirmingLogout(true)}
                  className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50 transition-colors"
                >
                  {t('auth.nav.logout')}
                </button>
              </>
            ) : null}
            <button
              onClick={switchLang}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50 transition-colors"
            >
              {t('lang.current')} → {t('lang.switch')}
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto py-6">
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </main>
      {sessionExpired && <ReloginDialog />}
      {confirmingLogout && user && (
        <LogoutDialog
          userId={user.id}
          onCancel={() => setConfirmingLogout(false)}
          onConfirm={(wipeLocal) => {
            setConfirmingLogout(false);
            void logout({ wipeLocal });
          }}
        />
      )}
    </div>
  );
}

function Home() {
  const { t } = useTranslation();
  return (
    <div className="text-center">
      <h1 className="text-2xl font-bold text-slate-900">{t('home.title')}</h1>
      <p className="mt-2 text-slate-600">{t('home.subtitle')}</p>
    </div>
  );
}

function RequireLogin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = useTranslation();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <span className="text-sm text-slate-600" role="status">
          {t('auth.restoring')}
        </span>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

// RequireLogin plus the forced password change redirect.
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return (
    <RequireLogin>
      {user?.mustChangePassword ? <Navigate to="/change-password" replace /> : children}
    </RequireLogin>
  );
}

export default function App() {
  const router = useMemo(
    () =>
      createBrowserRouter([
        {
          errorElement: <LoadErrorNotice />,
          children: [
            {
              path: '/login',
              element: <Login />,
            },
            {
              path: '/change-password',
              element: (
                <RequireLogin>
                  <ChangePassword />
                </RequireLogin>
              ),
            },
            {
              path: '/',
              element: (
                <RequireAuth>
                  <Layout />
                </RequireAuth>
              ),
              children: [
                { index: true, element: <Home /> },
                {
                  path: 'users',
                  element: (
                    <RequireAdmin>
                      <Users />
                    </RequireAdmin>
                  ),
                },
                {
                  path: 'settings',
                  element: (
                    <RequireAdmin>
                      <Settings />
                    </RequireAdmin>
                  ),
                },
                {
                  path: 'account',
                  element: (
                    <RequireAuth>
                      <Account />
                    </RequireAuth>
                  ),
                },
                {
                  path: 'incidents',
                  element: (
                    <RequireAuth>
                      <Incidents />
                    </RequireAuth>
                  ),
                },
                {
                  path: 'incidents/create',
                  element: (
                    <RequireAdmin>
                      <CreateIncident />
                    </RequireAdmin>
                  ),
                },
                {
                  path: 'incidents/:id',
                  element: (
                    <RequireAuth>
                      <IncidentLayout />
                    </RequireAuth>
                  ),
                  children: [
                    { index: true, element: <IncidentDetail /> },
                    { path: 'dashboard', element: <DashboardPage /> },
                    { path: 'home', element: <FunctionHomePage /> },
                    { path: 'sitrep', element: <SitrepPage /> },
                    { path: 'closure-plan', element: <ClosurePlanPage /> },
                    { path: 'evaluation', element: <EvaluationPage /> },
                    { path: 'wall', element: <WallPage /> },
                  ],
                },
              ],
            },
          ],
        },
      ]),
    [],
  );

  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
