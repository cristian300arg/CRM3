import { useEffect, useState, type FormEvent } from 'react';
import {
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  sendUserPasswordReset,
  signInWithEmail,
  signInWithGoogle,
} from '../../lib/firebase';
import { useTheme } from '../../lib/theme';
import { BeliraLogo, GoogleBrandIcon } from './BrandIcons';
import { Button } from './Common';

export function AuthScreen({
  externalError,
  onRetryConnection,
}: {
  externalError?: string;
  onRetryConnection?: () => Promise<void> | void;
}) {
  const { theme, toggleTheme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(externalError ?? '');
  const [info, setInfo] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (externalError) {
      setError(externalError);
      setBusy(false);
    }
  }, [externalError]);

  async function handleGoogleLogin() {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      const msg = err instanceof Error ? err.message : '';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.includes('popup-closed-by-user')
      ) {
        setError('Se cerró la ventana de acceso antes de completar el ingreso.');
      } else if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setError(
          `Este dominio (${host}) no está autorizado en Firebase Authentication. Agregalo en "Authorized domains" en Firebase Console.`,
        );
      } else if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        setError(
          'El navegador bloqueó la ventana emergente de Google. Habilitá los popups para este sitio e intentá nuevamente.',
        );
      } else if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
        setError('El proveedor de Google no está habilitado en Firebase Authentication.');
      } else {
        setError(
          code
            ? `No se pudo iniciar sesión con Google (${code}).`
            : 'No se pudo iniciar sesión con Google. Intentá nuevamente.',
        );
      }
      setBusy(false);
    }
  }

  async function handlePasswordLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
    if (!email.trim() || !email.includes('@')) {
      setError(
        'Escribí primero tu correo electrónico en el campo de arriba para enviarte el enlace.',
      );
      return;
    }
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await sendUserPasswordReset(email);
      setInfo(
        `Si ${email.trim().toLowerCase()} está habilitado, te enviamos un correo para crear o cambiar tu contraseña.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el enlace.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <aside className="login-aside">
        <div>
          <div className="py-2">
            <BeliraLogo variant="vertical" className="items-start text-left" />
          </div>
          <p className="text-xs text-muted-foreground mt-6 leading-relaxed">
            Plataforma integral para el seguimiento comercial de marcas, inversores, conversaciones
            omnicanal, mails, tareas y agenda ejecutiva.
          </p>
        </div>
        <div className="login-bottom border-t pt-5 text-xs text-muted-foreground space-y-2">
          <p className="font-semibold text-foreground">Acceso privado autorizado</p>
          <p>
            Solo las cuentas habilitadas por la propietaria pueden ingresar y operar en los
            módulos de BELIRA.
          </p>
        </div>
      </aside>

      <main className="login-workspace">
        <div className="flex justify-end px-5 pt-4">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
            className="inline-flex items-center gap-2 rounded-full border bg-card px-3.5 py-1.5 text-xs font-semibold text-foreground hover:border-primary/50 transition-colors shadow-xs"
          >
            {theme === 'dark' ? <Sun size={14} className="text-primary" /> : <Moon size={14} className="text-primary" />}
            <span>{theme === 'dark' ? 'Tema claro' : 'Tema oscuro'}</span>
          </button>
        </div>

        <div className="login-form">
          <div className="panel p-7 sm:p-8">
            <div className="auth-emblem">
              <LockKeyhole size={24} />
            </div>
            <p className="eyebrow mb-2.5">TU ESPACIO DE TRABAJO</p>
            <h1>Ingresá a BELIRA</h1>
            <p className="text-sm text-muted-foreground mt-3 mb-6">
              Accedé con Google (también habilita tu Gmail y Calendar en vivo) o con tu usuario y
              contraseña asignados.
            </p>

            <button
              type="button"
              className="gsi-material-button"
              disabled={busy}
              onClick={handleGoogleLogin}
            >
              {busy ? (
                <LoaderCircle size={20} className="animate-spin text-primary" />
              ) : (
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <GoogleBrandIcon size={20} />
                  </div>
                  <span className="gsi-material-button-contents">Sign in with Google</span>
                </div>
              )}
            </button>

            <div className="flex items-center gap-3 my-6">
              <div className="h-px bg-border flex-1" />
              <span className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
                o con usuario y contraseña
              </span>
              <div className="h-px bg-border flex-1" />
            </div>

            <form onSubmit={handlePasswordLogin} className="space-y-3.5">
              <div>
                <label className="field-label" htmlFor="login-email">
                  Correo electrónico
                </label>
                <input
                  id="login-email"
                  type="email"
                  className="field"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="usuario@empresa.com"
                  autoComplete="email"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="login-password">
                  Contraseña
                </label>
                <input
                  id="login-password"
                  type="password"
                  className="field"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                <Button type="submit" className="w-full sm:w-auto flex-1" disabled={busy}>
                  <KeyRound size={15} />
                  Ingresar con contraseña
                </Button>
                <button
                  type="button"
                  onClick={() => void handleForgotPassword()}
                  disabled={busy}
                  className="text-xs text-primary font-semibold hover:underline"
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </div>
            </form>

            {(error || externalError) && (
              <div
                role="alert"
                className="text-sm text-destructive bg-[var(--destructive-soft)] p-3.5 rounded-lg mt-4 border border-[var(--destructive-border)] space-y-2.5"
              >
                <p>{error || externalError}</p>
                {onRetryConnection && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      Promise.resolve(onRetryConnection()).finally(() => setBusy(false));
                    }}
                  >
                    <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
                    Reintentar conexión
                  </Button>
                )}
              </div>
            )}

            {info && (
              <p
                role="status"
                className="text-sm text-accent-foreground bg-accent p-3.5 rounded-lg mt-4 border border-primary/30"
              >
                {info}
              </p>
            )}

            <div className="mt-7 pt-5 border-t space-y-3">
              <div className="flex gap-3">
                <ShieldCheck size={17} className="text-primary shrink-0 mt-0.5" />
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Cada integrante cuenta con credenciales propias e independientes. Toda modificación
                  queda auditada con usuario, fecha y hora.
                </p>
              </div>
              <div className="flex gap-3">
                <Mail size={17} className="text-primary shrink-0 mt-0.5" />
                <p className="text-xs text-muted-foreground leading-relaxed">
                  La propietaria administra altas, bajas, roles y restablecimiento de contraseñas
                  desde <strong>Configuración</strong>.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
