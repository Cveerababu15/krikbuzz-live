import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cx } from '../../lib/cx.js';
import { formatTime } from '../../lib/format.js';

const NEAR_BOTTOM_PX = 48;

// Messages, oldest at the top. The list stays pinned to the newest message
// unless the reader has scrolled up; then new messages show a "New messages"
// button instead of moving the view. role="log" lets screen readers announce
// new messages politely.
export function ChatMessageList({ messages, currentUserId, className, emptyText = 'No messages yet.' }) {
  const scrollRef = useRef(null);
  const atBottomRef = useRef(true);
  const seenCountRef = useRef(messages.length);
  const [unseen, setUnseen] = useState(0);

  const scrollToBottom = () => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
    atBottomRef.current = true;
    seenCountRef.current = messages.length;
    setUnseen(0);
  };

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (atBottomRef.current) {
      element.scrollTop = element.scrollHeight;
      seenCountRef.current = messages.length;
    }
  }, [messages]);

  useEffect(() => {
    if (!atBottomRef.current) setUnseen(Math.max(0, messages.length - seenCountRef.current));
  }, [messages]);

  const onScroll = () => {
    const element = scrollRef.current;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= NEAR_BOTTOM_PX;
    atBottomRef.current = atBottom;
    if (atBottom) {
      seenCountRef.current = messages.length;
      setUnseen(0);
    }
  };

  return (
    <div className={cx('relative min-h-0', className)}>
      <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain px-3 py-2 sm:px-4">
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{emptyText}</p>
        ) : (
          <ol role="log" aria-label="Fan chat messages" aria-live="polite" className="grid gap-2.5">
            {messages.map((message) => {
              const own = currentUserId && message.user.id === currentUserId;
              return (
                <li key={message.id} className={cx('min-w-0 rounded-md px-3 py-2', own ? 'bg-brand-soft' : 'bg-surface-2')}>
                  <p className="flex min-w-0 items-baseline gap-2 text-[0.8125rem]">
                    <span className="truncate font-semibold text-ink">{message.user.name}</span>
                    {own ? <span className="shrink-0 font-semibold text-brand">You</span> : null}
                    {message.createdAt ? (
                      <time dateTime={message.createdAt} className="ml-auto shrink-0 tabular-nums text-muted">
                        {formatTime(message.createdAt)}
                      </time>
                    ) : null}
                  </p>
                  <p className="mt-0.5 break-words text-[0.9375rem] leading-snug text-ink">{message.text}</p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {unseen > 0 ? (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-brand-fill px-3.5 py-1.5 text-sm font-semibold text-on-brand shadow-panel"
        >
          {unseen === 1 ? '1 new message' : `${unseen} new messages`} ↓
        </button>
      ) : null}
    </div>
  );
}
