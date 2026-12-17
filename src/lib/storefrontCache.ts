export interface CacheStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export interface CacheEnvelope<T> {
  version: 2;
  savedAt: number;
  lastAccessedAt: number;
  data: T;
}

export interface CacheReadResult<T> {
  status: 'miss' | 'fresh' | 'stale' | 'expired';
  data: T | null;
  ageMs: number | null;
}

export interface SwrOptions {
  freshTtlMs?: number;
  maxStaleMs?: number;
  namespace?: string;
  now?: () => number;
  storage?: CacheStorageLike | null;
  forceRefresh?: boolean;
}

export const CACHE_PREFIX = 'pos.storefront-cache.v2:';
export const DEFAULT_FRESH_TTL_MS = 60_000; // 1 minute fresh window
export const DEFAULT_MAX_STALE_MS = 24 * 60 * 60 * 1000; // 24 hours stale-while-revalidate / offline fallback
export const MAX_CACHE_ENTRIES = 25;

const memoryCache = new Map<string, CacheEnvelope<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();
const warmedImageUrls = new Set<string>();

function getDefaultStorage(): CacheStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getActiveCacheNamespace(): string {
  if (typeof window === 'undefined') return 'default';
  try {
    const runtimeRaw = window.localStorage.getItem('pos.supabase.connection.v1');
    if (runtimeRaw) {
      const parsed = JSON.parse(runtimeRaw) as { url?: unknown };
      if (typeof parsed.url === 'string' && parsed.url) {
        return new URL(parsed.url).hostname;
      }
    }
  } catch {
    // Fallback to build env
  }
  const envUrl = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_SUPABASE_URL;
  if (envUrl) {
    try {
      return new URL(envUrl).hostname;
    } catch {
      // Fallback
    }
  }
  return 'default';
}

