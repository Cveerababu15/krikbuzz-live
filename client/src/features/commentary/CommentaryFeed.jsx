import { useState } from 'react';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { EmptyState, ErrorState } from '../../components/StateMessages.jsx';
import { Skeleton } from '../../components/Skeleton.jsx';
import { LiveDot } from '../../components/LiveDot.jsx';
import { cx } from '../../lib/cx.js';
import { ballLabel } from '../match-centre/cricket.js';
import { BallChip } from '../match-centre/components/BallChip.jsx';
import { AiBadge } from './AiBadge.jsx';
import { commentaryDisplayText, selectCommentaryFeed, selectPendingBall } from './commentaryStore.js';

const INITIAL_ITEMS = 10;
const MORE_ITEMS = 20;

// Commentary for the balls in the current timeline, newest first. The list is
// not a live region: the scorebug already announces each ball, so screen
// readers aren't read every line twice.
export function CommentaryFeed({ commentary, balls, liveFromSeq, onRetry }) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_ITEMS);

  let body;
  if (commentary.status === 'idle' || commentary.status === 'loading') {
    body = (
      <div className="grid gap-2" role="status" aria-label="Loading commentary">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    );
  } else if (commentary.status === 'error') {
    body = <ErrorState title="Couldn't load commentary" error={commentary.error} onRetry={onRetry} />;
  } else {
    const items = selectCommentaryFeed(balls, commentary.lines);
    const pendingBall = selectPendingBall(balls, commentary);
    const visible = items.slice(0, visibleCount);

    body =
      items.length === 0 && !pendingBall ? (
        <EmptyState title="No commentary yet">Commentary appears here as balls are bowled.</EmptyState>
      ) : (
        <div className="grid gap-2">
          {commentary.syncError ? (
            <p className="text-sm text-muted">
              Couldn't refresh commentary.{' '}
              <button type="button" onClick={onRetry} className="font-semibold text-brand hover:underline">
                Reload commentary
              </button>
            </p>
          ) : null}
          <ol aria-label="Commentary, newest first" className="overflow-hidden rounded-lg border border-line bg-surface shadow-panel">
            {pendingBall ? (
              <li className="flex items-center gap-3 border-b border-line px-3 py-3 text-sm text-muted sm:px-4">
                <LiveDot tone="saffron" />
                <span>Writing commentary for {ballLabel(pendingBall)}…</span>
              </li>
            ) : null}
            {visible.map(({ ball, line }) => (
              <li
                key={line.seq}
                className={cx(
                  'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 border-b border-line px-3 py-3 last:border-b-0 sm:px-4',
                  ball.seq > liveFromSeq && 'animate-fade-up',
                )}
              >
                <div className="flex w-12 flex-col items-center gap-1 pt-0.5">
                  <BallChip ball={ball} size="sm" />
                  <span className="font-display text-xs font-semibold tabular-nums text-muted">{ballLabel(ball)}</span>
                </div>
                <div className="min-w-0">
                  <p className="break-words text-[0.9375rem] leading-snug text-ink">{commentaryDisplayText(line, ball)}</p>
                  {line.source === 'ai' ? (
                    <p className="mt-1.5">
                      <AiBadge />
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
          {items.length > visible.length ? (
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + MORE_ITEMS)}
              className="justify-self-start rounded-md border border-line-strong bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-surface-2"
            >
              Show more commentary
            </button>
          ) : null}
        </div>
      );
  }

  return (
    <section aria-labelledby="commentary-heading" className="grid gap-3">
      <SectionHeading id="commentary-heading">Commentary</SectionHeading>
      {body}
    </section>
  );
}
