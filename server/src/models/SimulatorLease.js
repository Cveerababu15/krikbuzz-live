import mongoose from 'mongoose';

// One document per simulated match (_id is the match's publicId). Only the
// process holding the current token may commit deliveries for that match.
// Documents are never deleted, so the token only ever increases.
const simulatorLeaseSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    ownerId: { type: String, required: true },
    token: { type: Number, required: true, min: 1 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);

export const SimulatorLease = mongoose.model('SimulatorLease', simulatorLeaseSchema);
