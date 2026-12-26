import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PredictionPanel } from './PredictionPanel.jsx';
import { MyPredictions } from './MyPredictions.jsx';
import { createInningsBuilder, makeSummary } from '../../test/ballFactory.js';

function hookState(overrides = {}) {
  return {
    mine: { status: 'ready', error: null, cycle: 1, predictions: [] },
    submitState: { submitting: false, error: null, lastSubmitted: null },
    submit: vi.fn(async () => true),
    refresh: vi.fn(),
    ...overrides,
  };
}

describe('PredictionPanel', () => {
  const bowl = createInningsBuilder();
  const balls = Array.from({ length: 8 }, () => bowl()); // over 1 in progress

  it('offers the next three open overs and the three buckets as radio buttons', () => {
    render(<PredictionPanel summary={makeSummary({ balls })} balls={balls} predictions={hookState()} />);
    const overs = within(screen.getByRole('group', { name: 'Over' })).getAllByRole('radio');
    expect(overs.map((radio) => radio.closest('label').textContent)).toEqual(['Over 3Next', 'Over 4', 'Over 5']);
    expect(overs[0]).toBeChecked();
    expect(within(screen.getByRole('group', { name: 'Runs in over 3' })).getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Predict over 3' })).toBeDisabled();
  });

  it('submits the chosen over and bucket (0-based over)', async () => {
    const predictions = hookState();
    render(<PredictionPanel summary={makeSummary({ balls })} balls={balls} predictions={predictions} />);
    await userEvent.click(screen.getByRole('radio', { name: /Over 4/ }));
    await userEvent.click(screen.getByRole('radio', { name: /11\+/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Predict over 4' }));
    expect(predictions.submit).toHaveBeenCalledWith({ innings: 1, over: 3, bucket: '11+' });
  });

  it('shows an existing pick instead of the buckets', () => {
    const predictions = hookState({ mine: { status: 'ready', error: null, cycle: 1, predictions: [{ id: 'p', cycle: 1, innings: 1, over: 2, bucket: '0-5', status: 'pending' }] } });
    render(<PredictionPanel summary={makeSummary({ balls })} balls={balls} predictions={predictions} />);
    expect(screen.getByRole('status')).toHaveTextContent('Your pick for over 3: 0–5 runs.');
    expect(screen.queryByRole('button', { name: /Predict/ })).not.toBeInTheDocument();
  });

  it('locks the over a fan is predicting when it starts, and moves to the next open over', async () => {
    const builder = createInningsBuilder();
    const start = Array.from({ length: 8 }, () => builder()); // over 1 in progress; next open over is 2 ("Over 3")
    const predictions = hookState();
    const { rerender } = render(<PredictionPanel summary={makeSummary({ balls: start })} balls={start} predictions={predictions} />);
    // The fan picks a bucket for the default "next" over without clicking the over.
    await userEvent.click(screen.getByRole('radio', { name: /6–10/ }));
    const more = [...start];
    while (more[more.length - 1].over < 2) more.push(builder());
    rerender(<PredictionPanel summary={makeSummary({ balls: more })} balls={more} predictions={predictions} />);
    expect(screen.getByRole('status')).toHaveTextContent("Over 3 has started, so it's closed. Showing over 4 instead.");
    expect(screen.getByRole('radio', { name: /Over 4/ })).toBeChecked();
  });

  it('shows the server\'s reason when a prediction is refused', () => {
    const predictions = hookState({ submitState: { submitting: false, error: { kind: 'closed', message: 'That over has already started, so predictions for it are closed.', over: 2 }, lastSubmitted: null } });
    render(<PredictionPanel summary={makeSummary({ balls })} balls={balls} predictions={predictions} />);
    expect(screen.getByRole('alert')).toHaveTextContent('That over has already started');
  });

  it('explains why predictions are closed', () => {
    render(<PredictionPanel summary={makeSummary({ status: 'completed' })} balls={[]} predictions={hookState()} />);
    expect(screen.getByText(/This match has finished/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});

describe('MyPredictions', () => {
  it('shows pending, scored and void results with points and actual runs', () => {
    const predictions = [
      { id: 'a', innings: 1, over: 0, bucket: '6-10', status: 'scored', points: 10, actualRuns: 8, actualBucket: '6-10' },
      { id: 'b', innings: 1, over: 1, bucket: '0-5', status: 'scored', points: 3, actualRuns: 7, actualBucket: '6-10' },
      { id: 'c', innings: 1, over: 2, bucket: '11+', status: 'pending', points: 0, actualRuns: null, actualBucket: null },
      { id: 'd', innings: 1, over: 19, bucket: '0-5', status: 'void', points: 0, actualRuns: null, actualBucket: null },
    ];
    render(<MyPredictions mine={{ status: 'ready', error: null, cycle: 1, predictions }} onRetry={() => {}} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Over 1: 6–10');
    expect(items[0]).toHaveTextContent('8 runs (6–10)');
    expect(items[0]).toHaveTextContent('+10');
    expect(items[2]).toHaveTextContent('Pending');
    expect(items[3]).toHaveTextContent('Void');
    expect(screen.getByText('13 pts this playthrough')).toBeInTheDocument();
  });

  it('shows loading, empty and error states', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<MyPredictions mine={{ status: 'loading', predictions: [] }} onRetry={onRetry} />);
    expect(screen.getByRole('status', { name: 'Loading your predictions' })).toBeInTheDocument();
    rerender(<MyPredictions mine={{ status: 'ready', predictions: [] }} onRetry={onRetry} />);
    expect(screen.getByText('No predictions yet')).toBeInTheDocument();
    rerender(<MyPredictions mine={{ status: 'error', error: { message: 'offline' }, predictions: [] }} onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
