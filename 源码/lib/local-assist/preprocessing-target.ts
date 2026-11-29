import {hashContent} from '../content-index';
import {localGet} from '../local-data/database';
import type {ReaderBook} from '../sample-book';

export type TextShelf = 'english' | 'chinese';
export const preprocessTaskKey = (taskId: string) => 'preprocess:task:' + taskId;

// Most libraries use the original record key. Old archives can contain two
// books with the same ID on different shelves. Keep their tasks independent.
export async function preprocessingTarget(owner: string, shelf: TextShelf, id: string, book?: ReaderBook) {
  const scoped = shelf + ':' + id;
  const other = shelf === 'english' ? 'chinese' : 'english';
  const [existing, legacy, otherEntry] = await Promise.all([
    localGet(owner, preprocessTaskKey(scoped)),
    localGet<{shelf?: TextShelf; revision: string}>(owner, preprocessTaskKey(id)),
    localGet(owner, other + ':entry:' + id),
  ]);
  if (existing) return scoped;
  if (legacy?.shelf) return legacy.shelf === shelf ? id : scoped;
  if (!otherEntry) return id;
  if (legacy) {
    const selected = book || await localGet<ReaderBook>(owner, shelf + ':book:' + id);
    if (selected && await hashContent(selected.chapters) === legacy.revision) return id;
  }
  return scoped;
}
