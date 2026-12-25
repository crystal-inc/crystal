import { parseVisitDetails, type VisitDetails } from './visit-details';

export const downloadReceiptPattern = /^[A-Za-z0-9_-]{64}$/;

export type DownloadArchitecture = 'aarch64' | 'x86_64';
/** What /download offers: the Mac installers, or the waitlist elsewhere. */
export type DownloadView = 'download' | 'waitlist';
export type DownloadEvent =
  | { event: 'download_page_viewed'; view: DownloadView }
  | {
      event: 'download_clicked';
      architecture: DownloadArchitecture;
      receipt?: string;
      optOut?: boolean;
    };

export function parseDownloadEvent(
  body: Record<string, unknown>,
): (DownloadEvent & VisitDetails) | undefined {
  const { event, architecture, receipt } = body;
  const visit = parseVisitDetails(body);
  if (!visit) return;
  if (event === 'download_page_viewed') {
    const view = body.view === 'waitlist' ? 'waitlist' : 'download';
    return { event, view, ...visit };
  }
  if (
    event !== 'download_clicked' ||
    (architecture !== 'aarch64' && architecture !== 'x86_64')
  )
    return;

  return {
    ...visit,
    event,
    architecture,
    optOut: body.optOut === true,
    receipt:
      typeof receipt === 'string' && downloadReceiptPattern.test(receipt)
        ? receipt
        : undefined,
  };
}
