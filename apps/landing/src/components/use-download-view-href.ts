import { downloadReceiptPattern } from '../lib/download-event';
import { useLocationHash } from './use-location-hash';

/** A link to one of /download's views that keeps an invitation's receipt. */
export function useDownloadViewHref(path: string): string {
  const receipt = useLocationHash();
  return receipt && downloadReceiptPattern.test(receipt)
    ? `${path}#${receipt}`
    : path;
}
