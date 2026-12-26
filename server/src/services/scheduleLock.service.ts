import { randomUUID } from 'node:crypto';
import { ScheduleLock } from '../models/ScheduleLock.model.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

/** How long one holder may keep a doctor/day guard before its lease expires. */
export const SCHEDULE_LOCK_LEASE_MS = 15_000;
/** How long a request waits for a busy guard before it gives up with 409. */
export const SCHEDULE_LOCK_WAIT_MS = 4_000;
const RETRY_MIN_MS = 15;
const RETRY_JITTER_MS = 30;

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Deterministic guard key for one doctor and one UTC calendar day. */
export function scheduleLockKey(doctorId: string, utcDate: string): string {
  return `doctor:${doctorId}:${utcDate}`;
}

/**
 * Run `task` while holding the database guard for one doctor/day.
 *
 * The guard document is claimed with one atomic `findOneAndUpdate` that only
 * matches when the document is absent, unlocked, or its lease has expired.
 * The deterministic `_id` makes a concurrent insert fail with a duplicate-key
 * error, which simply retries. This works on a standalone MongoDB server and
 * across several application instances.
 *
 * The task must not rely on the guard for rollback. It must leave the data in
 * a valid state if it throws (see booking.service.ts).
 */
export async function withScheduleLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const owner = randomUUID();
  const deadline = Date.now() + SCHEDULE_LOCK_WAIT_MS;
  let acquired = false;

  while (!acquired) {
    const now = new Date();
    try {
      const doc = await ScheduleLock.findOneAndUpdate(
        {
          _id: key,
          $or: [{ owner: null }, { expiresAt: { $lte: now } }],
        },
        {
          $set: { owner, expiresAt: new Date(now.getTime() + SCHEDULE_LOCK_LEASE_MS) },
        },
        { upsert: true, returnDocument: 'after', lean: true },
      );
      acquired = Boolean(doc && doc.owner === owner);
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    if (acquired) break;
    if (Date.now() >= deadline) {
      throw ApiError.conflict('This slot is being reserved by another request. Please try again.');
    }
    await sleep(RETRY_MIN_MS + Math.floor(Math.random() * RETRY_JITTER_MS));
  }

  try {
    return await task();
  } finally {
    try {
      await ScheduleLock.updateOne(
        { _id: key, owner },
        { $set: { owner: null, expiresAt: new Date(0) } },
      );
    } catch (error) {
      // The lease recovers the guard even if this release fails.
      logger.error('Failed to release schedule guard', error);
    }
  }
}
