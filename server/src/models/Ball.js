import mongoose from 'mongoose';
import { EXTRA_TYPES, WICKET_KINDS } from '../services/scoringEngine.js';

const wholeNumber = { validator: Number.isInteger, message: '{PATH} must be a whole number' };

const wicketSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: WICKET_KINDS, required: true },
    playerOut: { type: String, default: null },
  },
  { _id: false }
);

const scoreSchema = new mongoose.Schema(
  {
    runs: { type: Number, required: true, min: 0 },
    wickets: { type: Number, required: true, min: 0, max: 10 },
    legalBalls: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const ballSchema = new mongoose.Schema(
  {
    // Internal reference to the Match document. API routes and WebSocket
    // messages use the match's publicId instead.
    match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
    seq: { type: Number, required: true, min: 1, validate: wholeNumber },
    cycle: { type: Number, required: true, min: 1, validate: wholeNumber },
    innings: { type: Number, required: true, enum: [1, 2] },
    over: { type: Number, required: true, min: 0, validate: wholeNumber },
    ballInOver: { type: Number, required: true, min: 1, max: 6, validate: wholeNumber },
    batterRuns: { type: Number, default: 0, min: 0, max: 6, validate: wholeNumber },
    extraType: { type: String, enum: EXTRA_TYPES, default: 'none' },
    extraRuns: { type: Number, default: 0, min: 0, max: 5, validate: wholeNumber },
    totalRuns: { type: Number, required: true, min: 0, validate: wholeNumber },
    isLegal: { type: Boolean, required: true },
    wicket: { type: wicketSchema, default: null },
    batter: { type: String, default: null },
    bowler: { type: String, default: null },
    // Innings score after this ball, so each ball can be shown on its own.
    scoreAfter: { type: scoreSchema, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// One ball per sequence number per match. It also serves the replay query
// find({ match, seq: { $gt: since } }).sort({ seq: 1 }).
ballSchema.index({ match: 1, seq: 1 }, { unique: true });
// The balls of one over, for scoring predictions.
ballSchema.index({ match: 1, cycle: 1, innings: 1, over: 1 });

export const Ball = mongoose.model('Ball', ballSchema);
