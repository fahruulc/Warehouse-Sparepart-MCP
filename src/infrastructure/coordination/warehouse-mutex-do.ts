import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../config/env.js";

/**
 * Cloudflare Durable Object for coordinating single-writer mutations across Worker instances.
 * Guarantees serial execution of write operations to prevent Google Sheets race conditions.
 */
export class WarehouseMutexDO extends DurableObject<Env> {
  private isLocked = false;
  private currentHolderId: string | null = null;
  private lockExpiresAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  /**
   * Attempts to acquire the lock for a specific client with a failsafe TTL.
   */
  async acquire(clientId: string, ttlMs = 15000): Promise<boolean> {
    const now = Date.now();
    if (this.isLocked && this.lockExpiresAt > now) {
      if (this.currentHolderId === clientId) {
        this.lockExpiresAt = now + ttlMs;
        return true;
      }
      return false; // Resource is busy
    }

    this.isLocked = true;
    this.currentHolderId = clientId;
    this.lockExpiresAt = now + ttlMs;

    try {
      await this.ctx.storage.setAlarm(this.lockExpiresAt);
    } catch {
      // In-memory fallback if alarms are not supported in test environment
    }

    return true;
  }

  /**
   * Releases the lock if called by the holder or forced.
   */
  async release(clientId: string): Promise<boolean> {
    if (this.currentHolderId === clientId || clientId === "release-any" || !this.isLocked) {
      this.isLocked = false;
      this.currentHolderId = null;
      this.lockExpiresAt = 0;
      try {
        await this.ctx.storage.deleteAlarm();
      } catch {
        // Safe to ignore in test mock
      }
      return true;
    }
    return false;
  }

  /**
   * Durable Object Alarm handler - automatically clears expired lock if holder crashed.
   */
  async alarm(): Promise<void> {
    this.isLocked = false;
    this.currentHolderId = null;
    this.lockExpiresAt = 0;
  }

  /**
   * Current lock status for diagnostics and health inspection.
   */
  async getStatus(): Promise<{ isLocked: boolean; currentHolderId: string | null; remainingMs: number }> {
    const remainingMs = Math.max(0, this.lockExpiresAt - Date.now());
    return {
      isLocked: this.isLocked && remainingMs > 0,
      currentHolderId: this.isLocked && remainingMs > 0 ? this.currentHolderId : null,
      remainingMs: this.isLocked ? remainingMs : 0,
    };
  }
}
