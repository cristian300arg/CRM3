import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Toaster } from 'sonner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/crm/AuthScreen';
import { Loading } from './components/crm/Common';
import { CrmShell } from './components/crm/Shell';
import { Dashboard } from './components/crm/Dashboard';
import { Records } from './components/crm/Records';
import { RecordDetail } from './components/crm/RecordDetail';
import { Events } from './components/crm/Events';
import { Activity } from './components/crm/Activity';
import { ChannelHub } from './components/crm/ChannelHub';
import { Settings } from './components/crm/Settings';
import { CommercialDashboard } from './components/crm/CommercialDashboard';
import { Leads } from './components/crm/Leads';
import { LeadDetail } from './components/crm/LeadDetail';
import { MyTasks } from './components/crm/MyTasks';
import { OpportunitiesKanban } from './components/crm/OpportunitiesKanban';
import { Reports } from './components/crm/Reports';
import { DocumentsCenter } from './components/crm/DocumentsCenter';
import { AutomationsCenter } from './components/crm/AutomationsCenter';
import { CrmProvider, useCrm } from './lib/crm/CrmContext';
import {
  authorizeAndBootstrap,
  setStoredActiveOrganizationId,
  type CrmSessionAccess,
} from './lib/crm/db';
import { setChannelSyncOrganizationId } from './lib/crm/channelSync';
import { auth, ensureFirestoreOnline, signOutCrm, watchAuth } from './lib/firebase';

import { ThemeProvider, useTheme } from './lib/theme';

function CrmRouter() {
  const { path } = useCrm();

  if (path.startsWith('/leads/')) {
    const id = decodeURIComponent(path.slice('/leads/'.length).split('/')[0] || '');
    if (id) return <LeadDetail id={id} />;
  }

  if (path.startsWith('/marcas/')) {
    const id = decodeURIComponent(path.slice('/marcas/'.length).split('/')[0] || '');
    if (id) return <RecordDetail kind="brands" id={id} />;
  }

  if (path.startsWith('/inversores/')) {
    const id = decodeURIComponent(path.slice('/inversores/'.length).split('/')[0] || '');
    if (id) return <RecordDetail kind="investors" id={id} />;
  }

  switch (path) {
    case '/panel-comercial':
      return <CommercialDashboard />;
    case '/reportes':
      return <Reports />;
    case '/leads':
      return <Leads />;
    case '/mis-tareas':
      return <MyTasks />;
    case '/oportunidades':
      return <OpportunitiesKanban />;
    case '/marcas':
      return <Records kind="brands" />;
    case '/inversores':
      return <Records kind="investors" />;
    case '/canales':
      return <ChannelHub key="canales" mode="all" />;
    case '/mails':
      return <ChannelHub key="mails" mode="mails" />;
    case '/comunicaciones':
      return <ChannelHub key="all" mode="all" />;
    case '/tareas':
      return <Events table="tasks" />;
    case '/calendario':
      return <Events table="meetings" />;
    case '/documentos':
      return <DocumentsCenter />;
    case '/automatizaciones':
      return <AutomationsCenter />;
    case '/actividad':
      return <Activity />;
    case '/configuracion':
      return <Settings />;
    case '/dashboard':
    default:
      return <Dashboard />;
  }
}

function AppInner() {
  const { theme } = useTheme();
  const [authReady, setAuthReady] = useState(false);
  const [access, setAccess] = useState<CrmSessionAccess | null>(null);
  const [authError, setAuthError] = useState('');
  const [canRetryConnection, setCanRetryConnection] = useState(false);

  const runBootstrap = useCallback(
    async (user: User, isActive: () => boolean, requestedOrgId?: string) => {
      setAuthReady(false);
      setAuthError('');
      setCanRetryConnection(false);

      try {
        const sessionAccess = await authorizeAndBootstrap(user, requestedOrgId);
        if (!isActive()) return;
        setChannelSyncOrganizationId(sessionAccess.organizationId);
        setAccess(sessionAccess);
      } catch (err) {
      if (!isActive()) return;
      const raw = err instanceof Error ? err.message : '';
      let parsedError = raw;
      if (raw && raw !== 'UNAUTHORIZED_CRM_USER') {
        try {
          const parsed = JSON.parse(raw) as { error?: string };
          if (parsed?.error) parsedError = parsed.error;
        } catch {
          // keep raw
        }
      }

      const lower = parsedError.toLowerCase();
      const isOffline =
        lower.includes('client is offline') ||
        lower.includes('unavailable') ||
        lower.includes('failed to fetch');

      if (raw === 'UNAUTHORIZED_CRM_USER') {
        setAuthError(
          'Esta cuenta de Google no está autorizada para acceder a BELIRA. Pedile al administrador que la agregue en Configuración.',
        );
        setAccess(null);
        await signOutCrm().catch(() => undefined);
      } else if (isOffline) {
        setCanRetryConnection(true);
        setAuthError(
          'No se pudo conectar con la base de datos (conexión interrumpida o bloqueada temporalmente). Verificá tu internet y tocá "Reintentar conexión".',
        );
        setAccess(null);
      } else {
        setAuthError(parsedError || 'No se pudo validar tu acceso al CRM.');
        setAccess(null);
        await signOutCrm().catch(() => undefined);
      }
    } finally {
      if (isActive()) setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = watchAuth(async (user) => {
      if (!active) return;

      if (!user) {
        setAccess(null);
        setCanRetryConnection(false);
        setAuthReady(true);
        return;
      }

      if (!user.emailVerified) {
        setAuthError(
          'Tu correo electrónico aún no está verificado. Revisá tu casilla (o spam), confirmá el enlace enviado y volvé a ingresar.',
        );
        setAccess(null);
        setCanRetryConnection(false);
        await signOutCrm().catch(() => undefined);
        if (active) setAuthReady(true);
        return;
      }

      await runBootstrap(user, () => active);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [runBootstrap]);

  const handleRetryConnection = useCallback(async () => {
    await ensureFirestoreOnline();
    if (auth.currentUser) {
      await runBootstrap(auth.currentUser, () => true);
    }
  }, [runBootstrap]);

  const handleSwitchOrganization = useCallback(async (orgId: string) => {
    const user = auth.currentUser;
    if (!user) return;
    setStoredActiveOrganizationId(user.uid, orgId);
    const nextAccess = await authorizeAndBootstrap(user, orgId);
    setChannelSyncOrganizationId(nextAccess.organizationId);
    setAccess(nextAccess);
  }, []);

  const handleReloadAccess = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    const nextAccess = await authorizeAndBootstrap(user, access?.organizationId);
    setChannelSyncOrganizationId(nextAccess.organizationId);
    setAccess(nextAccess);
  }, [access?.organizationId]);

  return (
    <ErrorBoundary>
      <Toaster theme={theme} richColors position="top-right" />
      {!authReady ? (
        <div className="min-h-screen flex items-center justify-center bg-background">
          <Loading label="Verificando acceso a BELIRA…" />
        </div>
      ) : !access ? (
        <AuthScreen
          externalError={authError}
          onRetryConnection={canRetryConnection ? handleRetryConnection : undefined}
        />
      ) : (
        <CrmProvider
          key={`${access.uid}_${access.organizationId}`}
          access={access}
          onSwitchOrganization={handleSwitchOrganization}
          onReloadAccess={handleReloadAccess}
        >
          <CrmShell>
            <CrmRouter />
          </CrmShell>
        </CrmProvider>
      )}
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AppInner />
    </ThemeProvider>
  );
}
