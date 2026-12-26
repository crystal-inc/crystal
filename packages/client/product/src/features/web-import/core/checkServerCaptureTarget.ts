import { normalizeBrowserUrl, type BrowserHost } from '@/platform/BrowserHost';
import { NativeCaptureError } from '../api/nativeCapture';

// Pasted callback and signed URLs can carry credentials even on a public
// origin. Fragments are part of the RPC payload, including hash-router URLs.
const credentialNames = new Set([
  'accesstoken',
  'apikey',
  'auth',
  'authorization',
  'code',
  'idtoken',
  'password',
  'refreshtoken',
  'session',
  'sessionid',
  'signature',
  'token',
  'xamzsignature',
  'xgoogsignature',
]);

function carriesCredentials(url: URL): boolean {
  const hashParams = new URLSearchParams(
    url.hash.slice(1).replaceAll('?', '&'),
  );
  for (const params of [url.searchParams, hashParams]) {
    for (const [name, value] of params) {
      if (value && credentialNames.has(name.toLowerCase().replace(/[-_]/g, '')))
        return true;
    }
  }
  return false;
}

/**
 * Resolve only the origin locally, then send exactly the canonical URL that
 * was checked. The service independently validates every network destination.
 */
export async function checkServerCaptureTarget(
  target: string,
  checkOrigin: NonNullable<BrowserHost['checkServerCaptureOrigin']>,
): Promise<string> {
  let parsed: URL;
  try {
    // Refuse ambiguous authorities before the browser can repair a malformed
    // URL by dropping control characters, empty user information or slashes.
    const authority = /^https?:\/\/([^/?#]+)/i.exec(target)?.[1];
    if (
      !authority ||
      authority.includes('@') ||
      authority.endsWith(':') ||
      /[\\\s\p{Cc}]/u.test(target)
    )
      throw new Error();
    parsed = new URL(normalizeBrowserUrl(target));
    if (carriesCredentials(parsed)) throw new Error();
  } catch {
    throw new NativeCaptureError(
      'unavailable',
      'Enter a public HTTP or HTTPS address without sign-in details.',
    );
  }
  const answer = await checkOrigin(parsed.origin).catch(() => 'unknown');
  if (answer !== 'public')
    throw new NativeCaptureError(
      'unavailable',
      answer === 'private'
        ? 'This app uses server capture. Local and private websites can’t be imported here.'
        : 'Crystal couldn’t verify that this website is public. Check the address and your connection.',
    );
  return parsed.href;
}
