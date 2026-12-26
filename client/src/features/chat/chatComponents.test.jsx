import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../auth/AuthContext.js';
import { ChatPanel } from './ChatPanel.jsx';
import { ChatComposer } from './ChatComposer.jsx';
import { ChatMessageList } from './ChatMessageList.jsx';
import { initialChatState } from './chatStore.js';
import { authValue } from '../../test/authValue.js';

const fan = { id: 'u1', name: 'Asha', role: 'fan' };
const admin = { id: 'a1', name: 'Admin', role: 'admin' };
const messages = [
  { id: 'm1', user: { id: 'u2', name: 'Ravi' }, text: 'Great over', createdAt: '2026-12-26T10:00:00.000Z' },
  { id: 'm2', user: { id: 'u1', name: 'Asha' }, text: 'Agreed!', createdAt: '2026-12-26T10:00:05.000Z' },
];

function renderPanel(user, chat = { ...initialChatState, status: 'ready', messages }, handlers = {}) {
  const props = { chat, setDraft: vi.fn(), send: vi.fn(), retry: vi.fn(), dismissError: vi.fn(), ...handlers };
  render(
    <MemoryRouter>
      <AuthContext.Provider value={authValue(user)}>
        <ChatPanel {...props} />
      </AuthContext.Provider>
    </MemoryRouter>,
  );
  return props;
}

describe('ChatPanel', () => {
  it('lets anyone read; signed-out visitors get a log-in prompt instead of the composer', () => {
    renderPanel(null);
    expect(screen.getByRole('log', { name: 'Fan chat messages' })).toHaveTextContent('Great over');
    expect(screen.getByText('Log in with a fan account to post in fan chat.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('tells admins they can read but not post', () => {
    renderPanel(admin);
    expect(screen.getByText("Admin accounts can read fan chat but can't post in it.")).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('gives fans the composer and marks their own messages', () => {
    renderPanel(fan);
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
    const own = within(screen.getByRole('log')).getAllByRole('listitem')[1];
    expect(own).toHaveTextContent('You');
  });

  it('shows loading, error with retry, and empty states', async () => {
    const { rerender } = render(
      <MemoryRouter>
        <AuthContext.Provider value={authValue(fan)}>
          <ChatPanel chat={{ ...initialChatState, status: 'loading' }} setDraft={() => {}} send={() => {}} retry={() => {}} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('status', { name: 'Loading chat' })).toBeInTheDocument();
    const retry = vi.fn();
    rerender(
      <MemoryRouter>
        <AuthContext.Provider value={authValue(fan)}>
          <ChatPanel chat={{ ...initialChatState, status: 'error', error: { kind: 'network', message: 'offline' } }} setDraft={() => {}} send={() => {}} retry={retry} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    rerender(
      <MemoryRouter>
        <AuthContext.Provider value={authValue(fan)}>
          <ChatPanel chat={{ ...initialChatState, status: 'ready' }} setDraft={() => {}} send={() => {}} retry={retry} />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByText('No messages yet. Start the conversation.')).toBeInTheDocument();
  });
});

describe('ChatComposer', () => {
  function renderComposer(props) {
    const handlers = { onDraftChange: vi.fn(), onSend: vi.fn(), onDismissError: vi.fn() };
    render(<ChatComposer draft="" sending={false} sendError={null} cooldownUntil={null} {...handlers} {...props} />);
    return handlers;
  }

  it('counts characters the way the server does and blocks a draft that is too long', () => {
    renderComposer({ draft: `  ${'x'.repeat(10)}\n\n  ` });
    expect(screen.getByText('10/280')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('disables Send for empty and too-long drafts', () => {
    const { rerender } = render(<ChatComposer draft="   " onDraftChange={() => {}} onSend={() => {}} />);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    rerender(<ChatComposer draft={'y'.repeat(281)} onDraftChange={() => {}} onSend={() => {}} />);
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByText('281/280 · too long')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('sends on Enter and on the button', async () => {
    const handlers = renderComposer({ draft: 'Hello' });
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '{Enter}');
    expect(handlers.onSend).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(handlers.onSend).toHaveBeenCalledTimes(2);
  });

  it('shows moderation and unavailable errors as alerts, keeping the text', () => {
    renderComposer({ draft: 'Kept text', sendError: { kind: 'unavailable', message: 'Chat moderation is unavailable right now.' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Chat moderation is unavailable right now.');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Kept text');
  });

  it('counts down after a rate limit and disables Send meanwhile', () => {
    renderComposer({ draft: 'Again', sendError: { kind: 'rateLimited', message: "You're sending messages too quickly." }, cooldownUntil: Date.now() + 3500 });
    expect(screen.getByRole('alert')).toHaveTextContent("You're sending messages too quickly. You can send again in 4s.");
    expect(screen.getByRole('button', { name: 'Wait 4s' })).toBeDisabled();
  });
});

describe('ChatMessageList', () => {
  it('offers a "new messages" button when the reader has scrolled up', async () => {
    const { rerender, container } = render(<ChatMessageList messages={messages} currentUserId="u1" />);
    const scroller = container.querySelector('.overflow-y-auto');
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 300 });
    scroller.scrollTop = 100; // reading older messages
    scroller.dispatchEvent(new Event('scroll'));
    rerender(<ChatMessageList messages={[...messages, { id: 'm3', user: { id: 'u3', name: 'Zoya' }, text: 'Six!', createdAt: '2026-12-26T10:00:09.000Z' }]} currentUserId="u1" />);
    const button = await screen.findByRole('button', { name: /1 new message/ });
    await userEvent.click(button);
    expect(screen.queryByRole('button', { name: /new message/ })).not.toBeInTheDocument();
  });
});
