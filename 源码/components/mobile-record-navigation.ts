import {createContext} from 'react';
import type {ChineseColor} from '@/lib/chinese-types';
import type {ReadingMode} from './reader-app-header';

export type RecordKind = '笔记' | '高亮' | '书签';

export type MobileRecordListState = {
  page: 'records' | 'favorites';
  mode: ReadingMode | 'all';
  kind: RecordKind | '';
  color?: ChineseColor | 'none' | '';
  limit: number;
  booksLimit?: number;
  scrollTop: number;
  openedBook?: string;
  openedRecord?: {id: string; kind: RecordKind};
  booksScroll?: number;
  entriesScroll?: number;
};

export const MobileRecordNavigation = createContext<{
  openRecord: (target: string, list: MobileRecordListState) => void;
  returnList: MobileRecordListState | null;
  clearReturnList: () => void;
} | null>(null);
