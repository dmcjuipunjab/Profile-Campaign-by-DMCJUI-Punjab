import {
  doc,
  getDoc,
  increment,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  db,
  ensureFirestoreNetwork,
  FIRESTORE_TIMEOUT_MS,
  handleFirestoreError,
  isFirebaseConfigured,
  isQuotaCooldownActive,
  isQuotaError,
  OperationType,
  triggerQuotaCooldown,
  withTimeout,
} from './firebase';
import {
  DEFAULT_CAMPAIGN_CONFIG,
  type CampaignConfig,
} from '../types/campaign';

const LEGACY_STATS_CACHE_KEY = 'dmc_stats_supporters_v2_cache';
const CONFIG_CACHE_KEY = 'dmc_campaign_config_active_cache_v2';
const LEGACY_CONFIG_CACHE_KEY = 'dmc_campaign_config_active_cache';
const BROADCAST_CHANNEL_NAME = 'dmc_jui_punjab_sync';

export const CONFIG_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface CachedConfig {
  config: CampaignConfig;
  cachedAt: number;
}

type SyncMessage = { type: 'CONFIG_UPDATED'; data: CachedConfig };

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
  }
  return channel;
}

function broadcast(msg: SyncMessage): void {
  try {
    getChannel()?.postMessage(msg);
  } catch {
    // Ignore broadcast failures
  }
}

