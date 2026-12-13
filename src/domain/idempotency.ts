export interface IdempotencyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface PendingEntry {
  fingerprintHash: string;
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

async function hashFingerprint(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (part) => part.toString(16).padStart(2, '0')).join('');
  }

  // Non-cryptographic fallback is used only when Web Crypto is unavailable.
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return `fallback-${(hash >>> 0).toString(16).padStart(8, '0')}`;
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
          typeof value.fingerprintHash === 'string' &&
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
 * Only a SHA-256 fingerprint is persisted; raw supplier/customer data and
 * request payloads are never written to localStorage.
 *
 * A different payload in the same scope is blocked until the previous operation
 * is confirmed, preventing a second mutation after an ambiguous network failure.
 */
export async function getPendingIdempotencyKey(
  scope: string,
  fingerprint: string,
  options: IdempotencyOptions = {},
): Promise<string> {
  if (!scope.trim() || !fingerprint) {
    throw new Error('Une portée et une empreinte sont requises pour l’idempotence.');
  }

  const fingerprintHash = await hashFingerprint(fingerprint);
  const key = storageKey(scope);
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const existing = readEntry(key, storage);

  if (existing) {
    if (existing.fingerprintHash !== fingerprintHash) {
      throw new Error(
        'Une opération précédente n’est pas encore confirmée. Réessayez exactement la même opération avant de modifier la demande.',
      );
    }
    return existing.key;
  }

  const createId = options.createId ?? (() => globalThis.crypto.randomUUID());
  const entry: PendingEntry = {
    fingerprintHash,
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
export async function completePendingIdempotencyKey(
  scope: string,
  fingerprint: string,
  options: Pick<IdempotencyOptions, 'storage'> = {},
): Promise<void> {
  const fingerprintHash = await hashFingerprint(fingerprint);
  const key = storageKey(scope);
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const existing = readEntry(key, storage);

  if (!existing || existing.fingerprintHash !== fingerprintHash) return;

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
export async function rejectPendingIdempotencyKey(
  scope: string,
  fingerprint: string,
  options: Pick<IdempotencyOptions, 'storage'> = {},
): Promise<void> {
  await completePendingIdempotencyKey(scope, fingerprint, options);
}
