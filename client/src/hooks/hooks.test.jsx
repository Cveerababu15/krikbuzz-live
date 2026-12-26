import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMediaQuery } from './useMediaQuery.js';
import { useCountdown } from './useCountdown.js';
import { useOnConnectionLive } from './useOnConnectionLive.js';

function mockMatchMedia(initial) {
  const listeners = new Set();
  const state = { matches: initial };
  window.matchMedia = vi.fn(() => ({
    get matches() {
      return state.matches;
    },
    addEventListener: (_type, callback) => listeners.add(callback),
    removeEventListener: (_type, callback) => listeners.delete(callback),
  }));
  return {
    set(value) {
      state.matches = value;
      listeners.forEach((callback) => callback());
    },
  };
}

afterEach(() => {
  delete window.matchMedia;
  vi.useRealTimers();
});

describe('useMediaQuery', () => {
  it('follows the media query', () => {
    const media = mockMatchMedia(false);
    const { result } = renderHook(() => useMediaQuery('(min-width: 1024px)'));
    expect(result.current).toBe(false);
    act(() => media.set(true));
    expect(result.current).toBe(true);
  });

  it('reports false without matchMedia', () => {
    const { result } = renderHook(() => useMediaQuery('(min-width: 1024px)'));
    expect(result.current).toBe(false);
  });
});

describe('useCountdown', () => {
  it('counts whole seconds down to zero', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T10:00:00Z'));
    const until = Date.now() + 4200;
    const { result } = renderHook(() => useCountdown(until));
    expect(result.current).toBe(5);
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current).toBe(3);
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBe(0);
  });

  it('is zero without a deadline', () => {
    const { result } = renderHook(() => useCountdown(null));
    expect(result.current).toBe(0);
  });
});

describe('useOnConnectionLive', () => {
  it('fires on each transition to live, not while staying live', () => {
    const onLive = vi.fn();
    const { rerender } = renderHook(({ status }) => useOnConnectionLive(status, onLive), { initialProps: { status: 'connecting' } });
    expect(onLive).not.toHaveBeenCalled();
    rerender({ status: 'live' });
    rerender({ status: 'live' });
    expect(onLive).toHaveBeenCalledTimes(1);
    rerender({ status: 'reconnecting' });
    rerender({ status: 'live' });
    expect(onLive).toHaveBeenCalledTimes(2);
  });

  it('does nothing while disabled', () => {
    const onLive = vi.fn();
    const { rerender } = renderHook(({ status }) => useOnConnectionLive(status, onLive, false), { initialProps: { status: 'connecting' } });
    rerender({ status: 'live' });
    expect(onLive).not.toHaveBeenCalled();
  });
});
