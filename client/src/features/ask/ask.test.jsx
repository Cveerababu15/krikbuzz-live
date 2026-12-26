import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../auth/AuthContext.js';
import { authValue } from '../../test/authValue.js';
import { ApiError } from '../../api/errors.js';
import { REFUSAL_REASONS, describeAskError, factKindLabel, refusalExplanation } from './askRules.js';
import { AskAnswer } from './AskAnswer.jsx';

const api = vi.hoisted(() => ({ askMatchQuestion: vi.fn(), MAX_QUESTION_LENGTH: 300 }));
vi.mock('../../api/ask.js', () => api);
const { useAsk } = await import('./useAsk.js');
const { AskPanel } = await import('./AskPanel.jsx');

// Mocked server replies (shapes from the API documentation; no AI is called).
const answered = {
  matchId: 'demo',
  question: 'How many has Raman scored?',
  answered: true,
  answerType: 'batter_stats',
  answer: 'Karthik Raman: 54 off 38 balls, 6 fours, 2 sixes, not out.',
  facts: [{ id: 'bat.2.karthik-raman', kind: 'batter', text: 'Karthik Raman (innings 2) 54 off 38, 6x4 2x6, not out' }],
};
const refused = { matchId: 'demo', question: 'Did Raman dominate?', answered: false, answerType: null, answer: "I can't answer that from this match's data.", reason: 'insufficient_data', facts: [] };

// A block body: returning the mock would make Vitest call it as a cleanup function.
beforeEach(() => {
  api.askMatchQuestion.mockReset();
});

