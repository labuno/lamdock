import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listen, type EventCallback } from '@tauri-apps/api/event';
import * as api from '../lib/api';
import type { AntigravityQuotaResponse } from '../lib/types';
import { useAntigravityQuota } from './use-antigravity-quota';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

vi.mock('../lib/api', () => ({
  inTauri: vi.fn(() => true),
  getAntigravityPort: vi.fn(),
  getAntigravityQuota: vi.fn(),
}));
const online: AntigravityQuotaResponse = { ok: true, models: [] };
const offline: AntigravityQuotaResponse = { ok: false, models: [], error: 'offline' };

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.mocked(api.inTauri).mockReturnValue(true);
  vi.mocked(api.getAntigravityPort).mockResolvedValue(null);
  vi.mocked(api.getAntigravityQuota).mockResolvedValue(online);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const flush = () =>
  act(async () => {
    await Promise.resolve();
  });
const tick = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });

it('automatically loads and refreshes when no manual port is configured', async () => {
  const { result } = renderHook(() => useAntigravityQuota(null));
  await flush();
  expect(result.current.quota).toEqual(online);
  await act(() => result.current.load(true));
  await tick();
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(3);
  expect(result.current.refreshing).toBe(false);
});

it('reloads when switching between manual and automatic port selection', async () => {
  const { result, rerender } = renderHook(({ port }) => useAntigravityQuota(port), {
    initialProps: { port: null as number | null },
  });
  await flush();
  rerender({ port: 5001 });
  await flush();
  rerender({ port: null });
  await flush();
  expect(result.current.quota).toEqual(online);
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(3);
});

it('automatically refreshes tray data while the main window is absent', async () => {
  const { result } = renderHook(() => useAntigravityQuota());
  await flush();
  await tick();
  expect(result.current.quota).toEqual(online);
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(2);
});

it('retries configured offline and rejected queries on the next normal interval', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(api.getAntigravityQuota)
    .mockResolvedValueOnce(offline)
    .mockRejectedValueOnce(new Error('unavailable'));
  const { result } = renderHook(() => useAntigravityQuota(5001));
  await flush();
  expect(result.current.quota).toEqual(offline);
  await tick();
  expect(result.current.refreshing).toBe(false);
  await tick();
  expect(result.current.quota).toEqual(online);
});

it('deduplicates requests and ignores responses from an older configuration', async () => {
  let resolve!: (value: AntigravityQuotaResponse) => void;
  vi.mocked(api.getAntigravityQuota).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const { result, rerender, unmount } = renderHook(({ port }) => useAntigravityQuota(port), {
    initialProps: { port: 5001 as number | null },
  });
  await act(() => result.current.load(true));
  await tick();
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(1);
  vi.mocked(api.getAntigravityQuota).mockResolvedValue(offline);
  rerender({ port: null });
  await act(async () => {
    resolve(online);
  });
  expect(result.current.quota).toEqual(offline);
  expect(result.current.refreshing).toBe(false);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps request ownership per mounted window and releases timers on unmount', async () => {
  const first = renderHook(() => useAntigravityQuota(5001));
  const second = renderHook(() => useAntigravityQuota(5001));
  await flush();
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(2);
  first.unmount();
  await tick();
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(3);
  expect(second.result.current.quota).toEqual(online);
  second.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('skips native calls in browser previews', async () => {
  vi.mocked(api.inTauri).mockReturnValue(false);
  renderHook(() => useAntigravityQuota(5001));
  await tick();
  expect(api.getAntigravityQuota).not.toHaveBeenCalled();
  expect(api.getAntigravityPort).not.toHaveBeenCalled();
});

it('waits for loaded app settings before the first native query', async () => {
  const { rerender } = renderHook(({ ready }) => useAntigravityQuota(null, ready), {
    initialProps: { ready: false },
  });
  await tick();
  expect(api.getAntigravityQuota).not.toHaveBeenCalled();
  rerender({ ready: true });
  await flush();
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(1);
});

it('receives the completed native result after a configuration change during refresh', async () => {
  let first!: (v: AntigravityQuotaResponse) => void;
  let joined!: (v: AntigravityQuotaResponse) => void;
  vi.mocked(api.getAntigravityQuota)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        first = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        joined = resolve;
      }),
    );
  const { result, rerender } = renderHook(({ port }) => useAntigravityQuota(port), {
    initialProps: { port: 5001 as number | null },
  });
  await flush();
  rerender({ port: null });
  await flush();
  expect(result.current.quota).toBeNull();
  await act(async () => {
    first(offline);
    joined(online);
  });
  expect(result.current.quota).toEqual(online);
  expect(result.current.refreshing).toBe(false);
});


it('shows the last successful snapshot immediately while a new window refreshes', async () => {
  const snapshot = { ok: true, models: [{ label: 'Gemini', remainingFraction: 0.8 }] };
  vi.mocked(api.getAntigravityQuota).mockResolvedValueOnce(snapshot);
  const first = renderHook(() => useAntigravityQuota(null));
  await flush();
  first.unmount();

  let complete!: (response: AntigravityQuotaResponse) => void;
  vi.mocked(api.getAntigravityQuota).mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  const next = renderHook(() => useAntigravityQuota(null));
  expect(next.result.current.quota).toMatchObject({ ...snapshot, cachedAt: expect.any(Number) });
  expect(next.result.current.refreshing).toBe(true);
  await act(async () => {
    complete(online);
  });
  expect(next.result.current.quota).toEqual(online);
  expect(next.result.current.refreshing).toBe(false);
});

it('does not use the last snapshot when the configured port changes', async () => {
  const snapshot = { ok: true, models: [{ label: 'Gemini', remainingFraction: 0.8 }] };
  vi.mocked(api.getAntigravityQuota).mockResolvedValueOnce(snapshot);
  const first = renderHook(() => useAntigravityQuota(5001));
  await flush();
  first.unmount();

  vi.mocked(api.getAntigravityQuota).mockReturnValueOnce(new Promise(() => {}));
  const next = renderHook(() => useAntigravityQuota(5002));
  expect(next.result.current.quota).toBeNull();
});

it('leaves the startup loading state if the native request rejects', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(api.getAntigravityQuota).mockRejectedValueOnce(new Error('unavailable'));
  const { result } = renderHook(() => useAntigravityQuota());
  await flush();
  expect(result.current.quota).toMatchObject({ ok: false, error: 'unavailable' });
  expect(result.current.refreshing).toBe(false);
});


it('discards a pre-switch response and reloads after a shared account switch', async () => {
  let event!: EventCallback<boolean>;
  vi.mocked(listen).mockImplementation(async (_, handler) => {
    event = handler as EventCallback<boolean>;
    return () => {};
  });
  let old!: (value: AntigravityQuotaResponse) => void;
  vi.mocked(api.getAntigravityQuota)
    .mockReturnValueOnce(new Promise((resolve) => { old = resolve; }))
    .mockResolvedValueOnce(offline);
  const { result } = renderHook(() => useAntigravityQuota(null));
  await flush();
  await act(async () => event({ event: 'antigravity-account-switch', id: 1, payload: true }));
  await act(async () => old(online));
  expect(result.current.quota).toBeNull();
  await tick();
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(1);
  await act(async () => event({ event: 'antigravity-account-switch', id: 2, payload: false }));
  expect(result.current.quota).toEqual(offline);
  expect(api.getAntigravityQuota).toHaveBeenCalledTimes(2);
});
