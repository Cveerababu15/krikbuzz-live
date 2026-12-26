import mongoose from 'mongoose';

export const COMMENTARY_STATUSES = ['pending', 'ready'];
export const COMMENTARY_SOURCES = ['ai', 'template'];

// One commentary line per committed ball. The row is claimed (inserted as
// pending) before any AI call; the unique { match, seq } index means a ball
// can only ever be claimed once, whoever tries (a retried event, a second
// process, the recovery sweeper). A row only becomes ready through a
// conditional update on status: 'pending', so it is finished exactly once.
const commentarySchema = new mongoose.Schema(
  {
    match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
    seq: { type: Number, required: true, min: 1 },
    cycle: { type: Number, required: true, min: 1 },
    status: { type: String, enum: COMMENTARY_STATUSES, required: true },
    notable: { type: Boolean, default: false },
    text: { type: String, default: null },
    source: { type: String, enum: [...COMMENTARY_SOURCES, null], default: null },
    // Written by recovery (retry, sweeper, startup) rather than the live path.
    reconciled: { type: Boolean, default: false },
    claimedAt: { type: Date, required: true },
  },
  { timestamps: true }
);

commentarySchema.index({ match: 1, seq: 1 }, { unique: true });
// Stuck claims: find({ match, status: 'pending', claimedAt: { $lt: ... } }).
commentarySchema.index({ match: 1, status: 1, claimedAt: 1 });

export const Commentary = mongoose.model('Commentary', commentarySchema);
