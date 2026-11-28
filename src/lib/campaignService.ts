import {
  doc,
  getDoc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  db,
  ensureFirestoreNetwork,
  FIRESTORE_TIMEOUT_MS,
  handleFirestoreError,
  isFirebaseConfigured,
  isQuotaError,
  OperationType,
  triggerQuotaCooldown,
  withTimeout,
} from './firebase';
import {
  DEFAULT_CAMPAIGN_CONFIG,
  type CampaignConfig,
} from '../types/campaign';

const STATS_CACHE_KEY = 'dmc_stats_supporters_v2_cache';
const CONFIG_CACHE_KEY = 'dmc_campaign_config_active_cache_v2';
const LEGACY_CONFIG_CACHE_KEY = 'dmc_campaign_config_active_cache';
const BROADCAST_CHANNEL_NAME = 'dmc_jui_punjab_sync';

export const STATS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const CONFIG_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface CachedStats {
  count: number;
  cachedAt: number;
}

interface CachedConfig {
  config: CampaignConfig;
  cachedAt: number;
}

type SyncMessage =
  | { type: 'STATS_UPDATED'; data: CachedStats }
  | { type: 'CONFIG_UPDATED'; data: CachedConfig };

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

export function readCachedStats(): CachedStats | null {
  try {
    const raw = localStorage.getItem(STATS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedStats;
    if (typeof parsed.count !== 'number' || typeof parsed.cachedAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedStats(count: number): CachedStats {
  const entry: CachedStats = {
    count: Math.max(0, Math.floor(count)),
    cachedAt: Date.now(),
  };
  try {
    localStorage.setItem(STATS_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage failures
  }
  broadcast({ type: 'STATS_UPDATED', data: entry });
  return entry;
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

export async function fetchSupporterCount(options?: {
  forceRefresh?: boolean;
}): Promise<number> {
  const cached = readCachedStats();
  if (!options?.forceRefresh && cached && Date.now() - cached.cachedAt < STATS_CACHE_TTL_MS) {
    return cached.count;
  }

  if (!isFirebaseConfigured || !db) {
    return cached?.count ?? 0;
  }

  const networkReady = await ensureFirestoreNetwork();
  if (!networkReady) {
    return cached?.count ?? 0;
  }

  const statsPath = 'stats/supporters_v2';
  try {
    const snap = await withTimeout(getDoc(doc(db, 'stats', 'supporters_v2')), FIRESTORE_TIMEOUT_MS);
    const count = snap.exists() && typeof snap.data()?.count === 'number' ? snap.data().count : 0;
    writeCachedStats(count);
    return count;
  } catch (error) {
    if (isQuotaError(error)) {
      await triggerQuotaCooldown();
      return cached?.count ?? 0;
    }
    if (cached) return cached.count;
    try {
      handleFirestoreError(error, OperationType.GET, statsPath);
    } catch {
      return 0;
    }
  }
}

export async function incrementSupporterCount(): Promise<number> {
  const cached = readCachedStats();
  const optimistic = (cached?.count ?? 0) + 1;
  writeCachedStats(optimistic);

  if (!isFirebaseConfigured || !db) {
    return optimistic;
  }

  const networkReady = await ensureFirestoreNetwork();
  if (!networkReady) {
    return optimistic;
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

    // Fetch updated exact count once on download so badge matches server baseline
    try {
      const snap = await withTimeout(getDoc(statsRef), FIRESTORE_TIMEOUT_MS);
      if (snap.exists() && typeof snap.data()?.count === 'number') {
        const serverCount = snap.data().count;
        writeCachedStats(serverCount);
        return serverCount;
      }
    } catch {
      // Keep optimistic count
    }
    return optimistic;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (msg.includes('not-found') || msg.includes('no document to update')) {
      try {
        await withTimeout(
          setDoc(statsRef, {
            count: 1,
            updatedAt: serverTimestamp(),
          }),
          FIRESTORE_TIMEOUT_MS
        );
        writeCachedStats(1);
        return 1;
      } catch (createErr) {
        if (isQuotaError(createErr)) {
          await triggerQuotaCooldown();
        } else {
          console.warn('Supporter stats bootstrap failed:', createErr);
        }
        return optimistic;
      }
    }
    if (isQuotaError(error)) {
      await triggerQuotaCooldown();
      return optimistic;
    }
    try {
      handleFirestoreError(error, OperationType.UPDATE, statsPath);
    } catch {
      return optimistic;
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

export function subscribeCrossTabSync(handlers: {
  onStats?: (count: number) => void;
  onConfig?: (config: CampaignConfig) => void;
}): () => void {
  const ch = getChannel();
  const onMessage = (event: MessageEvent<SyncMessage>) => {
    const msg = event.data;
    if (!msg) return;
    if (msg.type === 'STATS_UPDATED' && handlers.onStats) {
      handlers.onStats(msg.data.count);
    } else if (msg.type === 'CONFIG_UPDATED' && handlers.onConfig) {
      handlers.onConfig(msg.data.config);
    }
  };
  ch?.addEventListener('message', onMessage);

  const onStorage = (event: StorageEvent) => {
    if (event.key === STATS_CACHE_KEY && event.newValue && handlers.onStats) {
      try {
        const parsed = JSON.parse(event.newValue) as CachedStats;
        if (typeof parsed.count === 'number') handlers.onStats(parsed.count);
      } catch {
        // Ignore
      }
    } else if (event.key === CONFIG_CACHE_KEY && event.newValue && handlers.onConfig) {
      try {
        const parsed = JSON.parse(event.newValue) as CachedConfig;
        if (parsed.config) handlers.onConfig(parsed.config);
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

export function subscribeVisibilityStatsPolling(
  onUpdate: (count: number) => void
): () => void {
  let lastCheckedAt = 0;

  const maybePoll = async () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastCheckedAt < STATS_CACHE_TTL_MS) return;
    const cached = readCachedStats();
    if (cached && now - cached.cachedAt < STATS_CACHE_TTL_MS) {
      lastCheckedAt = cached.cachedAt;
      return;
    }
    lastCheckedAt = now;
    const count = await fetchSupporterCount();
    onUpdate(count);
  };

  const intervalId = window.setInterval(() => {
    void maybePoll();
  }, STATS_CACHE_TTL_MS);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void maybePoll();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    window.clearInterval(intervalId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
