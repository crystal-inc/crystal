export const downloadReceiptPattern = /^[A-Za-z0-9_-]{64}$/;
const pageIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type DownloadArchitecture = 'aarch64' | 'x86_64';
export type DownloadEvent =
  | { event: 'download_page_viewed'; pageId: string }
  | {
      event: 'download_clicked';
      pageId: string;
      architecture: DownloadArchitecture;
      receipt?: string;
    };

export function parseDownloadEvent(
  body: Record<string, unknown>,
): DownloadEvent | undefined {
  const { event, pageId, architecture, receipt } = body;
  if (typeof pageId !== 'string' || !pageIdPattern.test(pageId)) return;
  if (event === 'download_page_viewed') return { event, pageId };
  if (
    event !== 'download_clicked' ||
    (architecture !== 'aarch64' && architecture !== 'x86_64')
  )
    return;

  return {
    event,
    pageId,
    architecture,
    receipt:
      typeof receipt === 'string' && downloadReceiptPattern.test(receipt)
        ? receipt
        : undefined,
  };
}
