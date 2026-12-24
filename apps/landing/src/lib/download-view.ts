import type { DownloadView } from './download-event';
import { waitlistSystem } from './visitor-client';

/** The links between /download's two views, whatever the visitor's system. */
export const WAITLIST_PATH = '/download?for=waitlist';
export const MAC_DOWNLOAD_PATH = '/download?for=mac';

/** The view asked for in `?for=`, else the one for the visitor's system. */
export function downloadView(
  headers: Headers,
  asked: string | readonly string[] | undefined,
): DownloadView {
  if (asked === 'waitlist') return 'waitlist';
  if (asked === 'mac') return 'download';
  return waitlistSystem(headers) ? 'waitlist' : 'download';
}
