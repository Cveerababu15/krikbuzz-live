import mongoose from 'mongoose';

// One document per (scope, user), for example "chat:<userId>". hits holds the
// times of the attempts still inside the window. Documents are only written by
// rateLimitService with a single atomic update.
const rateLimitSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    hits: { type: [Date], default: [] },
    lastAllowed: { type: Boolean, default: true },
    checkedAt: { type: Date, default: null },
    // MongoDB deletes the document once the window has passed without attempts.
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);

rateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimit = mongoose.model('RateLimit', rateLimitSchema);