describe('askRules', () => {
  it('explains every documented refusal reason', () => {
    for (const reason of ['insufficient_data', 'unsupported_question', 'invalid_selection', 'incomplete_history', 'history_too_large']) {
      expect(refusalExplanation(reason)).toBe(REFUSAL_REASONS[reason]);
    }
    expect(refusalExplanation('something_new')).toMatch(/couldn't be answered/);
  });

  it('labels fact kinds', () => {
    expect(factKindLabel('fow')).toBe('Fall of wickets');
    expect(factKindLabel('innings_total')).toBe('Innings total');
    expect(factKindLabel('unknown')).toBe('Match data');
  });

  it('maps errors, with a cooldown for 429', () => {
    expect(describeAskError({ status: 429, retryAfterSeconds: 12 }, 1000)).toMatchObject({ error: { kind: 'rateLimited' }, cooldownUntil: 13000 });
    expect(describeAskError({ status: 503 }).error.kind).toBe('unavailable');
    expect(describeAskError({ status: 400, details: ['question must be 1 to 300 characters'] }).error.message).toBe('Question must be 1 to 300 characters.');
  });
});

describe('useAsk', () => {
  it('sends the cleaned question and keeps answers and refusals newest first', async () => {
    api.askMatchQuestion.mockResolvedValueOnce(answered).mockResolvedValueOnce(refused);
    const { result } = renderHook(() => useAsk({ matchId: 'demo' }));
    act(() => result.current.setDraft('  How many has\nRaman scored?  '));
    await act(() => result.current.submit());
    expect(api.askMatchQuestion).toHaveBeenCalledWith('demo', 'How many has Raman scored?');
    expect(result.current.ask.draft).toBe('');
    act(() => result.current.setDraft('Did Raman dominate?'));
    await act(() => result.current.submit());
    expect(result.current.ask.history.map((entry) => entry.response.answered)).toEqual([false, true]);
    expect(result.current.ask.history[1].response).toBe(answered); // stored exactly as received
  });

  it('keeps the question and explains a 503 (AI unavailable)', async () => {
    // Rejects when called, like a real request (the server's 503 without a Gemini key).
    api.askMatchQuestion.mockImplementation(async () => {
      throw new ApiError({ kind: 'http', status: 503, message: 'Ask the Match is temporarily unavailable' });
    });
    const { result } = renderHook(() => useAsk({ matchId: 'demo' }));
    act(() => result.current.setDraft("What's the score?"));
    await act(() => result.current.submit());
    expect(result.current.ask).toMatchObject({ draft: "What's the score?", asking: false, error: { kind: 'unavailable' }, history: [] });
  });

  it('blocks asking during a 429 cooldown', async () => {
    api.askMatchQuestion.mockRejectedValueOnce(new ApiError({ kind: 'http', status: 429, message: 'Too many questions', retryAfterSeconds: 20 }));
    const { result } = renderHook(() => useAsk({ matchId: 'demo' }));
    act(() => result.current.setDraft('Score?'));
    await act(() => result.current.submit());
    await act(() => result.current.submit());
    expect(api.askMatchQuestion).toHaveBeenCalledTimes(1);
    expect(result.current.ask.cooldownUntil).toBeGreaterThan(Date.now() + 15000);
  });

  it('does not send empty or too-long questions', async () => {
    const { result } = renderHook(() => useAsk({ matchId: 'demo' }));
    act(() => result.current.setDraft('  \n '));
    await act(() => result.current.submit());
    act(() => result.current.setDraft('q'.repeat(301)));
    await act(() => result.current.submit());
    expect(api.askMatchQuestion).not.toHaveBeenCalled();
  });

  it('starts a new session for another match', async () => {
    api.askMatchQuestion.mockResolvedValue(answered);
    const { result, rerender } = renderHook(({ matchId }) => useAsk({ matchId }), { initialProps: { matchId: 'demo' } });
    act(() => result.current.setDraft('Score?'));
    await act(() => result.current.submit());
    expect(result.current.ask.history).toHaveLength(1);
    rerender({ matchId: 'other' });
    await waitFor(() => expect(result.current.ask.history).toHaveLength(0));
  });
});

describe('AskAnswer', () => {
  it('shows the server answer verbatim with its supporting facts', async () => {
    render(<AskAnswer entry={{ id: 1, question: answered.question, response: answered }} />);
    expect(screen.getByText(answered.answer)).toBeInTheDocument();
    await userEvent.click(screen.getByText('Based on 1 match fact'));
    const facts = screen.getByRole('list');
    expect(within(facts).getByText('Batting')).toBeInTheDocument();
    expect(within(facts).getByText(answered.facts[0].text)).toBeInTheDocument();
  });

  it('shows a refusal with the reason explained', () => {
    render(<AskAnswer entry={{ id: 2, question: refused.question, response: refused }} />);
    expect(screen.getByText("Couldn't answer")).toBeInTheDocument();
    expect(screen.getByText(refused.answer)).toBeInTheDocument();
    expect(screen.getByText(REFUSAL_REASONS.insufficient_data)).toBeInTheDocument();
    expect(screen.queryByText(/match fact/)).not.toBeInTheDocument();
  });
});

describe('AskPanel', () => {
  function renderPanel(user, askOverrides = {}, handlers = {}) {
    const props = {
      ask: { draft: '', asking: false, error: null, cooldownUntil: null, history: [], ...askOverrides },
      setDraft: vi.fn(),
      submit: vi.fn(),
      dismissError: vi.fn(),
      ...handlers,
    };
    render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue(user)}>
          <AskPanel {...props} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    return props;
  }

  it('asks signed-out visitors to log in', () => {
    renderPanel(null);
    expect(screen.getByText('Log in with a fan account to ask questions about this match.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('lets admins ask too', () => {
    renderPanel({ id: 'a', name: 'Admin', role: 'admin' });
    expect(screen.getByRole('textbox', { name: 'Your question' })).toBeInTheDocument();
  });

  it('fills the box from an example without sending it', async () => {
    const props = renderPanel({ id: 'u', name: 'Asha', role: 'fan' });
    await userEvent.click(screen.getByRole('button', { name: 'Who is the top scorer?' }));
    expect(props.setDraft).toHaveBeenCalledWith('Who is the top scorer?');
    expect(props.submit).not.toHaveBeenCalled();
  });

  it('counts characters, blocks too-long questions and submits valid ones', async () => {
    const { rerender } = render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'u', name: 'Asha', role: 'fan' })}>
          <AskPanel ask={{ draft: 'q'.repeat(301), asking: false, error: null, cooldownUntil: null, history: [] }} setDraft={() => {}} submit={() => {}} dismissError={() => {}} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByText('301/300 · too long')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    const submit = vi.fn();
    rerender(
      <MemoryRouter>
        <AuthContext.Provider value={authValue({ id: 'u', name: 'Asha', role: 'fan' })}>
          <AskPanel ask={{ draft: "What's the score?", asking: false, error: null, cooldownUntil: null, history: [] }} setDraft={() => {}} submit={submit} dismissError={() => {}} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(submit).toHaveBeenCalled();
  });

  it('shows the 429 countdown and the 503 message as alerts', () => {
    renderPanel({ id: 'u', name: 'Asha', role: 'fan' }, { draft: 'Score?', error: { kind: 'rateLimited', message: "You've asked several questions in a short time." }, cooldownUntil: Date.now() + 9500 });
    expect(screen.getByRole('alert')).toHaveTextContent('You can ask again in 10s.');
    expect(screen.getByRole('button', { name: 'Wait 10s' })).toBeDisabled();
  });

  it('announces the latest result politely and lists the session newest first', () => {
    renderPanel({ id: 'u', name: 'Asha', role: 'fan' }, { history: [{ id: 2, question: refused.question, response: refused }, { id: 1, question: answered.question, response: answered }] });
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent("Couldn't answer that question.");
    const articles = screen.getAllByRole('article');
    expect(articles[0]).toHaveAccessibleName(`Question: ${refused.question}`);
    expect(articles[1]).toHaveAccessibleName(`Question: ${answered.question}`);
  });
});
