import { useAuth } from '../auth/useAuth.js';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { ErrorState } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { RoleNotice, SignInPrompt } from '../../components/SignInPrompt.jsx';
import { cx } from '../../lib/cx.js';
import { ChatMessageList } from './ChatMessageList.jsx';
import { ChatComposer } from './ChatComposer.jsx';

// Fan chat: public to read, fans can post. Used in the large-screen side
// column (variant "rail") and in the Chat tab on smaller screens ("tab").
export function ChatPanel({ chat, setDraft, send, retry, dismissError, variant = 'tab' }) {
  const { user, isFan, isAdmin } = useAuth();

  let body;
  if (chat.status === 'idle' || chat.status === 'loading') {
    body = (
      <div className="grid flex-1 content-start gap-2 p-3" role="status" aria-label="Loading chat">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  } else if (chat.status === 'error') {
    body = (
      <div className="flex-1 p-3">
        <ErrorState title="Couldn't load chat" error={chat.error} onRetry={retry} />
      </div>
    );
  } else {
    body = (
      <ChatMessageList
        className="flex-1"
        messages={chat.messages}
        currentUserId={user?.id}
        emptyText={isFan ? 'No messages yet. Start the conversation.' : 'No messages yet.'}
      />
    );
  }

  let footer;
  if (!user) footer = <div className="border-t border-line p-3"><SignInPrompt action="post in fan chat" /></div>;
  else if (isAdmin) footer = <div className="border-t border-line p-3"><RoleNotice>Admin accounts can read fan chat but can't post in it.</RoleNotice></div>;
  else
    footer = (
      <ChatComposer
        draft={chat.draft}
        onDraftChange={setDraft}
        onSend={send}
        sending={chat.sending}
        sendError={chat.sendError}
        cooldownUntil={chat.cooldownUntil}
        onDismissError={dismissError}
      />
    );

  return (
    <section
      aria-labelledby={`chat-heading-${variant}`}
      className={cx(
        'flex min-h-0 flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-panel',
        variant === 'rail' ? 'h-[calc(100dvh-6.5rem)] min-h-[26rem]' : 'h-[min(72dvh,42rem)] min-h-[24rem]',
      )}
    >
      <header className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 sm:px-4">
        <SectionHeading as="h2" id={`chat-heading-${variant}`}>
          Fan chat
        </SectionHeading>
        {chat.syncError ? (
          <button type="button" onClick={retry} className="text-[0.8125rem] font-semibold text-brand hover:underline">
            Reload
          </button>
        ) : null}
      </header>
      {body}
      {footer}
    </section>
  );
}
