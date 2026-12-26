import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CommentaryFeed } from './CommentaryFeed.jsx';
import { initialCommentaryState } from './commentaryStore.js';
import { OverTimeline } from '../match-centre/components/OverTimeline.jsx';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

const bowl = createInningsBuilder();
const balls = [bowl({ runs: 1 }), bowl({ runs: 4 }), bowl({ runs: 0, wicket: { kind: 'bowled', playerOut: null } })]; // 0.1, 0.2, 0.3
const ready = (overrides) => ({ ...initialCommentaryState, status: 'ready', cycle: 1, ...overrides });
const line = (seq, source, text) => ({ seq, text, source, createdAt: 'x' });

describe('CommentaryFeed', () => {
  it('shows lines newest first, each with its ball', () => {
    const commentary = ready({ lines: { 1: line(1, 'template', 'One to long on.'), 2: line(2, 'ai', 'Rao drives for FOUR.'), 3: line(3, 'template', 'Bowled him!') } });
    render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    const items = within(screen.getByRole('list', { name: 'Commentary, newest first' })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Bowled him!'),
      expect.stringContaining('Rao drives for FOUR.'),
      expect.stringContaining('One to long on.'),
    ]);
    expect(items[0]).toHaveTextContent('0.3');
    expect(items[1]).toHaveTextContent('0.2');
  });

  it('labels AI lines and only AI lines', () => {
    const commentary = ready({ lines: { 1: line(1, 'template', 'One to long on.'), 2: line(2, 'ai', 'Rao drives for FOUR.') } });
    render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    const items = within(screen.getByRole('list', { name: 'Commentary, newest first' })).getAllByRole('listitem');
    expect(within(items[0]).getByText('AI-generated commentary')).toBeInTheDocument();
    expect(within(items[1]).queryByText('AI-generated commentary')).not.toBeInTheDocument();
  });

  it('never shows lines for balls that are not in the timeline', () => {
    const commentary = ready({ lines: { 2: line(2, 'template', 'In the timeline.'), 9: line(9, 'ai', 'Not here yet.'), 0: line(0, 'ai', 'Old cycle.') } });
    render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    expect(screen.getByText('In the timeline.')).toBeInTheDocument();
    expect(screen.queryByText('Not here yet.')).not.toBeInTheDocument();
    expect(screen.queryByText('Old cycle.')).not.toBeInTheDocument();
  });

  it('shows a pending note for a ball whose line is being written', () => {
    const commentary = ready({ lines: { 1: line(1, 'template', 'One.'), 2: line(2, 'template', 'Four.') }, pendingSeq: 3 });
    render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    expect(screen.getByText('Writing commentary for 0.3…')).toBeInTheDocument();
  });

  it('shows a loading skeleton, an empty state, and an error with a working retry', async () => {
    const { rerender } = render(<CommentaryFeed commentary={{ ...initialCommentaryState, status: 'loading' }} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    expect(screen.getByRole('status', { name: 'Loading commentary' })).toBeInTheDocument();

    rerender(<CommentaryFeed commentary={ready({})} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    expect(screen.getByText('No commentary yet')).toBeInTheDocument();

    const onRetry = vi.fn();
    rerender(<CommentaryFeed commentary={{ ...initialCommentaryState, status: 'error', error: { kind: 'network', message: "Can't reach the server." } }} balls={balls} liveFromSeq={Infinity} onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load commentary");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('is not a live region (the scorebug already announces each ball)', () => {
    const commentary = ready({ lines: { 1: line(1, 'ai', 'One.') } });
    const { container } = render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    expect(container.querySelector('[aria-live]')).toBeNull();
  });

  it('shows the first 10 lines and reveals more on request', async () => {
    const builder = createInningsBuilder();
    const many = Array.from({ length: 14 }, () => builder({ runs: 1 }));
    const lines = Object.fromEntries(many.map((ball) => [ball.seq, line(ball.seq, 'template', `Line ${ball.seq}.`)]));
    render(<CommentaryFeed commentary={ready({ lines })} balls={many} liveFromSeq={Infinity} onRetry={() => {}} />);
    const list = screen.getByRole('list', { name: 'Commentary, newest first' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    await userEvent.click(screen.getByRole('button', { name: 'Show more commentary' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(14);
  });
});

describe('OverTimeline with commentary', () => {
  it('shows a ball\'s commentary line, with the AI label, in the ball-by-ball list', async () => {
    const lines = { 2: line(2, 'ai', 'Rao drives for FOUR.') };
    render(<OverTimeline balls={balls} summary={makeSummary({ balls })} liveFromSeq={Infinity} commentaryBySeq={lines} />);
    await userEvent.click(screen.getByRole('button', { name: /Ball by ball/ }));
    expect(screen.getByText('Rao drives for FOUR.')).toBeInTheDocument();
    expect(screen.getByText('AI-generated commentary')).toBeInTheDocument();
    // Balls without a line keep the generated description.
    expect(screen.getAllByText(/B\. Bowler to A\. Batter/)).toHaveLength(2);
  });
});

// Regression: the over number appeared twice (chip label and template text).
describe('over number shown once', () => {
  it('shows a template line without its leading over number, next to the ball label', () => {
    const commentary = ready({ lines: { 2: line(2, 'template', '0.2 B. Bowler to A. Batter, FOUR. 5/0') } });
    render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    const [item] = within(screen.getByRole('list', { name: 'Commentary, newest first' })).getAllByRole('listitem');
    expect(item.querySelector('p')).toHaveTextContent(/^B\. Bowler to A\. Batter, FOUR\. 5\/0$/);
    // The over number is shown once, as the visible label under the chip.
    expect(within(item).getByText('0.2', { selector: 'span' })).toBeInTheDocument();
  });

  it('shows an AI line exactly as written', () => {
    const commentary = ready({ lines: { 2: line(2, 'ai', '0.2 Glorious drive, races away for four.') } });
    render(<CommentaryFeed commentary={commentary} balls={balls} liveFromSeq={Infinity} onRetry={() => {}} />);
    expect(screen.getByText('0.2 Glorious drive, races away for four.')).toBeInTheDocument();
  });

  it('does the same in the over\'s ball-by-ball list', async () => {
    const lines = { 2: line(2, 'template', '0.2 B. Bowler to A. Batter, FOUR. 5/0'), 3: line(3, 'ai', '0.3 Timber! Clean bowled.') };
    render(<OverTimeline balls={balls} summary={makeSummary({ balls })} liveFromSeq={Infinity} commentaryBySeq={lines} />);
    await userEvent.click(screen.getByRole('button', { name: /Ball by ball/ }));
    expect(screen.getByText('B. Bowler to A. Batter, FOUR. 5/0')).toBeInTheDocument();
    expect(screen.getByText('0.3 Timber! Clean bowled.')).toBeInTheDocument();
  });
});
