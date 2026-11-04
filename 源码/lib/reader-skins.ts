export const paidReaderSkins = ['jiangnan-mist', 'qinglv-mountains'] as const;
export type PaidReaderSkin = typeof paidReaderSkins[number];
export type ReaderSkin = 'ink-study' | PaidReaderSkin;
export type ShelfMotion = 'auto' | 'on' | 'off';

type SkinAsset = { version: 1; image: Blob };
type SkinAppearance = { skin: ReaderSkin; shelfMotion: ShelfMotion };
export type ReaderSkinState = SkinAppearance & {
  installed: PaidReaderSkin[];
  image: Blob | null;
};

export const defaultReaderSkinState: ReaderSkinState = {
  skin: 'ink-study', shelfMotion: 'auto', installed: [], image: null,
};

const databaseName = 'transight-reader-skins';
const changeEvent = 'transight:reader-skins-changed';
const storageSignal = 'transight:reader-skins-signal';
const maxAssetBytes = 4 * 1024 * 1024;

function isPaidSkin(skin: unknown): skin is PaidReaderSkin {
  return paidReaderSkins.some(value => value === skin);
}

function normalizeAppearance(value?: Partial<SkinAppearance>): SkinAppearance {
  return {
    skin: isPaidSkin(value?.skin) ? value.skin : 'ink-study',
    shelfMotion: value?.shelfMotion === 'on' || value?.shelfMotion === 'off' ? value.shelfMotion : 'auto',
  };
}

function assetKey(accountId: string, skin: PaidReaderSkin) {
  return [accountId, skin];
}

function openSkinDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('assets');
      request.result.createObjectStore('appearance');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function commit(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('本机外观保存未完成。'));
  });
}

function announce(accountId: string) {
  window.dispatchEvent(new CustomEvent(changeEvent, { detail: accountId }));
  // Other tabs reload their own account snapshot. The signal contains no assets or preferences.
  try { localStorage.setItem(storageSignal, crypto.randomUUID()); } catch {/* Current tab still updates. */}
}

export function subscribeReaderSkins(accountId: string, onChange: () => void) {
  const changed = (event: Event) => {
    if ((event as CustomEvent<string>).detail === accountId) onChange();
  };
  const storage = (event: StorageEvent) => { if (event.key === storageSignal) onChange(); };
  window.addEventListener(changeEvent, changed);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(changeEvent, changed);
    window.removeEventListener('storage', storage);
  };
}

function validAsset(value: unknown): value is SkinAsset {
  const asset = value as SkinAsset | undefined;
  return asset?.version === 1 && asset.image instanceof Blob && asset.image.type === 'image/webp' && asset.image.size > 12 && asset.image.size <= maxAssetBytes;
}

async function validateImage(image: Blob) {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(image);
      bitmap.close();
    } else {
      const url = URL.createObjectURL(image);
      try {
        const preview = new Image();
        preview.src = url;
        await preview.decode();
      } finally { URL.revokeObjectURL(url); }
    }
  } catch { throw new Error('皮肤文件无法打开，请重新下载。'); }
}

export async function readReaderSkins(accountId: string): Promise<ReaderSkinState> {
  if (!accountId) return defaultReaderSkinState;
  const db = await openSkinDatabase();
  try {
    const transaction = db.transaction(['assets', 'appearance'], 'readonly');
    const store = transaction.objectStore('assets');
    const [appearance, assets] = await Promise.all([
      requestValue(transaction.objectStore('appearance').get(accountId)),
      Promise.all(paidReaderSkins.map(skin => requestValue(store.get(assetKey(accountId, skin))))),
    ]);
    const preferred = normalizeAppearance(appearance);
    const installed = paidReaderSkins.filter((_, index) => validAsset(assets[index]));
    const selected = isPaidSkin(preferred.skin) ? assets[paidReaderSkins.indexOf(preferred.skin)] : null;
    if (validAsset(selected)) return { ...preferred, installed, image: selected.image };
    return { ...preferred, skin: 'ink-study', installed, image: null };
  } finally { db.close(); }
}

export async function isReaderSkinInstalled(accountId: string, skin: PaidReaderSkin) {
  if (!accountId) return false;
  const db = await openSkinDatabase();
  try {
    return validAsset(await requestValue(db.transaction('assets').objectStore('assets').get(assetKey(accountId, skin))));
  } finally { db.close(); }
}

export async function installReaderSkin(accountId: string, skin: PaidReaderSkin, image: Blob) {
  if (!accountId || !isPaidSkin(skin)) throw new Error('无法识别此皮肤。');
  const asset = { version: 1, image } as const;
  if (!validAsset(asset)) throw new Error('皮肤文件无效，请重新下载。');
  const signature = new Uint8Array(await image.slice(0, 12).arrayBuffer());
  const tag = String.fromCharCode(...signature);
  if (!tag.startsWith('RIFF') || !tag.endsWith('WEBP')) throw new Error('皮肤文件无效，请重新下载。');
  await validateImage(image);
  const db = await openSkinDatabase();
  try {
    const transaction = db.transaction('assets', 'readwrite');
    const saved = commit(transaction);
    transaction.objectStore('assets').put(asset, assetKey(accountId, skin));
    await saved;
  } finally { db.close(); }
  announce(accountId);
}

export async function saveReaderSkinAppearance(accountId: string, patch: Partial<SkinAppearance>) {
  if (!accountId) return;
  const db = await openSkinDatabase();
  try {
    const transaction = db.transaction(['appearance', 'assets'], 'readwrite');
    const saved = commit(transaction);
    const store = transaction.objectStore('appearance');
    const current = store.get(accountId);
    current.onsuccess = () => {
      const updated = normalizeAppearance({ ...current.result, ...patch });
      if (!isPaidSkin(patch.skin)) {
        store.put(updated, accountId);
        return;
      }
      const asset = transaction.objectStore('assets').get(assetKey(accountId, patch.skin));
      asset.onsuccess = () => {
        if (validAsset(asset.result)) store.put(updated, accountId);
        else transaction.abort();
      };
    };
    await saved;
  } finally { db.close(); }
  announce(accountId);
}
