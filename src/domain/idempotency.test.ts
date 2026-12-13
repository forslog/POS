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

test('reuses the same key across retries and reconstructed app state', async () => {
  const storage = new MemoryStorage();
  const first = await getPendingIdempotencyKey('receipt:org:po', '{"qty":2}', {
    storage,
    createId: () => 'request-1',
    now: () => 100,
  });
  const retry = await getPendingIdempotencyKey('receipt:org:po', '{"qty":2}', {
    storage,
    createId: () => 'request-2',
    now: () => 200,
  });

  assert.equal(retry, first);
  assert.equal(first, 'receipt:org:po:request-1');
  const persisted = storage.getItem('pos:pending-idempotency:v1:receipt:org:po');
  assert.ok(persisted);
  const storedEntry = JSON.parse(persisted);
  assert.match(storedEntry.fingerprintHash, /^[a-f0-9]{64}$/);
  assert.equal(persisted.includes('{"qty":2}'), false);
});

test('blocks a different payload while the previous operation is unresolved', async () => {
  const storage = new MemoryStorage();
  await getPendingIdempotencyKey('purchase-order:org:store', '{"qty":2}', {
    storage,
    createId: () => 'request-1',
  });

  await assert.rejects(
    () => getPendingIdempotencyKey('purchase-order:org:store', '{"qty":3}', {
      storage,
      createId: () => 'request-2',
    }),
    /opération précédente n’est pas encore confirmée/,
  );
});

test('allows a new operation after successful completion', async () => {
  const storage = new MemoryStorage();
  const first = await getPendingIdempotencyKey('supplier:org', '{"name":"A"}', {
    storage,
    createId: () => 'request-1',
  });
  await completePendingIdempotencyKey('supplier:org', '{"name":"A"}', { storage });
  const second = await getPendingIdempotencyKey('supplier:org', '{"name":"B"}', {
    storage,
    createId: () => 'request-2',
  });

  assert.notEqual(second, first);
  assert.equal(second, 'supplier:org:request-2');
});

test('isolates different operation scopes', async () => {
  const storage = new MemoryStorage();
  const first = await getPendingIdempotencyKey('receipt:org:po-1', '{"qty":1}', {
    storage,
    createId: () => 'request-1',
  });
  const second = await getPendingIdempotencyKey('receipt:org:po-2', '{"qty":1}', {
    storage,
    createId: () => 'request-2',
  });

  assert.notEqual(second, first);
});
