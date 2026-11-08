/** Replay keeps visual DOM events only. URLs are limited to application bundles, never navigation tokens or customer assets. */
export function sanitizeReplayProperties(
  properties: Record<string, unknown>,
  appOrigin: string,
): Record<string, unknown> {
  const application = new URL(appOrigin);
  const safeUrl = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    try {
      const url = new URL(value, application);
      if (
        url.protocol === application.protocol &&
        url.host === application.host &&
        /^\/assets\/[a-zA-Z0-9_./-]+\.(?:css|[cm]?js|woff2?|png|svg)$/.test(
          url.pathname,
        )
      )
        return `${application.protocol}//${application.host}${url.pathname}`;
    } catch {
      /* Invalid URLs are not useful diagnostic data. */
    }
    return '';
  };
  function visual(value: unknown, depth = 0): unknown {
    if (depth > 100) return null;
    if (Array.isArray(value))
      return value.map((item) => visual(item, depth + 1));
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        ['href', 'src', 'url', 'referrer'].includes(key)
          ? safeUrl(item)
          : visual(item, depth + 1),
      ]),
    );
  }
  const data = properties.$snapshot_data;
  const snapshots = (Array.isArray(data) ? data : [data])
    .filter(
      (value) =>
        value !== null &&
        typeof value === 'object' &&
        'type' in value &&
        !('cv' in value) &&
        [0, 1, 2, 3, 4].includes(Number(value.type)),
    )
    .map((value) => visual(value));
  const result: Record<string, unknown> = {
    $snapshot_data: snapshots,
    $current_url: `${application.protocol}//${application.host}/`,
    $pathname: '/',
  };
  for (const key of [
    '$session_id',
    '$window_id',
    'distinct_id',
    '$lib',
    '$lib_version',
    '$os',
    '$browser',
    '$browser_version',
    '$device_type',
    '$screen_width',
    '$screen_height',
    '$viewport_width',
    '$viewport_height',
    '$snapshot_source',
    '$pageview_id',
  ]) {
    const value = properties[key];
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      result[key] = value;
  }
  result.$snapshot_bytes = new TextEncoder().encode(
    JSON.stringify(snapshots),
  ).byteLength;
  return result;
}
