'use client';

import { useEffect, useState } from 'react';
import { clientError } from '@/lib/client-logger';
import { getErrorMessage, isAbortError } from '@/lib/errors';
import { fetchJson } from '@/lib/fetch-json';
import type { LoadError } from './useRecordSearch';

/** Each endpoint names its rows differently: map `records`, bonus `bonuses`, stage `stages`. */
interface RecordsPageResponse<T> {
  records?: T[];
  bonuses?: T[];
  stages?: T[];
  pagination?: { total: number };
}

interface LoadedPage<T> {
  rows: T[];
  total: number;
}

export interface RecordsPage<T> {
  rows: T[];
  /** Rows in the whole leaderboard; while a page loads, the last loaded count, so the pager stays put. */
  total: number;
  loading: boolean;
  error: LoadError | null;
}

/** One page of a record tab as the API sends it; a null `url` (search active, tab hidden) requests
 * nothing. Loaded pages are kept per URL, and a new URL aborts the request still in flight. */
export function useRecordsPage<T>(
  url: string | null,
  rowsKey: 'records' | 'bonuses' | 'stages',
  label: string
): RecordsPage<T> {
  const [pages, setPages] = useState<ReadonlyMap<string, LoadedPage<T>>>(new Map());
  const [lastTotal, setLastTotal] = useState(0);
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const page = url ? pages.get(url) : undefined;
  const loaded = page !== undefined;

  useEffect(() => {
    if (!url || loaded) return;

    const controller = new AbortController();
    fetchJson<RecordsPageResponse<T>>(url, { signal: controller.signal })
      .then((data) => {
        const total = data.pagination?.total ?? 0;
        setPages((prev) => new Map(prev).set(url, { rows: data[rowsKey] ?? [], total }));
        setLastTotal(total);
        setFailure(null);
      })
      .catch((err: unknown) => {
        if (isAbortError(err)) return;
        clientError(`[${label}] Failed to load records: ${getErrorMessage(err)}`);
        setFailure({ url, message: getErrorMessage(err) });
      });
    return () => controller.abort();
  }, [url, loaded, rowsKey, label, retryToken]);

  const error: LoadError | null =
    failure && failure.url === url
      ? {
          message: failure.message,
          retry: () => {
            setFailure(null);
            setRetryToken((t) => t + 1);
          },
        }
      : null;

  return {
    rows: page?.rows ?? [],
    total: page?.total ?? lastTotal,
    loading: url !== null && !loaded && !error,
    error,
  };
}
