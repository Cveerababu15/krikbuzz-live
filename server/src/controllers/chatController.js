import { validateChatBody, validateChatHistoryQuery } from '../validators/chatValidators.js';
import { postChatMessage, getChatHistory } from '../services/chatService.js';
import { createModerator } from '../services/moderationService.js';

// The AI client and the live-message channel come from createApp, so tests can
// pass fakes.
export async function sendChatMessage(req, res) {
  const { text } = validateChatBody(req.body);
  const message = await postChatMessage({
    user: req.user,
    publicId: req.params.id,
    text,
    moderator: createModerator({ ai: req.app.locals.ai }),
    liveMessages: req.app.locals.liveMessages,
  });
  res.status(201).json({ message });
}

export async function getMatchChat(req, res) {
  const { limit } = validateChatHistoryQuery(req.query);
  res.status(200).json(await getChatHistory(req.params.id, limit));
}
