import { useQuery } from '@tanstack/react-query';
import { fetchLatestReleases } from '../api/releasesApi';

const HOUR = 60 * 60 * 1000;

/** GitHub allows a visitor a limited number of requests an hour, so one answer serves for that long. */
export function useLatestReleases() {
  return useQuery({
    queryKey: ['latest-releases'],
    queryFn: ({ signal }) => fetchLatestReleases(signal),
    staleTime: HOUR,
    gcTime: HOUR,
    retry: false,
  });
}
