import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  EmailAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  verifyBeforeUpdateEmail,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updatePassword,
  linkWithCredential,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  enableNetwork,
  doc,
  getDocFromServer,
  type Firestore,
} from 'firebase/firestore';
import {
  getStorage,
  type FirebaseStorage,
} from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

function createFirestoreDb(): Firestore {
  try {
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      databaseId,
    );
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

export const db = createFirestoreDb();
export const auth = getAuth(app);
export const storage: FirebaseStorage | null = (() => {
  try {
    return getStorage(app);
  } catch {
    return null;
  }
})();

export async function ensureFirestoreOnline(): Promise<void> {
  await enableNetwork(db).catch(() => undefined);
}

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
] as const;

export const GMAIL_SCOPES = WORKSPACE_SCOPES;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
WORKSPACE_SCOPES.forEach((scope) => googleProvider.addScope(scope));

// In-memory Gmail OAuth access token (never persisted in localStorage/sessionStorage)
let cachedGmailToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

function notifyTokenListeners() {
  tokenListeners.forEach((fn) => fn(cachedGmailToken));
}

export function getGmailToken(): string | null {
  return cachedGmailToken;
}

export function subscribeGmailToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  listener(cachedGmailToken);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function clearGmailToken() {
  cachedGmailToken = null;
  notifyTokenListeners();
}

export async function signInWithGoogle(): Promise<{ user: User; gmailToken: string | null }> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedGmailToken = credential?.accessToken ?? null;
  notifyTokenListeners();
  return { user: result.user, gmailToken: cachedGmailToken };
}

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/operation-not-allowed') {
    return 'EMAIL_PASSWORD_DISABLED';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Correo o contraseña incorrectos en este CRM. Si todavía no definiste tu contraseña en esta versión, ingresá con el botón "Sign in with Google" o usá "¿Olvidaste tu contraseña?".';
  }
  if (code === 'auth/user-disabled') {
    return 'Esta cuenta fue deshabilitada en Firebase Authentication.';
  }
  if (code === 'auth/invalid-email') {
    return 'El formato del correo electrónico no es válido.';
  }
  if (code === 'auth/weak-password') {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Demasiados intentos seguidos. Esperá unos minutos e intentá de nuevo.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'EMAIL_ALREADY_IN_USE';
  }
  return err instanceof Error ? err.message : 'No se pudo completar la operación.';
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error('Ingresá tu correo y contraseña.');
  }
  try {
    const res = await signInWithEmailAndPassword(auth, cleanEmail, password);
    if (!res.user.emailVerified) {
      await sendEmailVerification(res.user).catch(() => undefined);
      await firebaseSignOut(auth).catch(() => undefined);
      throw new Error(
        'Tu correo aún no está verificado. Revisá tu casilla (o spam), confirmá el enlace enviado y volvé a ingresar.',
      );
    }
    cachedGmailToken = null;
    notifyTokenListeners();
    return res.user;
  } catch (err) {
    const mapped = mapAuthError(err);
    if (mapped === 'EMAIL_PASSWORD_DISABLED') {
      throw new Error(
        'El acceso con contraseña aún no está activado en Firebase. Ingresá con "Sign in with Google" o habilitá "Correo electrónico/contraseña" en Firebase Console.',
      );
    }
    throw new Error(mapped);
  }
}

export async function provisionUserEmailPassword(
  email: string,
  initialPassword: string,
): Promise<'created' | 'already_exists'> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Ingresá un correo válido.');
  }
  if (initialPassword.length < 6) {
    throw new Error('La contraseña inicial debe tener al menos 6 caracteres.');
  }

  const secondaryApp =
    getApps().find((a) => a.name === 'crm-user-provisioner') ??
    initializeApp(firebaseConfig, 'crm-user-provisioner');
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, initialPassword);
    await sendEmailVerification(cred.user).catch(() => undefined);
    return 'created';
  } catch (err) {
    const mapped = mapAuthError(err);
    if (mapped === 'EMAIL_ALREADY_IN_USE') {
      return 'already_exists';
    }
    if (mapped === 'EMAIL_PASSWORD_DISABLED') {
      throw new Error('EMAIL_PASSWORD_DISABLED');
    }
    throw new Error(mapped);
  } finally {
    await firebaseSignOut(secondaryAuth).catch(() => undefined);
  }
}

export async function sendUserPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Ingresá un correo electrónico válido.');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    const mapped = mapAuthError(err);
    if (mapped === 'EMAIL_PASSWORD_DISABLED') {
      throw new Error(
        'Habilitá "Correo electrónico/contraseña" en Firebase Authentication para enviar enlaces de contraseña.',
      );
    }
    throw new Error(mapped);
  }
}

export function canChangePasswordDirectly(): boolean {
  return Boolean(auth.currentUser?.providerData.some((p) => p.providerId === 'password'));
}

