export const INITIAL_SUPPORTER_COUNT = 1275;

const CACHE_KEY = 'dmc_supporter_count_cache_v2';
const BROADCAST_CHANNEL_NAME = 'dmc_supporter_sync';
const POLL_INTERVAL_MS = 15_000;
const MIN_REFRESH_GAP_MS = 4_000;
const REQUEST_TIMEOUT_MS = 8_000;

interface CounterResponse {
  count?: unknown;
  error?: unknown;
}

function normalizeCount(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(INITIAL_SUPPORTER_COUNT, Math.floor(raw));
}

export function readCachedSupporterCount(): number {
  if (typeof window === 'undefined') return INITIAL_SUPPORTER_COUNT;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return INITIAL_SUPPORTER_COUNT;
    const normalized = normalizeCount(Number(raw));
    return normalized ?? INITIAL_SUPPORTER_COUNT;
  } catch {
    return INITIAL_SUPPORTER_COUNT;
  }
}

function writeCachedSupporterCount(count: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHE_KEY, String(count));
  } catch {
    // Ignore storage restrictions
  }
}

function broadcastCount(count: number): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.postMessage({ count });
    channel.close();
  } catch {
    // Ignore broadcast failures
  }
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; data: CounterResponse | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.headers || {}),
      },
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return { ok: false, status: response.status, data: null };
    }
    const data = (await response.json()) as CounterResponse;
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchSupporterCount(): Promise<number | null> {
  try {
    const { ok, data } = await fetchJsonWithTimeout('/api/supporter', { method: 'GET' });
    if (!ok || !data) return null;
    const count = normalizeCount(data.count);
    if (count === null) return null;
    writeCachedSupporterCount(count);
    return count;
  } catch {
    return null;
  }
}

export async function incrementSupporterCount(): Promise<number> {
  const { ok, data } = await fetchJsonWithTimeout('/api/supporter', { method: 'POST' });
  if (!ok || !data) {
    const msg =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : 'Supporter counter endpoint unavailable.';
    throw new Error(msg);
  }

  const count = normalizeCount(data.count);
  if (count === null) {
    throw new Error('Invalid supporter counter response.');
  }

  writeCachedSupporterCount(count);
  broadcastCount(count);
  return count;
}

export function subscribeSupporterCount(onChange: (count: number) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  let disposed = false;
  let lastFetchAt = 0;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let channel: BroadcastChannel | null = null;

  const refresh = async (force = false) => {
    if (disposed) return;
    if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    const now = Date.now();
    if (!force && now - lastFetchAt < MIN_REFRESH_GAP_MS) {
      return;
    }
    lastFetchAt = now;
    const liveCount = await fetchSupporterCount();
    if (!disposed && liveCount !== null) {
      onChange(liveCount);
    }
  };

  void refresh(true);

  pollTimer = setInterval(() => {
    void refresh(false);
  }, POLL_INTERVAL_MS);

  const onVisibilityOrFocus = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void refresh(false);
    }
  };

  window.addEventListener('focus', onVisibilityOrFocus);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
  }

  const onChannelMessage = (event: MessageEvent<{ count?: unknown }>) => {
    const count = normalizeCount(event.data?.count);
    if (!disposed && count !== null) {
      writeCachedSupporterCount(count);
      onChange(count);
    }
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.addEventListener('message', onChannelMessage);
    }
  } catch {
    channel = null;
  }

  return () => {
    disposed = true;
    if (pollTimer !== null) clearInterval(pollTimer);
    window.removeEventListener('focus', onVisibilityOrFocus);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (channel) {
      channel.removeEventListener('message', onChannelMessage);
      channel.close();
    }
  };
}
