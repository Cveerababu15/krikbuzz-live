import { ChatMessage } from '../models/ChatMessage.js';
import { ApiError } from '../utils/ApiError.js';
import { findMatchByPublicId } from './matchService.js';
import { assertWithinRateLimit, CHAT_RATE_LIMIT } from './rateLimitService.js';
import { toChatMessageResponse } from '../serializers/chatSerializers.js';

// Order matters:
// 1. the match must exist (404)
// 2. rate limit (429): counted before moderation, so rejected messages count
//    too and the AI quota cannot be spent by flooding
// 3. moderation: blocklist, then AI (422 rejected, 503 AI unavailable)
// 4. store, then publish to WebSocket clients
// The sender always comes from the authenticated user, never from the body.
export async function postChatMessage({ user, publicId, text, moderator, liveMessages, logger = console }) {
  const match = await findMatchByPublicId(publicId);
  await assertWithinRateLimit(CHAT_RATE_LIMIT, user._id, 'Too many chat messages; slow down');

  const moderation = await moderator.moderate(text);
  if (moderation.verdict === 'unavailable') {
    throw new ApiError(503, 'Chat moderation is temporarily unavailable');
  }
  if (moderation.verdict === 'rejected') {
    logger.info(`[chat] message from user ${user._id} rejected (${moderation.source}: ${moderation.category})`);
    throw new ApiError(422, 'Message rejected by moderation');
  }

  const stored = await ChatMessage.create({ match: match._id, user: user._id, userName: user.name, text });
  const message = toChatMessageResponse(stored, match.publicId);
  // The message is saved; a failing listener can never turn this into an error.
  liveMessages.publish({ matchId: match.publicId, message: { type: 'chat', ...message } });
  return message;
}

// The latest `limit` messages, oldest first.
export async function getChatHistory(publicId, limit) {
  const match = await findMatchByPublicId(publicId);
  const messages = await ChatMessage.find({ match: match._id }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  return { matchId: match.publicId, messages: messages.reverse().map((message) => toChatMessageResponse(message, match.publicId)) };
}
