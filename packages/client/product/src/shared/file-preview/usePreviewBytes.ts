import { useQuery } from '@tanstack/react-query';
import { previewBytesQueryOptions } from './filePreviewCache';

export function usePreviewBytes(src: string) {
  const query = useQuery(previewBytesQueryOptions(src));
  const needsValidation =
    !src.startsWith('data:') &&
    (!query.isFetchedAfterMount || query.fetchStatus !== 'idle');
  const snapshot = query.isError || needsValidation ? undefined : query.data;
  return {
    ...query,
    data: snapshot?.bytes,
    snapshot,
  };
}
