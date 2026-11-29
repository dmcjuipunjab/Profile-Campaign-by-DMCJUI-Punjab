// Manually adjust this starting value anytime to update the displayed Supporter base count.
export const SUPPORTER_BASE_COUNT = 2385;

const LOCAL_INCREMENTS_KEY = `dmc_supporter_local_increments_${SUPPORTER_BASE_COUNT}`;
const BROADCAST_CHANNEL_NAME = 'dmc_supporter_sync';

function parseIncrements(raw: string | null): number {
  if (!raw) return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function readLocalIncrements(): number {
  if (typeof window === 'undefined') return 0;
  try {
    return parseIncrements(window.localStorage.getItem(LOCAL_INCREMENTS_KEY));
  } catch {
    return 0;
  }
}

export function readSupporterCount(): number {
  return SUPPORTER_BASE_COUNT + readLocalIncrements();
}

export function incrementSupporterCount(): number {
  const nextIncrements = readLocalIncrements() + 1;
  const nextCount = SUPPORTER_BASE_COUNT + nextIncrements;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCAL_INCREMENTS_KEY, String(nextIncrements));
    } catch {
      // Ignore storage restrictions
    }
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        channel.postMessage({ count: nextCount });
        channel.close();
      }
    } catch {
      // Ignore broadcast errors
    }
  }

  return nextCount;
}

export function subscribeSupporterCount(onChange: (count: number) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  let channel: BroadcastChannel | null = null;
  const onChannelMessage = (event: MessageEvent<{ count?: unknown }>) => {
    const val = event.data?.count;
    if (typeof val === 'number' && Number.isFinite(val)) {
      onChange(Math.max(SUPPORTER_BASE_COUNT, Math.floor(val)));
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

  const onStorage = (event: StorageEvent) => {
    if (event.key === LOCAL_INCREMENTS_KEY) {
      onChange(SUPPORTER_BASE_COUNT + parseIncrements(event.newValue));
    }
  };
  window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener('storage', onStorage);
    if (channel) {
      channel.removeEventListener('message', onChannelMessage);
      channel.close();
    }
  };
}
