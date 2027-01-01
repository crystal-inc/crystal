import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { readPaperOutline, type PaperOutline } from '../paper/readPaperOutline';

/** Opening a file costs calls too, so more files than this are not opened only to be counted. */
const MAX_COUNTED = 10;
/** What a file nobody looked into costs at least: opening it, and one frame. */
const LEAST_CALLS = 2;

const framesIn = ({ pages }: PaperOutline) =>
  [...pages.values()].reduce((sum, { frames }) => sum + frames.length, 0);

/**
 * How many calls importing the chosen files takes from the account's limit in Paper: one for each
 * frame. Asks nothing unless `wanted`. What it learns goes on to the import (`outlineOf`).
 */
export function usePaperCallCount(ids: readonly string[], wanted: boolean) {
  // For this window only: by the next one the file may have changed in Paper.
  const [openedAt] = useState(Date.now);
  const answers = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['paper-outline', openedAt, id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readPaperOutline(id, apiClient.designConnections.paper, signal),
      enabled: wanted && ids.length <= MAX_COUNTED,
      staleTime: Infinity,
      retry: false,
    })),
  });
  return {
    calls: !wanted
      ? 0
      : answers.reduce(
          (sum, { data }) => sum + (data ? framesIn(data) : LEAST_CALLS),
          0,
        ),
    /** Some files were not looked into: it takes at least that many. */
    atLeast: answers.some(({ data }) => !data),
    counting: answers.some(({ isLoading }) => isLoading),
    outlineOf: (id: string) => answers[ids.indexOf(id)]?.data,
  };
}
