'use client';

import {useEffect, useLayoutEffect, useState, useSyncExternalStore} from 'react';
import {
  defaultReaderSkinState,
  readReaderSkins,
  saveReaderSkinAppearance,
  subscribeReaderSkins,
  type ReaderSkin,
  type ReaderSkinState,
  type ShelfMotion,
} from '@/lib/reader-skins';

type SkinSnapshot = { accountId: string; value: ReaderSkinState };
let lastSnapshot: SkinSnapshot | undefined;
const workspaceAccountPrefix = 'transight:skin-account:';
const workspaceAccountEvent = 'transight:skin-account-changed';

function subscribeOfflineSkinAccount(notify: () => void) {
  const events = ['online', 'offline', 'storage', workspaceAccountEvent];
  for (const event of events) window.addEventListener(event, notify);
  return () => { for (const event of events) window.removeEventListener(event, notify); };
}

function rememberedAccount(workspaceOwner?: string) {
  if (!workspaceOwner || typeof window === 'undefined') return;
  if (navigator.onLine && location.pathname !== '/local') return;
  try { return localStorage.getItem(workspaceAccountPrefix + workspaceOwner) ?? undefined; } catch { return; }
}

export function useReaderSkinAppearance(accountId?: string, workspaceOwner?: string) {
  const offlineAccount = useSyncExternalStore(subscribeOfflineSkinAccount, () => rememberedAccount(workspaceOwner), () => undefined);
  const skinAccount = accountId ?? offlineAccount;
  const [snapshot, setSnapshot] = useState<SkinSnapshot | undefined>(() => lastSnapshot?.accountId === skinAccount ? lastSnapshot : undefined);
  const ready = !skinAccount || snapshot?.accountId === skinAccount;
  const value = snapshot?.accountId === skinAccount && snapshot ? snapshot.value : defaultReaderSkinState;

  useLayoutEffect(() => {
    if (!workspaceOwner || !accountId) return;
    const key = workspaceAccountPrefix + workspaceOwner;
    try { localStorage.setItem(key, accountId); } catch {/* Current session can still apply skins. */}
    const clear = (event: Event) => {
      const signedOut = (event as CustomEvent<{ ownerId?: string }>).detail?.ownerId;
      if (signedOut && signedOut !== accountId) return;
      if (lastSnapshot?.accountId === accountId) lastSnapshot = undefined;
      try { if (localStorage.getItem(key) === accountId) localStorage.removeItem(key); } catch {/* No cache. */}
      window.dispatchEvent(new Event(workspaceAccountEvent));
    };
    window.addEventListener('transight:account-cleared', clear);
    return () => window.removeEventListener('transight:account-cleared', clear);
  }, [accountId, workspaceOwner]);

  useEffect(() => {
    if (!skinAccount) return;
    let active = true;
    let revision = 0;
    const reload = async () => {
      const pending = ++revision;
      const value = await readReaderSkins(skinAccount).catch(() => defaultReaderSkinState);
      if (active && revision === pending) {
        lastSnapshot = { accountId: skinAccount, value };
        setSnapshot(lastSnapshot);
      }
    };
    const unsubscribe = subscribeReaderSkins(skinAccount, reload);
    void reload();
    return () => { active = false; unsubscribe(); };
  }, [skinAccount]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const imageUrl = value.image ? URL.createObjectURL(value.image) : null;
    root.dataset.appSkin = value.skin;
    if (imageUrl) {
      root.style.setProperty('--shelf-landscape-image', `url("${imageUrl}")`);
      root.dataset.shelfLandscape = '';
    }
    return () => {
      root.dataset.appSkin = 'ink-study';
      root.style.removeProperty('--shelf-landscape-image');
      delete root.dataset.shelfLandscape;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [value.skin, value.image]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.shelfMotion = value.shelfMotion;
    return () => { delete root.dataset.shelfMotion; };
  }, [value.shelfMotion]);

  const hasLandscape = Boolean(value.image);
  useEffect(() => {
    if (!hasLandscape) return;
    const root = document.documentElement;
    const updateVisibility = () => root.toggleAttribute('data-shelf-paused', document.hidden);
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      document.removeEventListener('visibilitychange', updateVisibility);
      root.removeAttribute('data-shelf-paused');
    };
  }, [hasLandscape]);

  return {
    ready,
    skin: value.skin,
    shelfMotion: value.shelfMotion,
    installed: value.installed,
    setSkin: (skin: ReaderSkin) => saveReaderSkinAppearance(skinAccount ?? '', { skin }),
    setShelfMotion: (shelfMotion: ShelfMotion) => saveReaderSkinAppearance(skinAccount ?? '', { shelfMotion }),
  };
}
