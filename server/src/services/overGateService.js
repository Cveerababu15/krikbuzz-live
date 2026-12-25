import { OverGate } from '../models/OverGate.js';
import { ApiError } from '../utils/ApiError.js';

export const GATE_RETRY_ATTEMPTS = 3;

const GATE_KEY_FIELDS = ['cycle', 'innings', 'match', 'over'];

function gateFilter({ match, cycle, innings, over }) {
  return { match, cycle, innings, over };
}

// Prediction, before its insert: rejects an over whose gate is no longer open.
export async function assertOverOpen(key, session) {
  const gate = await OverGate.findOne(gateFilter(key)).session(session).lean();
  if (gate && gate.status !== 'open') {
    throw new ApiError(409, 'Predictions for this over are closed');
  }
}

// Prediction, as its last write: creates or updates the gate. If the over's
// first delivery has written the gate since this transaction started, or is
// writing it now, MongoDB reports a write conflict and the transaction is
// retried from the start (and then sees the over has started).
export async function registerPrediction(key, session) {
  await OverGate.updateOne(
    gateFilter(key),
    { $inc: { predictions: 1 }, $setOnInsert: { status: 'open', startedAtSeq: null } },
    { upsert: true, session }
  );
}

// Delivery that takes the first legal-ball slot of an over (the first
// delivery, or an extra before the first legal ball). The first one moves the
// gate to "started" and records its seq; later ones keep that seq.
export async function markOverStarted(key, seq, session) {
  const now = new Date();
  await OverGate.collection.updateOne(
    gateFilter(key),
    [
      {
        $set: {
          status: 'started',
          startedAtSeq: { $ifNull: ['$startedAtSeq', seq] },
          predictions: { $ifNull: ['$predictions', 0] },
          createdAt: { $ifNull: ['$createdAt', now] },
          updatedAt: now,
        },
      },
    ],
    { upsert: true, session }
  );
}

// Delivery that ends an innings before its last over: the overs that will
// never be bowled are closed, so a prediction for any of them still in flight
// conflicts with this transaction.
export async function closeRemainingOvers({ match, cycle, innings }, fromOver, oversPerInnings, session) {
  if (fromOver >= oversPerInnings) {
    return;
  }
  const operations = [];
  for (let over = fromOver; over < oversPerInnings; over += 1) {
    operations.push({
      updateOne: {
        filter: gateFilter({ match, cycle, innings, over }),
        update: { $set: { status: 'closed' }, $setOnInsert: { predictions: 0, startedAtSeq: null } },
        upsert: true,
      },
    });
  }
  await OverGate.bulkWrite(operations, { session, ordered: true });
}

// Two transactions creating the same gate at once collide on its unique
// index. MongoDB usually reports that as a write conflict (retried by the
// transaction helper); if it reports a duplicate key instead, the whole
// transaction must be retried too. A duplicate prediction is a different
// index (it includes the user) and must not be retried.
export function isGateDuplicateKey(error) {
  if (error?.code !== 11000) {
    return false;
  }
  const keyPattern = error.keyPattern ?? error.writeErrors?.[0]?.err?.keyPattern;
  if (keyPattern) {
    const fields = Object.keys(keyPattern).sort();
    return fields.length === GATE_KEY_FIELDS.length && fields.every((field, index) => field === GATE_KEY_FIELDS[index]);
  }
  return typeof error.message === 'string' && error.message.includes(`.${OverGate.collection.collectionName} index:`);
}

export async function retryOnGateConflict(runTransaction, attempts = GATE_RETRY_ATTEMPTS) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await runTransaction();
    } catch (error) {
      if (!isGateDuplicateKey(error) || attempt >= attempts) {
        throw error;
      }
    }
  }
}
