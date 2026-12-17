import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CACHE_PREFIX,
  fetchWithSwr,
  invalidateAllStorefrontCache,
  invalidateCacheKey,
  MAX_CACHE_ENTRIES,
  readCachedEntry,
  resetMemoryCacheForTests,
  writeCachedEntry,
  type CacheStorageLike,
} from './storefrontCache';

class MemoryStorage implements CacheStorageLike {
  private map = new Map<string, string>();
  public quotaLimit: number | null = null;

  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.quotaLimit !== null && !this.map.has(key) && this.map.size >= this.quotaLimit) {
      throw new Error('QuotaExceededError');
    }
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test('readCachedEntry returns fresh, stale, and expired according to TTL', () => {
  resetMemoryCacheForTests();
  const storage = new MemoryStorage();
  let clock = 1_000_000;
  const now = () => clock;

  writeCachedEntry('shop:demo', { count: 4 }, { namespace: 'test', now, storage });

  const fresh = readCachedEntry<{ count: number }>('shop:demo', {
    namespace: 'test',
    now,
    storage,
    freshTtlMs: 60_000,
    maxStaleMs: 300_000,
  });
  assert.equal(fresh.status, 'fresh');
  assert.deepEqual(fresh.data, { count: 4 });

  clock += 90_000;
  const stale = readCachedEntry<{ count: number }>('shop:demo', {
    namespace: 'test',
    now,
    storage,
    freshTtlMs: 60_000,
    maxStaleMs: 300_000,
  });
  assert.equal(stale.status, 'stale');
  assert.deepEqual(stale.data, { count: 4 });

  clock += 400_000;
  const expired = readCachedEntry<{ count: number }>('shop:demo', {
    namespace: 'test',
    now,
    storage,
    freshTtlMs: 60_000,
    maxStaleMs: 300_000,
  });
  assert.equal(expired.status, 'expired');
  assert.equal(expired.data, null);
});

test('fetchWithSwr returns stale immediately and refreshes in background, deduplicating concurrent fetches', async () => {
  resetMemoryCacheForTests();
  const storage = new MemoryStorage();
  let clock = 10_000;
  const now = () => clock;

  writeCachedEntry('directory', ['old'], { namespace: 'test', now, storage });
  clock += 120_000; // Beyond freshTtlMs (60s), inside maxStaleMs

  let fetchCalls = 0;
  let updatedData: string[] | null = null;
  const fetcher = async () => {
    fetchCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return ['fresh'];
  };

  const first = await fetchWithSwr(
    'directory',
    fetcher,
    {
      onFresh: (data) => {
        updatedData = data;
      },
    },
    { namespace: 'test', now, storage, freshTtlMs: 60_000, maxStaleMs: 300_000 },
  );
  assert.deepEqual(first, ['old']);

  // Second concurrent call shares in-flight promise
  const second = await fetchWithSwr(
    'directory',
    fetcher,
    undefined,
    { namespace: 'test', now, storage, freshTtlMs: 60_000, maxStaleMs: 300_000 },
  );
  assert.deepEqual(second, ['old']);

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(fetchCalls, 1);
  assert.deepEqual(updatedData, ['fresh']);

  const afterRevalidate = readCachedEntry<string[]>('directory', { namespace: 'test', now, storage });
  assert.equal(afterRevalidate.status, 'fresh');
  assert.deepEqual(afterRevalidate.data, ['fresh']);
});

test('corrupted cache JSON and quota exceeded errors are recovered safely', () => {
  resetMemoryCacheForTests();
  const storage = new MemoryStorage();
  storage.setItem(`${CACHE_PREFIX}test:bad`, '{not-valid-json');

  const res = readCachedEntry('bad', { namespace: 'test', storage });
  assert.equal(res.status, 'miss');
  assert.equal(storage.getItem(`${CACHE_PREFIX}test:bad`), null);

  let clock = 1_000;
  storage.quotaLimit = 6;
  for (let i = 0; i < 10; i += 1) {
    clock += 100;
    writeCachedEntry(`k${i}`, { i }, { namespace: 'test', now: () => clock, storage });
  }
  assert.ok(storage.length <= 6);
  const newest = readCachedEntry<{ i: number }>('k9', { namespace: 'test', now: () => clock, storage });
  assert.deepEqual(newest.data, { i: 9 });
});

test('LRU caps max entries and invalidation clears targeted or all entries', () => {
  resetMemoryCacheForTests();
  const storage = new MemoryStorage();
  let clock = 1_000;
  for (let i = 0; i < MAX_CACHE_ENTRIES + 5; i += 1) {
    clock += 10;
    writeCachedEntry(`s${i}`, i, { namespace: 'test', now: () => clock, storage });
  }
  assert.ok(storage.length <= MAX_CACHE_ENTRIES);

  invalidateCacheKey('s29', { namespace: 'test', storage });
  assert.equal(readCachedEntry('s29', { namespace: 'test', now: () => clock, storage }).status, 'miss');

  invalidateAllStorefrontCache({ storage });
  assert.equal(storage.length, 0);
});
