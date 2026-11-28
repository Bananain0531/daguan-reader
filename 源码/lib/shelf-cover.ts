import type {ReaderSkin} from './reader-skins';

/** Book IDs survive sorting, renaming and backup/restore. */
export function shelfCoverHash(bookId: string) {
  let hash = 2166136261;
  for (const character of bookId) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  }
  return hash >>> 0;
}

export const shelfPrintCount = 10;

// The first four plates of these two collections predate the numbered series.
const firstEditions: Partial<Record<ReaderSkin, readonly string[]>> = {
  'ink-study': ['magnolia', 'coast', 'loggia', 'fern'],
  'cyber-port': ['koi', 'orchid', 'tower', 'aerial'],
};

export function shelfPrintUrl(skin: ReaderSkin, print: number) {
  const original = firstEditions[skin]?.[print - 1];
  if (original) return `/skins/${skin}/jacket-${original}.webp`;
  return `/skins/jackets/${skin}/${String(print).padStart(2, '0')}.webp`;
}

/** Resolve collisions against the full shelf so filtering and reading order never change its prints. */
export function shelfCoverAssignments(items: readonly {id: string}[] = []) {
  const assignments = new Map<string, number>();
  const used = new Set<number>();
  for (const id of items.map(item => item.id).sort()) {
    if (used.size === shelfPrintCount) used.clear();
    const hash = shelfCoverHash(id);
    let print = ((hash ^ (hash >>> 16)) >>> 0) % shelfPrintCount + 1;
    while (used.has(print)) print = print % shelfPrintCount + 1;
    used.add(print);
    assignments.set(id, print);
  }
  return assignments;
}
