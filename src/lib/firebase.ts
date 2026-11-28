import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';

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

function cleanEnvValue(value: string | undefined): string {
  if (!value) return '';
  return value.trim().replace(/^['"]|['"]$/g, '');
}

const fallbackConfig = readFallbackConfig();

const firebaseConfig = {
  apiKey: cleanEnvValue(import.meta.env.VITE_FIREBASE_API_KEY) || fallbackConfig.apiKey || '',
  authDomain:
    cleanEnvValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) || fallbackConfig.authDomain || '',
  projectId:
    cleanEnvValue(import.meta.env.VITE_FIREBASE_PROJECT_ID) || fallbackConfig.projectId || '',
  storageBucket:
    cleanEnvValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) ||
    fallbackConfig.storageBucket ||
    '',
  messagingSenderId:
    cleanEnvValue(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) ||
    fallbackConfig.messagingSenderId ||
    '',
  appId: cleanEnvValue(import.meta.env.VITE_FIREBASE_APP_ID) || fallbackConfig.appId || '',
  measurementId:
    cleanEnvValue(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID) ||
    fallbackConfig.measurementId ||
    '',
};

const envDatabaseId =
  cleanEnvValue(import.meta.env.VITE_FIREBASE_DATABASE_ID) ||
  cleanEnvValue(import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID);

const rawDatabaseId =
  envDatabaseId ||
  fallbackConfig.firestoreDatabaseId ||
  (firebaseConfig.projectId === 'extended-brace-74cnq'
    ? 'ai-studio-ee9d48e4-c2d2-429f-ac89-39064bc20550'
    : '');

const FIRESTORE_DATABASE_ID =
  rawDatabaseId && rawDatabaseId !== '(default)' ? rawDatabaseId : undefined;

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId
);

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;

if (isFirebaseConfigured) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    try {
      dbInstance = initializeFirestore(
        app,
        {
          localCache: memoryLocalCache(),
          experimentalAutoDetectLongPolling: true,
        },
        FIRESTORE_DATABASE_ID
      );
    } catch {
      dbInstance = getFirestore(app, FIRESTORE_DATABASE_ID || '(default)');
    }
  } catch (err) {
    console.error('Firebase initialization failed:', err);
    app = null;
    dbInstance = null;
  }
} else if (typeof window !== 'undefined') {
  console.warn(
    'Firebase Web SDK is not configured. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_STORAGE_BUCKET, VITE_FIREBASE_MESSAGING_SENDER_ID, and VITE_FIREBASE_APP_ID.'
  );
}

export const firebaseApp = app;
export const db = dbInstance;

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
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: null,
      email: null,
      emailVerified: null,
      isAnonymous: null,
      tenantId: null,
      providerInfo: [],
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
export const FIRESTORE_WRITE_TIMEOUT_MS = 15000;
let networkDisabledByCooldown = false;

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
      networkDisabledByCooldown = true;
    } catch {
      // Ignore network toggle errors
    }
  }
}

export async function ensureFirestoreNetwork(): Promise<boolean> {
  if (!dbInstance) return false;
  if (isQuotaCooldownActive()) return false;
  if (networkDisabledByCooldown) {
    try {
      await enableNetwork(dbInstance);
      networkDisabledByCooldown = false;
    } catch {
      // Ignore if already enabled
    }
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