function buildStorageKey(cacheKey: string, namespace?: string): string {
  const ns = (namespace || getActiveCacheNamespace()).replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${CACHE_PREFIX}${ns}:${cacheKey}`;
}

function isEnvelope(value: unknown): value is CacheEnvelope<unknown> {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CacheEnvelope<unknown>>;
  return (
    candidate.version === 2 &&
    typeof candidate.savedAt === 'number' &&
    Number.isFinite(candidate.savedAt) &&
    'data' in candidate
  );
}

function listCacheKeys(storage: CacheStorageLike): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i);
    if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
  }
  return keys;
}

function evictOldestEntries(storage: CacheStorageLike, targetCount: number) {
  const entries: Array<{ key: string; accessed: number }> = [];
  for (const key of listCacheKeys(storage)) {
    try {
      const raw = storage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      const accessed = isEnvelope(parsed)
        ? parsed.lastAccessedAt || parsed.savedAt
        : 0;
      entries.push({ key, accessed });
    } catch {
      entries.push({ key, accessed: 0 });
    }
  }
  entries.sort((a, b) => a.accessed - b.accessed);
  const toRemove = Math.max(0, entries.length - targetCount);
  for (let i = 0; i < toRemove; i += 1) {
    storage.removeItem(entries[i].key);
    memoryCache.delete(entries[i].key);
  }
}

export function readCachedEntry<T>(cacheKey: string, options: SwrOptions = {}): CacheReadResult<T> {
  const now = (options.now ?? Date.now)();
  const freshTtlMs = options.freshTtlMs ?? DEFAULT_FRESH_TTL_MS;
  const maxStaleMs = options.maxStaleMs ?? DEFAULT_MAX_STALE_MS;
  const fullKey = buildStorageKey(cacheKey, options.namespace);
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;

  let envelope = memoryCache.get(fullKey);
  if (!envelope && storage) {
    try {
      const raw = storage.getItem(fullKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (isEnvelope(parsed)) {
          envelope = parsed;
          memoryCache.set(fullKey, envelope);
        } else {
          storage.removeItem(fullKey);
        }
      }
    } catch {
      try {
        storage.removeItem(fullKey);
      } catch {
        // Ignore storage error
      }
    }
  }

  if (!envelope) {
    return { status: 'miss', data: null, ageMs: null };
  }

  const ageMs = Math.max(0, now - envelope.savedAt);
  if (ageMs > maxStaleMs) {
    memoryCache.delete(fullKey);
    try {
      storage?.removeItem(fullKey);
    } catch {
      // Ignore storage error
    }
    return { status: 'expired', data: null, ageMs };
  }

  envelope.lastAccessedAt = now;
  const status = ageMs <= freshTtlMs ? 'fresh' : 'stale';
  return {
    status,
    data: envelope.data as T,
    ageMs,
  };
}

export function writeCachedEntry<T>(cacheKey: string, data: T, options: SwrOptions = {}): void {
  const now = (options.now ?? Date.now)();
  const fullKey = buildStorageKey(cacheKey, options.namespace);
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  const envelope: CacheEnvelope<T> = {
    version: 2,
    savedAt: now,
    lastAccessedAt: now,
    data,
  };

  memoryCache.set(fullKey, envelope);
  if (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }

  if (!storage) return;
  const serialized = JSON.stringify(envelope);
  try {
    evictOldestEntries(storage, MAX_CACHE_ENTRIES - 1);
    storage.setItem(fullKey, serialized);
  } catch {
    // Handle QuotaExceededError cleanly by dropping half of old storefront cache entries
    try {
      const currentKeys = listCacheKeys(storage);
      evictOldestEntries(storage, Math.floor(currentKeys.length / 2));
      storage.setItem(fullKey, serialized);
    } catch {
      // Cache persistence is strictly best-effort; never fail network flows
    }
  }
}

export function invalidateCacheKey(cacheKey: string, options: Pick<SwrOptions, 'namespace' | 'storage'> = {}): void {
  const fullKey = buildStorageKey(cacheKey, options.namespace);
  memoryCache.delete(fullKey);
  inflightRequests.delete(fullKey);
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  if (!storage) return;
  try {
    storage.removeItem(fullKey);
  } catch {
    // Ignore
  }
}

export function invalidateAllStorefrontCache(options: Pick<SwrOptions, 'storage'> = {}): void {
  memoryCache.clear();
  inflightRequests.clear();
  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  if (!storage) return;
  try {
    for (const key of listCacheKeys(storage)) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore
  }
}

export async function fetchWithSwr<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  callbacks?: {
    onCached?: (data: T, freshness: 'fresh' | 'stale') => void;
    onFresh?: (data: T) => void;
    onBackgroundError?: (error: unknown) => void;
  },
  options: SwrOptions = {},
): Promise<T> {
  const fullKey = buildStorageKey(cacheKey, options.namespace);
  const cached = options.forceRefresh ? { status: 'miss' as const, data: null, ageMs: null } : readCachedEntry<T>(cacheKey, options);

  if (cached.status === 'fresh' && cached.data !== null) {
    callbacks?.onCached?.(cached.data, 'fresh');
    return cached.data;
  }

  if (cached.status === 'stale' && cached.data !== null) {
    callbacks?.onCached?.(cached.data, 'stale');
  }

  let pending = inflightRequests.get(fullKey) as Promise<T> | undefined;
  if (!pending) {
    pending = fetcher()
      .then((freshData) => {
        writeCachedEntry(cacheKey, freshData, options);
        return freshData;
      })
      .finally(() => {
        inflightRequests.delete(fullKey);
      });
    inflightRequests.set(fullKey, pending);
  }

  if (cached.status === 'stale' && cached.data !== null) {
    // Serve stale immediately while revalidating asynchronously in the background
    void pending
      .then((freshData) => {
        callbacks?.onFresh?.(freshData);
      })
      .catch((cause) => {
        callbacks?.onBackgroundError?.(cause);
      });
    return cached.data;
  }

  const freshData = await pending;
  callbacks?.onFresh?.(freshData);
  return freshData;
}

export function shouldPrefetchOnNetwork(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return false;
  return true;
}

export function prefetchImageAsset(url: string | undefined | null): void {
  if (typeof window === 'undefined' || !url || !/^https:\/\//i.test(url)) return;
  if (!shouldPrefetchOnNetwork() || warmedImageUrls.has(url)) return;
  if (warmedImageUrls.size > 60) warmedImageUrls.clear();
  warmedImageUrls.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
}

export function resetMemoryCacheForTests(): void {
  memoryCache.clear();
  inflightRequests.clear();
  warmedImageUrls.clear();
}