export function clearLegacyStatsStorage(): void {
  try {
    localStorage.removeItem(LEGACY_STATS_CACHE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function readCachedConfig(): CachedConfig | null {
  try {
    localStorage.removeItem(LEGACY_CONFIG_CACHE_KEY);
    const raw = localStorage.getItem(CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedConfig;
    if (!parsed.config || typeof parsed.cachedAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedConfig(config: CampaignConfig): CachedConfig {
  const entry: CachedConfig = {
    config,
    cachedAt: Date.now(),
  };
  try {
    localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage failures
  }
  broadcast({ type: 'CONFIG_UPDATED', data: entry });
  return entry;
}

function normalizeCampaignConfig(raw: Partial<CampaignConfig> | undefined): CampaignConfig {
  if (!raw) return DEFAULT_CAMPAIGN_CONFIG;
  return {
    eyebrow:
      typeof raw.eyebrow === 'string' && raw.eyebrow.trim()
        ? raw.eyebrow.trim()
        : DEFAULT_CAMPAIGN_CONFIG.eyebrow,
    headlineLine1:
      typeof raw.headlineLine1 === 'string' && raw.headlineLine1.trim()
        ? raw.headlineLine1.trim()
        : DEFAULT_CAMPAIGN_CONFIG.headlineLine1,
    headlineLine2:
      typeof raw.headlineLine2 === 'string' && raw.headlineLine2.trim()
        ? raw.headlineLine2.trim()
        : DEFAULT_CAMPAIGN_CONFIG.headlineLine2,
    meta: typeof raw.meta === 'string' ? raw.meta.trim() : '',
    activeFrameUrl:
      typeof raw.activeFrameUrl === 'string' && raw.activeFrameUrl.trim()
        ? raw.activeFrameUrl.trim()
        : DEFAULT_CAMPAIGN_CONFIG.activeFrameUrl,
    slideUrls: (() => {
      if (!Array.isArray(raw.slideUrls) || raw.slideUrls.length === 0) {
        return DEFAULT_CAMPAIGN_CONFIG.slideUrls;
      }
      const filtered = raw.slideUrls.filter(
        (u): u is string =>
          typeof u === 'string' &&
          u.trim().length > 0 &&
          !u.startsWith('/src/assets/images/rally_')
      );
      return filtered.length > 0 ? filtered : DEFAULT_CAMPAIGN_CONFIG.slideUrls;
    })(),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : undefined,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

/**
 * Fetches the global supporter download count directly from Firestore (no localStorage).
 */
export async function fetchSupporterCount(): Promise<number> {
  clearLegacyStatsStorage();
  if (!isFirebaseConfigured || !db) {
    return 0;
  }

  const networkReady = await ensureFirestoreNetwork();
  if (!networkReady) {
    return 0;
  }

  const statsPath = 'stats/supporters_v2';
  try {
    const snap = await withTimeout(getDoc(doc(db, 'stats', 'supporters_v2')), FIRESTORE_TIMEOUT_MS);
    const raw = snap.exists() ? snap.data()?.count : 0;
    return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  } catch (error) {
    if (isQuotaError(error)) {
      await triggerQuotaCooldown();
      return 0;
    }
    try {
      handleFirestoreError(error, OperationType.GET, statsPath);
    } catch {
      return 0;
    }
  }
}

/**
 * Subscribes to real-time updates for the single global counter document (stats/supporters_v2)
 * using Firestore onSnapshot, automatically detaching while the tab is hidden to conserve free-tier reads.
 */
export function subscribeSupporterCount(
  onCount: (count: number) => void
): () => void {
  clearLegacyStatsStorage();

  if (!isFirebaseConfigured || !db) {
    return () => {};
  }

  const statsPath = 'stats/supporters_v2';
  const statsRef = doc(db, 'stats', 'supporters_v2');
  let unsubscribeSnapshot: (() => void) | null = null;

  const detach = () => {
    if (unsubscribeSnapshot) {
      unsubscribeSnapshot();
      unsubscribeSnapshot = null;
    }
  };

  const attach = async () => {
    if (unsubscribeSnapshot || !db || isQuotaCooldownActive()) return;
    const networkReady = await ensureFirestoreNetwork();
    if (!networkReady || unsubscribeSnapshot) return;

    unsubscribeSnapshot = onSnapshot(
      statsRef,
      (snapshot) => {
        const raw = snapshot.exists() ? snapshot.data()?.count : 0;
        const count =
          typeof raw === 'number' && Number.isFinite(raw)
            ? Math.max(0, Math.floor(raw))
            : 0;
        onCount(count);
      },
      (error) => {
        if (isQuotaError(error)) {
          void triggerQuotaCooldown();
          detach();
          return;
        }
        try {
          handleFirestoreError(error, OperationType.GET, statsPath);
        } catch {
          // Structured error logged in handleFirestoreError
        }
      }
    );
  };

  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    void attach();
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void attach();
    } else {
      detach();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    detach();
  };
}

/**
 * Atomically increments the global Firestore counter (stats/supporters_v2) by +1.
 * Uses Firestore FieldValue.increment(1) to prevent race conditions across concurrent downloads.
 */
export async function incrementSupporterCount(): Promise<number | null> {
  clearLegacyStatsStorage();

  if (!isFirebaseConfigured || !db) {
    console.warn('Firestore is not configured; global supporter counter cannot be incremented.');
    return null;
  }

  const networkReady = await ensureFirestoreNetwork();
  if (!networkReady) {
    return null;
  }

  const statsRef = doc(db, 'stats', 'supporters_v2');
  const statsPath = 'stats/supporters_v2';

  try {
    await withTimeout(
      updateDoc(statsRef, {
        count: increment(1),
        updatedAt: serverTimestamp(),
      }),
      FIRESTORE_TIMEOUT_MS
    );

    // Return latest server value when available; onSnapshot also pushes it to all clients
    try {
      const snap = await withTimeout(getDoc(statsRef), FIRESTORE_TIMEOUT_MS);
      if (snap.exists() && typeof snap.data()?.count === 'number') {
        return Math.max(0, Math.floor(snap.data().count));
      }
    } catch {
      // Rely on active onSnapshot listener
    }
    return null;
  } catch (error) {
    const code = (error as { code?: string } | null)?.code || '';
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();

    if (
      code === 'not-found' ||
      msg.includes('not-found') ||
      msg.includes('no document to update')
    ) {
      try {
        const nextCount = await withTimeout(
          runTransaction(db, async (tx) => {
            const snap = await tx.get(statsRef);
            if (!snap.exists()) {
              tx.set(statsRef, {
                count: 1,
                updatedAt: serverTimestamp(),
              });
              return 1;
            }
            const existingCount =
              typeof snap.data()?.count === 'number'
                ? Math.max(0, Math.floor(snap.data().count))
                : 0;
            tx.update(statsRef, {
              count: increment(1),
              updatedAt: serverTimestamp(),
            });
            return existingCount + 1;
          }),
          FIRESTORE_TIMEOUT_MS
        );
        return nextCount;
      } catch (createErr) {
        if (isQuotaError(createErr)) {
          await triggerQuotaCooldown();
          return null;
        }
        try {
          handleFirestoreError(createErr, OperationType.WRITE, statsPath);
        } catch {
          return null;
        }
      }
    }

    if (isQuotaError(error)) {
      await triggerQuotaCooldown();
      return null;
    }

    try {
      handleFirestoreError(error, OperationType.UPDATE, statsPath);
    } catch {
      return null;
    }
  }
}

export async function fetchCampaignConfig(options?: {
  forceRefresh?: boolean;
}): Promise<CampaignConfig> {
  const cached = readCachedConfig();
  if (!options?.forceRefresh && cached && Date.now() - cached.cachedAt < CONFIG_CACHE_TTL_MS) {
    return cached.config;
  }

  if (!isFirebaseConfigured || !db) {
    return cached?.config ?? DEFAULT_CAMPAIGN_CONFIG;
  }

  const networkReady = await ensureFirestoreNetwork();
  if (!networkReady) {
    return cached?.config ?? DEFAULT_CAMPAIGN_CONFIG;
  }

  const configPath = 'campaign_config/active';
  try {
    const snap = await withTimeout(
      getDoc(doc(db, 'campaign_config', 'active')),
      FIRESTORE_TIMEOUT_MS
    );
    const config = snap.exists()
      ? normalizeCampaignConfig(snap.data() as Partial<CampaignConfig>)
      : DEFAULT_CAMPAIGN_CONFIG;
    writeCachedConfig(config);
    return config;
  } catch (error) {
    if (isQuotaError(error)) {
      await triggerQuotaCooldown();
      return cached?.config ?? DEFAULT_CAMPAIGN_CONFIG;
    }
    if (cached) return cached.config;
    try {
      handleFirestoreError(error, OperationType.GET, configPath);
    } catch {
      return DEFAULT_CAMPAIGN_CONFIG;
    }
  }
}

export function subscribeCrossTabConfigSync(
  onConfig: (config: CampaignConfig) => void
): () => void {
  const ch = getChannel();
  const onMessage = (event: MessageEvent<SyncMessage>) => {
    const msg = event.data;
    if (msg?.type === 'CONFIG_UPDATED') {
      onConfig(msg.data.config);
    }
  };
  ch?.addEventListener('message', onMessage);

  const onStorage = (event: StorageEvent) => {
    if (event.key === CONFIG_CACHE_KEY && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue) as CachedConfig;
        if (parsed.config) onConfig(parsed.config);
      } catch {
        // Ignore
      }
    }
  };
  window.addEventListener('storage', onStorage);

  return () => {
    ch?.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
  };
}
