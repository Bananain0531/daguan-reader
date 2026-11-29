'use client';

import {useEffect, useState} from 'react';
import type {ChineseAnnotation, ChinesePosition} from '@/lib/chinese-types';

export type RecordPreview = {onExit: () => void};

function readRecordRequest(path: string) {
  if (typeof window === 'undefined' || window.location.pathname !== path) return null;
  const query = new URLSearchParams(window.location.search);
  const book = query.get('book'), record = query.get('record');
  return book && record ? {book, record} : null;
}

/** Resolve the reference only after the requested book and its current annotations have loaded. */
export function useBookRecordJump(path: string, bookId: string | null, annotations: ChineseAnnotation[] | undefined, onLocate: (point: ChinesePosition) => void, onMissing: () => void, resolveFavorite?: (id: string) => Promise<ChinesePosition | null>, enabled = true) {
  const [request, setRequest] = useState(() => readRecordRequest(path));
  useEffect(() => {
    if (!enabled) return;
    function update() { setRequest(readRecordRequest(path)); }
    window.addEventListener('transight:native-route', update);
    window.addEventListener('popstate', update);
    return () => {
      window.removeEventListener('transight:native-route', update);
      window.removeEventListener('popstate', update);
    };
  }, [path, enabled]);

  useEffect(() => {
    if (!enabled || !request || request.book !== bookId) return;
    if (resolveFavorite && request.record.startsWith('favorite:')) {
      let active = true;
      const finish = (point: ChinesePosition | null) => {
        if (!active) return;
        const current = readRecordRequest(path);
        if (current?.book !== request.book || current.record !== request.record) return;
        setRequest(null);
        if (point) onLocate(point);
        else onMissing();
      };
      void resolveFavorite(request.record.slice('favorite:'.length)).then(finish, () => finish(null));
      return () => {active = false;};
    }
    if (!annotations) return;
    const target = annotations.find(annotation => annotation.id === request.record);
    const point = target?.range?.start || target?.position;
    setRequest(null);
    if (point) onLocate(point);
    else onMissing();
  }, [path, request, bookId, annotations, onLocate, onMissing, resolveFavorite, enabled]);
}
