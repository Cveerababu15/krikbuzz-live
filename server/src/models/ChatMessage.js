import mongoose from 'mongoose';

// Only approved messages are stored. userName is copied from the sender's
// account when the message is sent, so history keeps the name it was sent
// under and needs no join.
const chatMessageSchema = new mongoose.Schema(
  {
    match: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true },
    text: { type: String, required: true, maxlength: 280 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Latest messages of a match: find({ match }).sort({ createdAt: -1, _id: -1 }).
chatMessageSchema.index({ match: 1, createdAt: -1, _id: -1 });

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
