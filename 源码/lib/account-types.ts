export type ReaderAccount = {
  id: string;
  name: string;
  email: string | null;
  username: string | null;
  provider: 'transight' | 'chatgpt';
  emailVerified: boolean;
};
export type AccountStatus = {
  mode: 'transight' | 'chatgpt';
  user: ReaderAccount | null;
  emailEnabled: boolean;
  legacy: {books: number; favorites: number} | null;
};