export function hasGoogleAuthProvider(): boolean {
  return Boolean(auth.currentUser?.providerData.some((p) => p.providerId === 'google.com'));
}

export async function reauthenticateForEmailChange(currentPassword?: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No hay una sesión activa.');
  }
  const hasPassword = user.providerData.some((p) => p.providerId === 'password');
  const hasGoogle = user.providerData.some((p) => p.providerId === 'google.com');

  try {
    if (hasPassword && currentPassword && currentPassword.trim().length > 0) {
      const cred = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, cred);
      return;
    }
    if (hasGoogle) {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        login_hint: user.email,
        prompt: 'select_account',
      });
      await reauthenticateWithPopup(user, provider);
      return;
    }
    if (hasPassword) {
      throw new Error('Ingresá tu contraseña actual para confirmar el cambio de correo.');
    }
    throw new Error('Por seguridad, cerrá sesión y volvé a ingresar antes de cambiar tu correo.');
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Se cerró la ventana de confirmación antes de completar la validación.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('El navegador bloqueó la ventana emergente de Google. Habilitá los popups e intentá de nuevo.');
    }
    if (code === 'auth/user-mismatch') {
      throw new Error(
        `Seleccionaste otra cuenta de Google. Elegí tu cuenta actual (${user.email}) para confirmar tu identidad.`,
      );
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
      throw new Error('La contraseña actual ingresada es incorrecta.');
    }
    if (err instanceof Error && !code) {
      throw err;
    }
    throw new Error(mapAuthError(err));
  }
}

export async function requestVerifyBeforeUpdateEmail(newEmail: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No hay una sesión activa.');
  }
  const cleanEmail = newEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 200) {
    throw new Error('Ingresá un correo electrónico válido.');
  }
  if (cleanEmail === user.email.trim().toLowerCase()) {
    throw new Error('El nuevo correo debe ser distinto al correo actual.');
  }
  try {
    await verifyBeforeUpdateEmail(user, cleanEmail);
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/email-already-in-use') {
      throw new Error('Ese correo electrónico ya está registrado en otra cuenta.');
    }
    if (code === 'auth/requires-recent-login') {
      throw new Error('Por seguridad, volvé a confirmar tu identidad o iniciá sesión nuevamente.');
    }
    if (code === 'auth/invalid-email' || code === 'auth/invalid-new-email') {
      throw new Error('El formato del nuevo correo electrónico no es válido.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'No se pudo iniciar la verificación del nuevo correo en Firebase Authentication.',
      );
    }
    throw new Error(mapAuthError(err));
  }
}

export async function changeMyPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No hay una sesión activa.');
  }
  if (newPassword.length < 6) {
    throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
  }
  try {
    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, cred);
    await updatePassword(user, newPassword);
  } catch (err) {
    const mapped = mapAuthError(err);
    throw new Error(
      mapped.startsWith('Correo o contraseña incorrectos')
        ? 'La contraseña actual ingresada es incorrecta.'
        : mapped,
    );
  }
}

export async function linkMyPassword(newPassword: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No hay una sesión activa.');
  }
  if (newPassword.length < 6) {
    throw new Error('La contraseña debe tener al menos 6 caracteres.');
  }
  try {
    const cred = EmailAuthProvider.credential(user.email, newPassword);
    await linkWithCredential(user, cred);
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/provider-already-linked') {
      throw new Error('Tu cuenta ya tiene una contraseña vinculada. Usá "Actualizar contraseña".');
    }
    if (code === 'auth/requires-recent-login') {
      throw new Error('Por seguridad, cerrá sesión, volvé a ingresar con Google e intentá nuevamente.');
    }
    const mapped = mapAuthError(err);
    if (mapped === 'EMAIL_PASSWORD_DISABLED') {
      throw new Error(
        'Primero activá "Correo electrónico/contraseña" en Firebase Authentication para vincular una contraseña.',
      );
    }
    throw new Error(mapped);
  }
}

export async function reconnectGoogleWorkspace(forceConsent = false): Promise<string> {
  const provider = new GoogleAuthProvider();
  WORKSPACE_SCOPES.forEach((scope) => provider.addScope(scope));
  if (auth.currentUser?.email) {
    provider.setCustomParameters(
      forceConsent
        ? { login_hint: auth.currentUser.email, prompt: 'consent' }
        : { login_hint: auth.currentUser.email },
    );
  } else if (forceConsent) {
    provider.setCustomParameters({ prompt: 'consent' });
  }
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('No se recibió el permiso de acceso de Google Workspace (Gmail y Calendar).');
  }
  cachedGmailToken = credential.accessToken;
  notifyTokenListeners();
  return cachedGmailToken;
}

export const reconnectGmail = reconnectGoogleWorkspace;

export async function signOutCrm(): Promise<void> {
  clearGmailToken();
  await firebaseSignOut(auth);
}

export function watchAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      clearGmailToken();
    }
    callback(user);
  });
}

// Startup Firestore connection validation
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
