'use client';

import {useSyncExternalStore} from 'react';

export type AvailableReaderUpdate = {
  version: string;
  download: string;
  notes?: string;
};

type UpdateStoreState = {
  available: AvailableReaderUpdate | null;
  bannerDismissed: boolean;
};

const DISMISSED_VERSION_KEY = 'daguan:update-banner-dismissed-version';

let state: UpdateStoreState = {
  available: null,
  bannerDismissed: false,
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function readDismissedVersion(): string {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY) || '';
  } catch {
    return '';
  }
}

export function setAvailableReaderUpdate(update: AvailableReaderUpdate | null) {
  const dismissedVersion = readDismissedVersion();
  const nextDismissed = update ? dismissedVersion === update.version : false;
  if (
    state.available?.version === update?.version &&
    state.available?.download === update?.download &&
    state.bannerDismissed === nextDismissed
  ) {
    return;
  }
  state = {
    available: update,
    bannerDismissed: nextDismissed,
  };
  emit();
}

export function dismissReaderUpdateBanner() {
  if (!state.available) return;
  try {
    localStorage.setItem(DISMISSED_VERSION_KEY, state.available.version);
  } catch {}
  state = {
    ...state,
    bannerDismissed: true,
  };
  emit();
}

export function subscribeReaderUpdateState(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getReaderUpdateState(): UpdateStoreState {
  return state;
}

export function useReaderUpdateState(): UpdateStoreState {
  return useSyncExternalStore(subscribeReaderUpdateState, getReaderUpdateState, getReaderUpdateState);
}

export function triggerReaderUpdateDownload(download: string) {
  if (typeof window === 'undefined') return;
  const handled = !window.dispatchEvent(
    new CustomEvent('transight:open-update-download', {
      detail: {download},
      cancelable: true,
    })
  );
  if (!handled) {
    window.open(download, '_blank', 'noopener,noreferrer');
  }
}
