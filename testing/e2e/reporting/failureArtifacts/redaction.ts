const REDACTED = '[REDACTED]';

function isSensitiveCapabilityKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
  return (
    [
      'accesskey',
      'apikey',
      'privatekey',
      'token',
      'password',
      'secret',
      'username',
      'credential',
      'authorization',
    ].some((sensitive) => normalized.includes(sensitive)) ||
    normalized === 'key' ||
    normalized === 'user'
  );
}

export function redactUrlCredentials(value: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.username !== '') url.username = REDACTED;
  if (url.password !== '') url.password = REDACTED;
  for (const key of [...url.searchParams.keys()]) {
    if (isSensitiveCapabilityKey(key)) url.searchParams.set(key, REDACTED);
  }
  return url.toString();
}

export function redactCapabilities(
  value: unknown,
  seen = new WeakSet<object>(),
): unknown {
  if (typeof value === 'string') return redactUrlCredentials(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactCapabilities(item, seen));
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      isSensitiveCapabilityKey(key)
        ? REDACTED
        : redactCapabilities(child, seen),
    ]),
  );
}
