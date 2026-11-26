import { DomainError, ERROR_CODES } from "../../domain/errors.js";

export interface IMutationLock {
  acquire(lockKey: string, ttlMs?: number): Promise<boolean>;
  release(lockKey: string): Promise<void>;
  withLock<T>(lockKey: string, fn: () => Promise<T>, ttlMs?: number): Promise<T>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): unknown;
}

/**
 * Single-writer coordinator backed by Cloudflare Durable Objects.
 * Serializes mutations across globally distributed Worker isolates.
 */
export class DurableObjectMutationLock implements IMutationLock {
  private namespace: DurableObjectNamespaceLike;

  constructor(namespace: DurableObjectNamespaceLike) {
    this.namespace = namespace;
  }

  public async acquire(lockKey: string, ttlMs = 15000): Promise<boolean> {
    const id = this.namespace.idFromName(lockKey);
    const stub = this.namespace.get(id) as { acquire(clientId: string, ttlMs: number): Promise<boolean> };
    const clientId = crypto.randomUUID();
    return await stub.acquire(clientId, ttlMs);
  }

  public async release(lockKey: string): Promise<void> {
    const id = this.namespace.idFromName(lockKey);
    const stub = this.namespace.get(id) as { release(clientId: string): Promise<boolean> };
    await stub.release("release-any");
  }

  public async withLock<T>(lockKey: string, fn: () => Promise<T>, ttlMs = 15000): Promise<T> {
    const id = this.namespace.idFromName(lockKey);
    const stub = this.namespace.get(id) as {
      acquire(clientId: string, ttlMs: number): Promise<boolean>;
      release(clientId: string): Promise<boolean>;
    };
    const clientId = crypto.randomUUID();

    const maxRetries = 25;
    const retryDelay = 25;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const acquired = await stub.acquire(clientId, ttlMs);
      if (acquired) {
        try {
          return await fn();
        } finally {
          await stub.release(clientId);
        }
      }
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, retryDelay + Math.random() * 20));
      }
    }

    throw new DomainError(
      ERROR_CODES.LOCK_UNAVAILABLE,
      `Warehouse mutation lock for '${lockKey}' is currently held by another worker instance. Please retry.`,
      true
    );
  }
}

/**
 * In-memory single-writer mutex with automatic retry backoff.
 */
export class InMemoryMutationLock implements IMutationLock {
  private locks = new Map<string, { expiresAt: number; holderId: string }>();

  public async acquire(lockKey: string, ttlMs = 15000): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(lockKey);

    if (existing && existing.expiresAt > now) {
      return false;
    }

    this.locks.set(lockKey, {
      expiresAt: now + ttlMs,
      holderId: crypto.randomUUID(),
    });
    return true;
  }

  public async release(lockKey: string): Promise<void> {
    this.locks.delete(lockKey);
  }

  public async withLock<T>(lockKey: string, fn: () => Promise<T>, ttlMs = 15000): Promise<T> {
    const maxRetries = 25;
    const retryDelay = 25;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const acquired = await this.acquire(lockKey, ttlMs);
      if (acquired) {
        try {
          return await fn();
        } finally {
          await this.release(lockKey);
        }
      }
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, retryDelay + Math.random() * 20));
      }
    }

    throw new DomainError(
      ERROR_CODES.LOCK_UNAVAILABLE,
      `Warehouse mutation lock for '${lockKey}' is currently held by another operation. Please retry in a moment.`,
      true
    );
  }
}

/**
 * Factory function to instantiate the approved mutation coordinator.
 * Prefers Cloudflare Durable Objects when bound in Env; falls back to in-memory lock.
 */
export function createMutationLock(env?: { WAREHOUSE_MUTEX?: DurableObjectNamespaceLike }): IMutationLock {
  if (env?.WAREHOUSE_MUTEX) {
    return new DurableObjectMutationLock(env.WAREHOUSE_MUTEX);
  }
  return new InMemoryMutationLock();
}
