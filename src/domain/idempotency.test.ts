import { describe, expect, it } from 'vitest';
import {
  completePendingIdempotencyKey,
  getPendingIdempotencyKey,
} from './idempotency';

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('pending mutation idempotency', () => {
  it('reuses the same key across retries and reconstructed app state', () => {
    const storage = new MemoryStorage();
    const first = getPendingIdempotencyKey('receipt:org:po', '{"qty":2}', {
      storage,
      createId: () => 'request-1',
      now: () => 100,
    });
    const retry = getPendingIdempotencyKey('receipt:org:po', '{"qty":2}', {
      storage,
      createId: () => 'request-2',
      now: () => 200,
    });

    expect(retry).toBe(first);
    expect(first).toBe('receipt:org:po:request-1');
  });

  it('blocks a different payload while the previous operation is unresolved', () => {
    const storage = new MemoryStorage();
    getPendingIdempotencyKey('purchase-order:org:store', '{"qty":2}', {
      storage,
      createId: () => 'request-1',
    });

    expect(() =>
      getPendingIdempotencyKey('purchase-order:org:store', '{"qty":3}', {
        storage,
        createId: () => 'request-2',
      }),
    ).toThrow(/opération précédente n’est pas encore confirmée/);
  });

  it('allows a new operation after successful completion', () => {
    const storage = new MemoryStorage();
    const first = getPendingIdempotencyKey('supplier:org', '{"name":"A"}', {
      storage,
      createId: () => 'request-1',
    });
    completePendingIdempotencyKey('supplier:org', '{"name":"A"}', { storage });
    const second = getPendingIdempotencyKey('supplier:org', '{"name":"B"}', {
      storage,
      createId: () => 'request-2',
    });

    expect(second).not.toBe(first);
    expect(second).toBe('supplier:org:request-2');
  });

  it('isolates different operation scopes', () => {
    const storage = new MemoryStorage();
    const first = getPendingIdempotencyKey('receipt:org:po-1', '{"qty":1}', {
      storage,
      createId: () => 'request-1',
    });
    const second = getPendingIdempotencyKey('receipt:org:po-2', '{"qty":1}', {
      storage,
      createId: () => 'request-2',
    });

    expect(second).not.toBe(first);
  });
});
