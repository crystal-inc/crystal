import type { DownloadEvent } from '../../lib/download-event';
import type { VisitDetails } from '../../lib/visit-details';
import { requestInviteApi } from '../access-invites/request-invite-api';
import { captureLandingEvent } from '../analytics/capture-landing-event';

async function downloadSource(request: Request, receipt: string | undefined) {
  if (!receipt) return 'public';
  try {
    const response = await requestInviteApi(request, 'download', { receipt });
    if (response?.status === 204) return 'invite';
    if (response?.status === 400 || response?.status === 410) return 'public';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function recordDownloadEvent(
  request: Request,
  details: DownloadEvent & VisitDetails,
) {
  // Keep the event time at receipt even if verification delays the click capture.
  const timestamp = new Date().toISOString();
  const source =
    details.event === 'download_clicked'
      ? await downloadSource(request, details.receipt)
      : undefined;
  if (details.event === 'download_clicked' && details.optOut) return;

  await captureLandingEvent(request, {
    event: details.event,
    pageId: details.pageId,
    attribution: details.attribution,
    locale: details.locale,
    timestamp,
    properties:
      details.event === 'download_clicked'
        ? { architecture: details.architecture, source }
        : { view: details.view },
  });
}
