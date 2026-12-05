import { useQuery } from '@tanstack/react-query';
import type { ExternalBrowserHost } from '@/platform';

export function useInstalledBrowserOptions(
  browsers: ExternalBrowserHost,
  protocol: string,
) {
  // Query when the card renders. Keep one list per web scheme in the app cache.
  // The probe URL is only used for OS registration lookup; opening uses the real URL.
  return useQuery({
    queryKey: ['external-browsers', protocol],
    queryFn: () => browsers.list(`${protocol}//example.invalid/`),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
