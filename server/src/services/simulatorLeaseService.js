import os from 'node:os';
import crypto from 'node:crypto';
import { SimulatorLease } from '../models/SimulatorLease.js';

// A lease is a time-limited lock that decides which process may commit
// deliveries for a match. Every time comparison uses MongoDB's clock ($$NOW),
// so clock differences between servers do not matter. Update pipelines are
// sent through the native collection because they use $$NOW.

export const LEASE_DURATION_MS = 15000;
const DUPLICATE_KEY = 11000;

export class LeaseLostError extends Error {
  constructor(publicId) {
    super(`Simulator lease for match "${publicId}" is no longer held by this process`);
    this.name = 'LeaseLostError';
  }
}

export function createOwnerId() {
  return `${os.hostname()}:${process.pid}:${crypto.randomBytes(4).toString('hex')}`;
}

// Takes the lease if it is free or expired, with a token one higher than any
// before it. Returns the fence { ownerId, token, durationMs }, or null when
// another process holds a valid lease.
//
// One atomic update on one document. MongoDB does not allow $expr in an
// upsert's filter, so the "is it free?" check is done inside the pipeline: a
// valid lease is written back unchanged, and a free one gets the new owner.
export async function acquireLease(publicId, ownerId, durationMs = LEASE_DURATION_MS) {
  const isFree = { $lte: [{ $ifNull: ['$expiresAt', new Date(0)] }, '$$NOW'] };
  try {
    const lease = await SimulatorLease.collection.findOneAndUpdate(
      { _id: publicId },
      [
        {
          $set: {
            ownerId: { $cond: [isFree, ownerId, '$ownerId'] },
            token: { $cond: [isFree, { $add: [{ $ifNull: ['$token', 0] }, 1] }, '$token'] },
            expiresAt: { $cond: [isFree, { $add: ['$$NOW', durationMs] }, '$expiresAt'] },
          },
        },
      ],
      { upsert: true, returnDocument: 'after' }
    );
    return lease.ownerId === ownerId ? { ownerId, token: lease.token, durationMs } : null;
  } catch (error) {
    // Two first-ever acquisitions raced to insert the document; the other one won.
    if (error.code === DUPLICATE_KEY) {
      return null;
    }
    throw error;
  }
}

// Only the exact holder (same owner and token) can release, so a stale process
// can never expire the current holder's lease. The document and token are kept.
export async function releaseLease(publicId, fence) {
  const result = await SimulatorLease.collection.updateOne(
    { _id: publicId, ownerId: fence.ownerId, token: fence.token },
    [{ $set: { expiresAt: '$$NOW' } }]
  );
  return result.matchedCount === 1;
}

// Runs inside a delivery transaction. It is a write, not a read: two writes to
// the same document cannot both commit, so a takeover and a stale commit can
// never both succeed. It also renews the lease.
export async function assertLeaseInTransaction(publicId, fence, session) {
  const result = await SimulatorLease.collection.updateOne(
    { _id: publicId, ownerId: fence.ownerId, token: fence.token, $expr: { $gt: ['$expiresAt', '$$NOW'] } },
    [{ $set: { expiresAt: { $add: ['$$NOW', fence.durationMs] } } }],
    { session }
  );
  if (result.matchedCount !== 1) {
    throw new LeaseLostError(publicId);
  }
}
