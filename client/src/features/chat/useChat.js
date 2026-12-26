import { useCallback, useEffect, useReducer, useRef } from 'react';
import { getChatHistory, sendChatMessage, MAX_CHAT_LENGTH } from '../../api/chat.js';
import { cleanText, measureDraft } from '../../lib/text.js';
import { useOnConnectionLive } from '../../hooks/useOnConnectionLive.js';
import { chatReducer, describeSendError, initialChatState } from './chatStore.js';

// Fan chat for the match centre (one instance per page):
//  - history: GET /chat (latest 50, oldest first) when the page is ready
//  - live: `chat` WebSocket messages through subscribe()
//  - every time the live connection comes up (first open and reconnects):
//    history fetched again and merged, because chat is not replayed
//  - send: POST /chat with the cleaned draft; the draft is kept on failure
export function useChat({ matchId, enabled, subscribe, connectionStatus }) {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const generation = useRef(0);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const loadHistory = useCallback(
    async (currentGeneration) => {
      try {
        const data = await getChatHistory(matchId);
        if (currentGeneration === generation.current) dispatch({ type: 'history/received', messages: data.messages });
      } catch (error) {
        if (currentGeneration === generation.current && error?.kind !== 'cancelled') dispatch({ type: 'history/failed', error });
      }
    },
    [matchId],
  );

  useEffect(() => {
    if (!enabled) return undefined;
    generation.current += 1;
    dispatch({ type: 'load/start' });
    loadHistory(generation.current);
    return () => {
      generation.current += 1;
    };
  }, [enabled, matchId, loadHistory]);

  useEffect(() => {
    if (!enabled || !subscribe) return undefined;
    return subscribe('chat', (message) => dispatch({ type: 'live/received', message }));
  }, [enabled, subscribe]);

  useOnConnectionLive(connectionStatus, () => loadHistory(generation.current), enabled);

  const setDraft = useCallback((draft) => dispatch({ type: 'draft/changed', draft }), []);
  const dismissError = useCallback(() => dispatch({ type: 'sendError/dismissed' }), []);
  const retry = useCallback(() => {
    generation.current += 1;
    dispatch({ type: 'load/start', keepDraft: true });
    loadHistory(generation.current);
  }, [loadHistory]);

  const send = useCallback(async () => {
    const current = stateRef.current;
    const { empty, tooLong } = measureDraft(current.draft, MAX_CHAT_LENGTH);
    if (empty || tooLong || current.sending) return false;
    if (current.cooldownUntil && current.cooldownUntil > Date.now()) return false;
    dispatch({ type: 'send/start' });
    try {
      const message = await sendChatMessage(matchId, cleanText(current.draft));
      dispatch({ type: 'send/succeeded', message });
      return true;
    } catch (error) {
      const { error: sendError, cooldownUntil } = describeSendError(error);
      dispatch({ type: 'send/failed', error: sendError, cooldownUntil });
      return false;
    }
  }, [matchId]);

  return { chat: state, setDraft, send, retry, dismissError };
}
