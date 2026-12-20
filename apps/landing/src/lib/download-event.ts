import {
  parseVisitAttribution,
  type VisitAttribution,
} from './visit-attribution';

export const downloadReceiptPattern = /^[A-Za-z0-9_-]{64}$/;
export const pageIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type DownloadArchitecture = 'aarch64' | 'x86_64';
export type DownloadEvent =
  | {
      event: 'download_page_viewed';
      pageId: string;
      attribution?: VisitAttribution;
    }
  | {
      event: 'download_clicked';
      pageId: string;
      architecture: DownloadArchitecture;
      receipt?: string;
      optOut?: boolean;
      attribution?: VisitAttribution;
    };

export function parseDownloadEvent(
  body: Record<string, unknown>,
): DownloadEvent | undefined {
  const { event, pageId, architecture, receipt } = body;
  if (typeof pageId !== 'string' || !pageIdPattern.test(pageId)) return;
  const attribution = parseVisitAttribution(body.attribution);
  if (event === 'download_page_viewed') return { event, pageId, attribution };
  if (
    event !== 'download_clicked' ||
    (architecture !== 'aarch64' && architecture !== 'x86_64')
  )
    return;

  return {
    event,
    pageId,
    architecture,
    optOut: body.optOut === true,
    attribution,
    receipt:
      typeof receipt === 'string' && downloadReceiptPattern.test(receipt)
        ? receipt
        : undefined,
  };
}
