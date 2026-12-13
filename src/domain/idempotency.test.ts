import test from 'node:test';
import assert from 'node:assert/strict';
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


test('reuses the same key across retries and reconstructed app state', () => {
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

    assert.equal(retry, first);
    assert.equal(first, 'receipt:org:po:request-1');
  });

test('blocks a different payload while the previous operation is unresolved', () => {
    const storage = new MemoryStorage();
    getPendingIdempotencyKey('purchase-order:org:store', '{"qty":2}', {
      storage,
      createId: () => 'request-1',
    });

    assert.throws(
      () => getPendingIdempotencyKey('purchase-order:org:store', '{"qty":3}', {
        storage,
        createId: () => 'request-2',
      }),
      /opération précédente n’est pas encore confirmée/,
    );
  });

test('allows a new operation after successful completion', () => {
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

    assert.notEqual(second, first);
    assert.equal(second, 'supplier:org:request-2');
  });

test('isolates different operation scopes', () => {
    const storage = new MemoryStorage();
    const first = getPendingIdempotencyKey('receipt:org:po-1', '{"qty":1}', {
      storage,
      createId: () => 'request-1',
    });
    const second = getPendingIdempotencyKey('receipt:org:po-2', '{"qty":1}', {
      storage,
      createId: () => 'request-2',
    });

    assert.notEqual(second, first);
  });
