import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Scorebug } from './Scorebug.jsx';
import { ScorecardView } from './ScorecardView.jsx';
import { ConnectionStatus } from './ConnectionStatus.jsx';
import { BallChip } from './BallChip.jsx';
import { OverTimeline } from './OverTimeline.jsx';
import { deriveScorecard } from '../scorecard.js';
import { createInningsBuilder, makeSummary } from '../../../test/ballFactory.js';

const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
const chaseSummary = makeSummary({
  currentInnings: 2,
  target: 169,
  requiredRunRate: 9.22,
  lastSeq: 300,
  innings: [
    { battingTeam: 'Mumbai Mavericks', bowlingTeam: 'Chennai Chargers', runs: 168, wickets: 6, overs: '20.0', runRate: 8.4, extras, isComplete: true },
    { battingTeam: 'Chennai Chargers', bowlingTeam: 'Mumbai Mavericks', runs: 43, wickets: 2, overs: '6.2', runRate: 6.79, extras: { ...extras, wides: 2 }, isComplete: false },
  ],
});

describe('Scorebug', () => {
  it('shows both teams, the batting side, the chase equation and the required rate', () => {
    render(<Scorebug summary={chaseSummary} />);
    const bug = screen.getByRole('region', { name: 'Scoreboard' });
    expect(within(bug).getByText('168/6')).toBeInTheDocument();
    expect(within(bug).getByText('43/2')).toBeInTheDocument();
    expect(within(bug).getByText('Batting')).toBeInTheDocument();
    expect(bug).toHaveTextContent('Chennai Chargers need 126 runs from 82 balls');
    expect(within(bug).getByText('9.22')).toBeInTheDocument();
    expect(within(bug).getByText('169')).toBeInTheDocument();
  });

  it('never shows a striker or non-striker', () => {
    render(<Scorebug summary={chaseSummary} />);
    expect(screen.queryByText(/striker/i)).not.toBeInTheDocument();
    expect(screen.queryByText('*')).not.toBeInTheDocument();
  });

  it('shows the result and no batting marker once completed', () => {
    render(<Scorebug summary={{ ...chaseSummary, status: 'completed', result: 'Mumbai Mavericks won by 20 runs' }} />);
    expect(screen.getByText('Mumbai Mavericks won by 20 runs')).toBeInTheDocument();
    expect(screen.queryByText('Batting')).not.toBeInTheDocument();
  });

  it('lists this over and announces the latest live ball', () => {
    const bowl = createInningsBuilder({ innings: 2, startSeq: 299 });
    const thisOver = [bowl({ runs: 1 }), bowl({ runs: 6 })];
    render(<Scorebug summary={chaseSummary} thisOver={thisOver} latestLiveBall={thisOver[1]} liveFromSeq={299} />);
    const over = screen.getByRole('list', { name: 'This over' });
    expect(within(over).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(/SIX\. Chennai Chargers 43 for 2 after 6.2 overs\./)).toBeInTheDocument();
  });
});

describe('BallChip', () => {
  it('gives every chip a full text description', () => {
    const bowl = createInningsBuilder();
    render(<BallChip ball={bowl({ wicket: { kind: 'lbw', playerOut: 'K. Rao' } })} />);
    expect(screen.getByText('0.1: OUT, K. Rao (LBW)')).toBeInTheDocument();
  });
});

describe('ScorecardView', () => {
  function scorecardFor(tamper) {
    const bowl = createInningsBuilder();
    const balls = [bowl({ runs: 4, batter: 'Rao', bowler: 'Nair' }), bowl({ runs: 1, batter: 'Rao', bowler: 'Nair' })];
    const summary = makeSummary({ balls });
    const served = tamper ? { ...summary, innings: [{ ...summary.innings[0], runs: 99 }] } : summary;
    return deriveScorecard(served, balls);
  }

  it('shows batting and bowling tables when the ball log matches the totals', () => {
    render(<ScorecardView scorecard={scorecardFor(false)} currentInnings={1} onReload={() => {}} />);
    expect(screen.getByRole('table', { name: 'Batting' })).toHaveTextContent('Rao');
    expect(screen.getByRole('table', { name: 'Bowling' })).toHaveTextContent('Nair');
  });

  it('hides player figures and explains why when the totals disagree', async () => {
    let reloaded = false;
    render(<ScorecardView scorecard={scorecardFor(true)} currentInnings={1} onReload={() => { reloaded = true; }} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('Player figures are hidden for this innings.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reload match data' }));
    expect(reloaded).toBe(true);
  });
});

describe('ConnectionStatus', () => {
  it.each([
    [{ status: 'connecting' }, 'Connecting…'],
    [{ status: 'live' }, 'Live updates on'],
    [{ status: 'offline' }, 'Offline: waiting for network'],
    [{ status: 'error', reason: 'notFound' }, 'Live updates unavailable'],
  ])('labels %o as "%s"', (connection, label) => {
    render(<ConnectionStatus connection={connection} />);
    expect(screen.getByText(label, { selector: 'span.truncate' })).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(label);
  });

  it('counts down to the next retry and offers to retry now', async () => {
    let retried = false;
    render(<ConnectionStatus connection={{ status: 'reconnecting', retryAt: Date.now() + 4200 }} onRetry={() => { retried = true; }} />);
    expect(screen.getByText('Reconnecting in 5s')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(retried).toBe(true);
  });
});

// Regression tests from the PR #8 review.
describe('review fixes', () => {
  it('does not say "need 0 runs" once the target is reached but before the summary refresh', () => {
    const reached = {
      ...chaseSummary,
      innings: [chaseSummary.innings[0], { ...chaseSummary.innings[1], runs: 170, overs: '15.1' }],
      requiredRunRate: 0,
    };
    render(<Scorebug summary={reached} />);
    expect(screen.queryByText(/need/)).not.toBeInTheDocument();
  });

  it('announces connection changes without reading out every countdown second', () => {
    const { rerender } = render(<ConnectionStatus connection={{ status: 'reconnecting', retryAt: Date.now() + 4200 }} />);
    const announcement = document.querySelector('[aria-live="polite"]');
    expect(announcement.textContent).toBe('Reconnecting');
    rerender(<ConnectionStatus connection={{ status: 'reconnecting', retryAt: Date.now() + 2200 }} />);
    expect(announcement.textContent).toBe('Reconnecting');
    expect(screen.getByText('Reconnecting in 3s')).toBeInTheDocument();
    rerender(<ConnectionStatus connection={{ status: 'live' }} />);
    expect(announcement.textContent).toBe('Live updates on');
    // The visible pill is hidden from screen readers so the state isn't read twice.
    expect(screen.getByText('Live updates on', { selector: 'span.truncate' }).closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('only points aria-controls at the ball list while it is shown', async () => {
    const bowl = createInningsBuilder();
    const balls = [bowl({ runs: 1 }), bowl({ runs: 4 })];
    render(<OverTimeline balls={balls} summary={makeSummary({ balls })} liveFromSeq={Infinity} />);
    const toggle = screen.getByRole('button', { name: /Ball by ball/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');
    await userEvent.click(toggle);
    const controlled = toggle.getAttribute('aria-controls');
    expect(document.getElementById(controlled)).not.toBeNull();
  });
});
