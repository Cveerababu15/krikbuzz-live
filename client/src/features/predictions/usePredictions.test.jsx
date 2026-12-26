import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors.js';

const api = vi.hoisted(() => ({ getMyPredictions: vi.fn(), submitPrediction: vi.fn() }));
vi.mock('../../api/predictions.js', () => api);
const { usePredictions } = await import('./usePredictions.js');

const prediction = (over, overrides = {}) => ({ id: `p${over}`, matchId: 'demo', cycle: 1, innings: 1, over, bucket: '6-10', status: 'pending', points: 0, actualRuns: null, actualBucket: null, createdAt: 'x', scoredAt: null, ...overrides });
const mine = (predictions) => ({ matchId: 'demo', cycle: 1, predictions });

function renderPredictions(props = {}) {
  return renderHook((overrides) => usePredictions({ matchId: 'demo', enabled: true, connectionStatus: 'connecting', completionKey: 'k0', cycle: 1, refreshMs: 30, retryMs: 90, ...props, ...overrides }), { initialProps: {} });
}

beforeEach(() => {
  api.getMyPredictions.mockReset();
  api.submitPrediction.mockReset();
});

describe('usePredictions', () => {
  it('loads the fan\'s predictions', async () => {
    api.getMyPredictions.mockResolvedValue(mine([prediction(2)]));
    const { result } = renderPredictions();
    await waitFor(() => expect(result.current.mine.status).toBe('ready'));
    expect(result.current.mine.predictions).toHaveLength(1);
  });

  it('does nothing when not enabled (signed out or admin)', async () => {
    renderPredictions({ enabled: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.getMyPredictions).not.toHaveBeenCalled();
  });

  it('submits and adds the new prediction in order', async () => {
    api.getMyPredictions.mockResolvedValue(mine([prediction(4)]));
    api.submitPrediction.mockResolvedValue(prediction(2, { bucket: '11+' }));
    const { result } = renderPredictions();
    await waitFor(() => expect(result.current.mine.status).toBe('ready'));
    await act(() => result.current.submit({ innings: 1, over: 2, bucket: '11+' }));
    expect(api.submitPrediction).toHaveBeenCalledWith('demo', { innings: 1, over: 2, bucket: '11+' });
    expect(result.current.mine.predictions.map((item) => item.over)).toEqual([2, 4]);
    expect(result.current.submitState.lastSubmitted).toMatchObject({ over: 2 });
  });

  it.each([
    ['Prediction already submitted for this over', 'duplicate'],
    ['Predictions for this over are closed', 'closed'],
  ])('on 409 "%s" shows why and refetches the real state', async (message, kind) => {
    api.getMyPredictions.mockResolvedValueOnce(mine([])).mockResolvedValueOnce(mine([prediction(3, { bucket: '0-5' })]));
    api.submitPrediction.mockRejectedValue(new ApiError({ kind: 'http', status: 409, message }));
    const { result } = renderPredictions();
    await waitFor(() => expect(result.current.mine.status).toBe('ready'));
    await act(() => result.current.submit({ innings: 1, over: 3, bucket: '6-10' }));
    expect(result.current.submitState.error).toMatchObject({ kind, over: 3 });
    await waitFor(() => expect(result.current.mine.predictions).toHaveLength(1));
    expect(api.getMyPredictions).toHaveBeenCalledTimes(2);
  });

  it('refetches after an over completes, and retries once if an overdue prediction is still pending', async () => {
    api.getMyPredictions
      .mockResolvedValueOnce(mine([prediction(0)]))
      .mockResolvedValueOnce(mine([prediction(0)])) // settlement not done yet
      .mockResolvedValueOnce(mine([prediction(0, { status: 'scored', points: 10, actualRuns: 8, actualBucket: '6-10' })]));
    const { result, rerender } = renderPredictions({ hasOverduePending: (item) => item.status === 'pending' && item.over === 0 });
    await waitFor(() => expect(result.current.mine.status).toBe('ready'));
    rerender({ completionKey: 'k1' });
    await waitFor(() => expect(result.current.mine.predictions[0].status).toBe('scored'));
    expect(api.getMyPredictions).toHaveBeenCalledTimes(3);
  });

  it('does not retry when nothing is overdue', async () => {
    api.getMyPredictions.mockResolvedValue(mine([prediction(5)]));
    const { result, rerender } = renderPredictions({ hasOverduePending: () => false });
    await waitFor(() => expect(result.current.mine.status).toBe('ready'));
    rerender({ completionKey: 'k1' });
    await waitFor(() => expect(api.getMyPredictions).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(api.getMyPredictions).toHaveBeenCalledTimes(2);
  });

  it('refetches when the live connection comes up', async () => {
    api.getMyPredictions.mockResolvedValue(mine([]));
    const { result, rerender } = renderPredictions();
    await waitFor(() => expect(result.current.mine.status).toBe('ready'));
    rerender({ connectionStatus: 'live' });
    await waitFor(() => expect(api.getMyPredictions).toHaveBeenCalledTimes(2));
  });

  it('reloads for a new cycle', async () => {
    api.getMyPredictions.mockResolvedValueOnce(mine([prediction(1)])).mockResolvedValueOnce({ matchId: 'demo', cycle: 2, predictions: [] });
    const { result, rerender } = renderPredictions();
    await waitFor(() => expect(result.current.mine.predictions).toHaveLength(1));
    rerender({ cycle: 2 });
    await waitFor(() => expect(result.current.mine.cycle).toBe(2));
    expect(result.current.mine.predictions).toEqual([]);
  });

  it('shows an error when the first load fails, then recovers on refresh', async () => {
    api.getMyPredictions.mockRejectedValueOnce(new ApiError({ kind: 'network', message: 'offline' })).mockResolvedValueOnce(mine([]));
    const { result } = renderPredictions();
    await waitFor(() => expect(result.current.mine.status).toBe('error'));
    await act(() => result.current.refresh());
    expect(result.current.mine.status).toBe('ready');
  });
});
