import { useCallback, useEffect, useRef, useState } from 'react';
import { askMatchQuestion, MAX_QUESTION_LENGTH } from '../../api/ask.js';
import { cleanText, measureDraft } from '../../lib/text.js';
import { describeAskError } from './askRules.js';

// Ask the Match for one match centre (kept at page level, so the question
// box and the session's answers survive tab switches). Each answer or
// refusal from the server is added to the session history exactly as
// received; errors (429, 503, ...) keep the question in the box.
export function useAsk({ matchId }) {
  const [state, setState] = useState({ draft: '', asking: false, error: null, cooldownUntil: null, history: [] });
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const nextId = useRef(1);
  const matchRef = useRef(matchId);

  // A different match starts a new session.
  useEffect(() => {
    if (matchRef.current === matchId) return;
    matchRef.current = matchId;
    const timer = setTimeout(() => setState({ draft: '', asking: false, error: null, cooldownUntil: null, history: [] }), 0);
    return () => clearTimeout(timer);
  }, [matchId]);

  const setDraft = useCallback((draft) => setState((current) => ({ ...current, draft })), []);
  const dismissError = useCallback(() => setState((current) => ({ ...current, error: null })), []);

  const ask = useCallback(async () => {
    const current = stateRef.current;
    const { empty, tooLong } = measureDraft(current.draft, MAX_QUESTION_LENGTH);
    if (empty || tooLong || current.asking) return false;
    if (current.cooldownUntil && current.cooldownUntil > Date.now()) return false;
    const askedFor = matchId;
    setState((value) => ({ ...value, asking: true, error: null }));
    try {
      const response = await askMatchQuestion(matchId, cleanText(current.draft));
      if (matchRef.current !== askedFor) return false;
      const entry = { id: nextId.current++, question: response.question, response, askedAt: Date.now() };
      setState((value) => ({ ...value, asking: false, draft: '', history: [entry, ...value.history] }));
      return true;
    } catch (error) {
      if (matchRef.current !== askedFor) return false;
      const { error: askError, cooldownUntil } = describeAskError(error);
      setState((value) => ({ ...value, asking: false, error: askError, cooldownUntil: cooldownUntil ?? value.cooldownUntil }));
      return false;
    }
  }, [matchId]);

  return { ask: state, setDraft, submit: ask, dismissError };
}
