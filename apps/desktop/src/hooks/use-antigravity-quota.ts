import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import * as api from '../lib/api';
import type { AntigravityQuotaResponse } from '../lib/types';

function readSnapshot(key: string): AntigravityQuotaResponse | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as AntigravityQuotaResponse;
    return snapshot?.ok && Number.isFinite(snapshot.cachedAt) && Array.isArray(snapshot.models)
      ? snapshot
      : null;
  } catch {
    return null;
  }
}

function saveSnapshot(key: string, response: AntigravityQuotaResponse) {
  if (!response.ok || !(response.models.length || response.groups?.length)) return;
  try {
    window.localStorage.setItem(key, JSON.stringify({ ...response, cachedAt: Date.now() }));
  } catch {
    // Live quota can still be shown when local storage is unavailable.
  }
}

export function useAntigravityQuota(configuredPort?: number | null, enabled = true) {
  const cacheKey = `lamdock:antigravity-quota:v1:${configuredPort ?? 'auto'}`;
  const [quota, setQuota] = useState<AntigravityQuotaResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef<{ cancelled: boolean } | null>(null);
  const switching = useRef(false);

  const cancelLoad = useCallback(() => {
    if (inFlight.current) inFlight.current.cancelled = true;
    inFlight.current = null;
  }, []);

  const load = useCallback(
    async (forceRefresh = false) => {
      if (!enabled || !api.inTauri() || inFlight.current || switching.current) return;
      const request = { cancelled: false };
      inFlight.current = request;
      try {
        if (forceRefresh) setRefreshing(true);
        const response = await api.getAntigravityQuota();
        if (request.cancelled || !response) return;
        setQuota(response);
        saveSnapshot(cacheKey, response);
      } catch (error) {
        if (request.cancelled) return;
        console.error('Failed to load Antigravity quota:', error);
        setQuota({
          ok: false,
          models: [],
          error: error instanceof Error ? error.message : 'Could not read Antigravity quota.',
        });
      } finally {
        if (inFlight.current === request) {
          inFlight.current = null;
          setRefreshing(false);
        }
      }
    },
    [cacheKey, enabled],
  );

  const beginAccountSwitch = useCallback(() => {
    if (switching.current) return;
    switching.current = true;
    cancelLoad();
    setQuota(null);
    setRefreshing(false);
    try {
      window.localStorage.removeItem(cacheKey);
    } catch {
      // Live quota works without local storage.
    }
  }, [cacheKey, cancelLoad]);

  const finishAccountSwitch = useCallback(() => {
    if (!switching.current) return;
    switching.current = false;
    void load(true);
  }, [load]);

  useEffect(() => {
    if (!enabled || !api.inTauri()) return;
    let active = true;
    const subscription = listen<boolean>('antigravity-account-switch', ({ payload }) => {
      if (!active) return;
      if (payload) beginAccountSwitch();
      else finishAccountSwitch();
    }).catch((error) => {
      console.error('Failed to listen for Antigravity account switches:', error);
      return undefined;
    });
    return () => {
      active = false;
      void subscription.then((dispose) => dispose?.());
    };
  }, [enabled, beginAccountSwitch, finishAccountSwitch]);

  useEffect(() => {
    const snapshot = enabled && api.inTauri() && !switching.current ? readSnapshot(cacheKey) : null;
    setQuota(snapshot);
    setRefreshing(false);
    if (!enabled) return;
    void load(snapshot !== null);
    const timer = window.setInterval(() => {
      void load(true);
    }, 2 * 60_000);
    return () => {
      window.clearInterval(timer);
      cancelLoad();
    };
  }, [cacheKey, cancelLoad, load, enabled]);

  return { quota, refreshing, load, beginAccountSwitch, finishAccountSwitch };
}
