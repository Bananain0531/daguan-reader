export type ReadingConversation<T> = {
  id: string;
  title: string;
  updatedAt: number;
  data: T;
};

export type ReadingConversations<T> = {
  activeId: string;
  threads: ReadingConversation<T>[];
};

function titleFromQuestion(text = '') {
  return Array.from(text.trim().replace(/\s+/g, ' ')).slice(0, 28).join('');
}

function newConversation<T>(data: T, question?: string): ReadingConversation<T> {
  return {id: crypto.randomUUID(), title: titleFromQuestion(question), updatedAt: Date.now(), data};
}

export function createReadingConversations<T>(data: T, firstQuestion?: string): ReadingConversations<T> {
  const thread = newConversation(data, firstQuestion);
  return {activeId: thread.id, threads: [thread]};
}

export function activeReadingConversation<T>(store: ReadingConversations<T>): ReadingConversation<T> {
  return store.threads.find(thread => thread.id === store.activeId) ?? store.threads[0];
}

export function addReadingConversation<T>(store: ReadingConversations<T>, data: T): ReadingConversations<T> {
  const thread = newConversation(data);
  return {activeId: thread.id, threads: [thread, ...store.threads]};
}

export function selectReadingConversation<T>(store: ReadingConversations<T>, id: string): ReadingConversations<T> {
  if (id === store.activeId || !store.threads.some(thread => thread.id === id)) return store;
  return {...store, activeId: id};
}

// A reply commits to the thread that issued its request, even if the reader
// switched threads. A response arriving after deletion must not recreate it.
export function updateReadingConversation<T>(
  store: ReadingConversations<T>, id: string, change: (data: T) => T, firstQuestion?: string,
): ReadingConversations<T> {
  const thread = store.threads.find(item => item.id === id);
  if (!thread) return store;
  const data = change(thread.data);
  const title = thread.title || titleFromQuestion(firstQuestion);
  if (thread.data === data && thread.title === title) return store;
  const next = {...thread, data, title, updatedAt: Date.now()};
  return {...store, threads: store.threads.map(item => item.id === id ? next : item)};
}

export function renameReadingConversation<T>(store: ReadingConversations<T>, id: string, name: string): ReadingConversations<T> {
  const title = Array.from(name.trim()).slice(0, 80).join('');
  const thread = store.threads.find(item => item.id === id);
  if (!title || !thread || thread.title === title) return store;
  return {...store, threads: store.threads.map(item => item.id === id ? {...item, title, updatedAt: Date.now()} : item)};
}

export function deleteReadingConversation<T>(store: ReadingConversations<T>, id: string, empty: () => T): ReadingConversations<T> {
  const threads = store.threads.filter(thread => thread.id !== id);
  if (threads.length === store.threads.length) return store;
  if (!threads.length) return createReadingConversations(empty());
  const newest = threads.reduce((best, thread) => thread.updatedAt > best.updatedAt ? thread : best);
  return {activeId: store.activeId === id ? newest.id : store.activeId, threads};
}
