/** Native documents have an app scheme; portable links need explicit web configuration. */
export function publicApplicationOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value !== value.trim()) return null;
  const match = /^https?:\/\/([^/?#]+)\/?$/i.exec(value);
  if (!match) return null;
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      return null;
    if (url.protocol === 'https:') return url.origin;
    if (
      url.protocol === 'http:' &&
      /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(match[1]!)
    )
      return url.origin;
    return null;
  } catch {
    return null;
  }
}
