import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth, type User } from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

interface LocalFirebaseConfig {
  projectId?: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

const localConfigModules = import.meta.glob('/firebase-applet-config.json', {
  eager: true,
}) as Record<string, { default?: LocalFirebaseConfig } | LocalFirebaseConfig>;

function readFallbackConfig(): LocalFirebaseConfig {
  const entry = Object.values(localConfigModules)[0];
  if (!entry) return {};
  if ('default' in entry && entry.default) return entry.default;
  return entry as LocalFirebaseConfig;
}

const fallbackConfig = readFallbackConfig();

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || fallbackConfig.apiKey || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || fallbackConfig.authDomain || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || fallbackConfig.projectId || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || fallbackConfig.storageBucket || '',
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || fallbackConfig.messagingSenderId || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || fallbackConfig.appId || '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || fallbackConfig.measurementId || '',
};

const FIRESTORE_DATABASE_ID =
  import.meta.env.VITE_FIREBASE_DATABASE_ID || fallbackConfig.firestoreDatabaseId || undefined;

export const ADMIN_EMAIL = (
  import.meta.env.VITE_ADMIN_EMAIL || 'juipunjabofficial@gmail.com'
).toLowerCase();

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId
);

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let storageInstance: FirebaseStorage | null = null;

if (isFirebaseConfigured) {
  app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  dbInstance = initializeFirestore(
    app,
    { localCache: memoryLocalCache() },
    FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== '(default)'
      ? FIRESTORE_DATABASE_ID
      : undefined
  );
  authInstance = getAuth(app);
  storageInstance = firebaseConfig.storageBucket
    ? getStorage(app, `gs://${firebaseConfig.storageBucket}`)
    : getStorage(app);
} else if (typeof window !== 'undefined') {
  console.warn(
    'Firebase is not configured. Ensure VITE_FIREBASE_* environment variables or firebase-applet-config.json are present.'
  );
}

export const firebaseApp = app;
export const db = dbInstance;
export const auth = authInstance;
export const storage = storageInstance;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isVerifiedAdminUser(user: User | null | undefined): boolean {
  if (!user || !user.email || !user.emailVerified) return false;
  return user.email.toLowerCase() === ADMIN_EMAIL;
}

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
  path: string | null
): never {
  const currentUser = authInstance?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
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

const QUOTA_COOLDOWN_KEY = 'dmc_firestore_quota_cooldown_until';
const QUOTA_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
export const FIRESTORE_TIMEOUT_MS = 4500;

export function isQuotaError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes('resource-exhausted') ||
    message.includes('quota exceeded') ||
    message.includes('free daily read units')
  );
}

export function isQuotaCooldownActive(): boolean {
  try {
    const raw = localStorage.getItem(QUOTA_COOLDOWN_KEY);
    if (!raw) return false;
    const until = Number(raw);
    if (!Number.isFinite(until)) return false;
    if (Date.now() < until) return true;
    localStorage.removeItem(QUOTA_COOLDOWN_KEY);
    return false;
  } catch {
    return false;
  }
}

export async function triggerQuotaCooldown(): Promise<void> {
  const until = Date.now() + QUOTA_COOLDOWN_MS;
  try {
    localStorage.setItem(QUOTA_COOLDOWN_KEY, String(until));
  } catch {
    // Ignore storage errors
  }
  if (dbInstance) {
    try {
      await disableNetwork(dbInstance);
    } catch {
      // Ignore network toggle errors
    }
  }
}

export async function ensureFirestoreNetwork(): Promise<boolean> {
  if (!dbInstance) return false;
  if (isQuotaCooldownActive()) return false;
  try {
    await enableNetwork(dbInstance);
  } catch {
    // Ignore if already enabled
  }
  return true;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = FIRESTORE_TIMEOUT_MS
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`Firestore operation timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested || !dbInstance || isQuotaCooldownActive()) return;
  connectionTested = true;
  try {
    await withTimeout(getDocFromServer(doc(dbInstance, 'test', 'connection')), FIRESTORE_TIMEOUT_MS);
  } catch (error) {
    if (isQuotaError(error)) {
      await triggerQuotaCooldown();
      return;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && isFirebaseConfigured) {
  void testConnection();
}
