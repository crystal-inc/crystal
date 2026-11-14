import type { DownloadEvent } from '../../lib/download-event';
import { requestInviteApi } from '../access-invites/request-invite-api';
import { downloadAnalyticsSettings } from './download-events-runtime';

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
  details: DownloadEvent,
) {
  // Keep the event time at receipt even if verification delays the click capture.
  const timestamp = new Date().toISOString();
  const source =
    details.event === 'download_clicked'
      ? await downloadSource(request, details.receipt)
      : undefined;

  if (
    request.headers.get('dnt') === '1' ||
    request.headers.get('sec-gpc') === '1'
  )
    return;

  try {
    const settings = downloadAnalyticsSettings();
    if (!settings) return;

    await fetch(settings.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: settings.token,
        event: details.event,
        distinct_id: details.pageId,
        timestamp,
        properties: {
          $process_person_profile: false,
          $geoip_disable: true,
          ...(details.event === 'download_clicked'
            ? { architecture: details.architecture, source }
            : {}),
        },
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Download links and invite attribution remain available if analytics fail.
  }
}
