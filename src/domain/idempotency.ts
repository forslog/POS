export interface IdempotencyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface PendingEntry {
  fingerprint: string;
  key: string;
  createdAt: number;
}

interface IdempotencyOptions {
  storage?: IdempotencyStorage | null;
  createId?: () => string;
  now?: () => number;
}

const memoryEntries = new Map<string, PendingEntry>();

function browserStorage(): IdempotencyStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function storageKey(scope: string): string {
  return `pos:pending-idempotency:v1:${scope}`;
}

function readEntry(
  key: string,
  storage: IdempotencyStorage | null,
): PendingEntry | undefined {
  if (storage) {
    try {
      const raw = storage.getItem(key);
      if (raw) {
        const value = JSON.parse(raw) as Partial<PendingEntry>;
        if (
          typeof value.fingerprint === 'string' &&
          typeof value.key === 'string' &&
          typeof value.createdAt === 'number'
        ) {
          return value as PendingEntry;
        }
        storage.removeItem(key);
      }
    } catch {
      // Fall through to the in-memory entry when browser storage is unavailable.
    }
  }
  return memoryEntries.get(key);
}

/**
 * Returns the same key for an unresolved operation across retries and reloads.
 * A different payload in the same scope is blocked until the previous operation
 * is confirmed or explicitly completed, preventing a second mutation after an
 * ambiguous network failure.
 */
export function getPendingIdempotencyKey(
  scope: string,
  fingerprint: string,
  options: IdempotencyOptions = {},
): string {
  if (!scope.trim() || !fingerprint) {
    throw new Error('Une portée et une empreinte sont requises pour l’idempotence.');
  }

  const key = storageKey(scope);
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const existing = readEntry(key, storage);

  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      throw new Error(
        'Une opération précédente n’est pas encore confirmée. Réessayez exactement la même opération avant de modifier la demande.',
      );
    }
    return existing.key;
  }

  const createId = options.createId ?? (() => crypto.randomUUID());
  const entry: PendingEntry = {
    fingerprint,
    key: `${scope}:${createId()}`,
    createdAt: (options.now ?? Date.now)(),
  };

  memoryEntries.set(key, entry);
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(entry));
    } catch {
      // The in-memory fallback still protects retries during this app session.
    }
  }
  return entry.key;
}

/** Clears an operation only after its server mutation and required refresh succeed. */
export function completePendingIdempotencyKey(
  scope: string,
  fingerprint: string,
  options: Pick<IdempotencyOptions, 'storage'> = {},
): void {
  const key = storageKey(scope);
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const existing = readEntry(key, storage);

  if (!existing || existing.fingerprint !== fingerprint) return;

  memoryEntries.delete(key);
  if (storage) {
    try {
      storage.removeItem(key);
    } catch {
      // The in-memory entry is already cleared.
    }
  }
}

/** Clears a key after a definitive server rejection (SQLSTATE/PostgREST response). */
export function rejectPendingIdempotencyKey(
  scope: string,
  fingerprint: string,
  options: Pick<IdempotencyOptions, 'storage'> = {},
): void {
  completePendingIdempotencyKey(scope, fingerprint, options);
}
