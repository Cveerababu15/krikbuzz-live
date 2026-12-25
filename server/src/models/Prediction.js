import mongoose from 'mongoose';
import { PREDICTION_BUCKETS, POINTS } from '../services/predictionScoring.js';

export const PREDICTION_STATUSES = ['pending', 'scored', 'void'];

const wholeNumber = { validator: Number.isInteger, message: '{PATH} must be a whole number' };

// A fan's guess of how many runs one over will produce. It belongs to one
// cycle of the match, so predictions from earlier demo replays stay separate.
const predictionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
    cycle: { type: Number, required: true, min: 1, validate: wholeNumber },
    innings: { type: Number, required: true, enum: [1, 2] },
    // 0-based, the same numbering as Ball.over (over 5 is shown as 5.x).
    over: { type: Number, required: true, min: 0, validate: wholeNumber },
    bucket: { type: String, required: true, enum: PREDICTION_BUCKETS },
    status: { type: String, enum: PREDICTION_STATUSES, default: 'pending' },
    actualRuns: { type: Number, default: null },
    actualBucket: { type: String, enum: [...PREDICTION_BUCKETS, null], default: null },
    points: { type: Number, enum: Object.values(POINTS), default: 0 },
    scoredAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// One prediction per fan per over, enforced by MongoDB even under concurrent
// requests. Its prefix also serves settlement, which updates one over at a time.
predictionSchema.index({ match: 1, cycle: 1, innings: 1, over: 1, user: 1 }, { unique: true });
// Pending predictions of a match (settlement) and settled ones (leaderboard).
predictionSchema.index({ match: 1, status: 1 });

export const Prediction = mongoose.model('Prediction', predictionSchema);
