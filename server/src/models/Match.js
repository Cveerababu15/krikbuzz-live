import mongoose from 'mongoose';

export const DEMO_MATCH_PUBLIC_ID = 'demo';
export const MATCH_STATUSES = ['scheduled', 'live', 'completed'];
export const PUBLIC_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const wholeNumber = { validator: Number.isInteger, message: '{PATH} must be a whole number' };

const extrasSchema = new mongoose.Schema(
  {
    wides: { type: Number, default: 0, min: 0 },
    noBalls: { type: Number, default: 0, min: 0 },
    byes: { type: Number, default: 0, min: 0 },
    legByes: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const inningsSchema = new mongoose.Schema(
  {
    battingTeam: { type: String, required: true },
    bowlingTeam: { type: String, required: true },
    runs: { type: Number, default: 0, min: 0, validate: wholeNumber },
    wickets: { type: Number, default: 0, min: 0, max: 10, validate: wholeNumber },
    legalBalls: { type: Number, default: 0, min: 0, validate: wholeNumber },
    extras: { type: extrasSchema, default: () => ({}) },
    isComplete: { type: Boolean, default: false },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    // The identifier used by API routes and WebSocket messages ("demo" for the
    // permanent demo match). It can never change, so stored references and
    // client subscriptions stay valid.
    publicId: {
      type: String,
      required: [true, 'publicId is required'],
      unique: true,
      trim: true,
      lowercase: true,
      immutable: true,
      minlength: [2, 'publicId must be at least 2 characters'],
      maxlength: [40, 'publicId must be at most 40 characters'],
      match: [PUBLIC_ID_PATTERN, 'publicId may only contain lowercase letters, digits and single hyphens'],
    },
    teamA: {
      type: String,
      required: [true, 'teamA is required'],
      trim: true,
      maxlength: [50, 'teamA must be at most 50 characters'],
    },
    teamB: {
      type: String,
      required: [true, 'teamB is required'],
      trim: true,
      maxlength: [50, 'teamB must be at most 50 characters'],
      validate: {
        validator(teamB) {
          return !this.teamA || teamB.toLowerCase() !== this.teamA.toLowerCase();
        },
        message: 'teamA and teamB must be different teams',
      },
    },
    oversPerInnings: {
      type: Number,
      default: 20,
      min: [1, 'oversPerInnings must be at least 1'],
      max: [50, 'oversPerInnings must be at most 50'],
      validate: wholeNumber,
    },
    status: { type: String, enum: MATCH_STATUSES, default: 'scheduled' },
    // Each replay of the same match (the looping demo) is a new cycle.
    cycle: { type: Number, default: 1, min: 1, validate: wholeNumber },
    currentInnings: { type: Number, enum: [1, 2], default: 1 },
    innings: {
      type: [inningsSchema],
      default: [],
      validate: {
        validator: (innings) => innings.length <= 2,
        message: 'A match has at most 2 innings',
      },
    },
    // Sequence number of the last recorded ball. Only increased, never reset,
    // even when a new cycle starts, so clients can always resume from a seq.
    lastSeq: { type: Number, default: 0, min: 0, validate: wholeNumber },
    result: { type: String, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform(document, returnedObject) {
        delete returnedObject._id;
        delete returnedObject.__v;
        return returnedObject;
      },
    },
  }
);

matchSchema.index({ status: 1, createdAt: -1 });

export const Match = mongoose.model('Match', matchSchema);
