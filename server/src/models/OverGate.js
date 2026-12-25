import mongoose from 'mongoose';

export const OVER_GATE_STATUSES = ['open', 'started', 'closed'];
export const OVER_GATE_TTL_SECONDS = 24 * 60 * 60;

const wholeNumber = { validator: Number.isInteger, message: '{PATH} must be a whole number' };

// One document per over that has been predicted or bowled. A prediction and
// the first delivery of its over both write this document inside their
// transactions, so MongoDB can never commit both without one seeing the other.
// open: predictions allowed; started: its first delivery committed;
// closed: the innings ended before the over was bowled.
const overGateSchema = new mongoose.Schema(
  {
    match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
    cycle: { type: Number, required: true, min: 1, validate: wholeNumber },
    innings: { type: Number, required: true, enum: [1, 2] },
    over: { type: Number, required: true, min: 0, validate: wholeNumber },
    status: { type: String, enum: OVER_GATE_STATUSES, default: 'open' },
    // Increased by every accepted prediction: the write that conflicts. The
    // value itself is not used by any logic.
    predictions: { type: Number, default: 0, min: 0 },
    // Seq of the delivery that started the over; kept from the first one.
    startedAtSeq: { type: Number, default: null },
  },
  { timestamps: true }
);

overGateSchema.index({ match: 1, cycle: 1, innings: 1, over: 1 }, { unique: true });
// A gate only matters while its over can still be predicted (an innings lasts
// minutes). A deleted gate is recreated by the next write, and predictions
// still check the last stored ball, so expiry never reopens a started over.
overGateSchema.index({ createdAt: 1 }, { expireAfterSeconds: OVER_GATE_TTL_SECONDS });

export const OverGate = mongoose.model('OverGate', overGateSchema);
