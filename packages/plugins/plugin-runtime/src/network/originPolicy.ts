export type NetworkOriginPolicyError =
  | { readonly kind: 'InvalidUrl' }
  | { readonly kind: 'NonCanonicalOrigin' }
  | { readonly kind: 'SchemeDenied' }
  | { readonly kind: 'CredentialsDenied' }
  | { readonly kind: 'IpLiteralDenied' }
  | { readonly kind: 'OriginDenied' };

export type NetworkOriginPolicyResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: NetworkOriginPolicyError };

// TODO: Add wildcard network grants after the grammar and public-suffix update policy are approved.
export function parseExactNetworkOrigin(
  value: string,
):
  | { readonly ok: true; readonly origin: string }
  | { readonly ok: false; readonly error: NetworkOriginPolicyError } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: { kind: 'InvalidUrl' } };
  }
  if (url.protocol !== 'https:')
    return { ok: false, error: { kind: 'SchemeDenied' } };
  if (url.username !== '' || url.password !== '')
    return { ok: false, error: { kind: 'CredentialsDenied' } };
  if (url.hostname.includes('*'))
    return { ok: false, error: { kind: 'NonCanonicalOrigin' } };
  if (isIpLiteral(url.hostname))
    return { ok: false, error: { kind: 'IpLiteralDenied' } };
  if (
    url.origin !== value ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    return { ok: false, error: { kind: 'NonCanonicalOrigin' } };
  }
  return { ok: true, origin: url.origin };
}

export function authorizeNetworkUrl(
  value: string,
  exactOrigins: readonly string[],
): NetworkOriginPolicyResult<URL> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: { kind: 'InvalidUrl' } };
  }
  if (url.protocol !== 'https:')
    return { ok: false, error: { kind: 'SchemeDenied' } };
  if (url.username !== '' || url.password !== '')
    return { ok: false, error: { kind: 'CredentialsDenied' } };
  if (url.hostname.includes('*'))
    return { ok: false, error: { kind: 'NonCanonicalOrigin' } };
  if (isIpLiteral(url.hostname))
    return { ok: false, error: { kind: 'IpLiteralDenied' } };
  if (!exactOrigins.includes(url.origin))
    return { ok: false, error: { kind: 'OriginDenied' } };
  return { ok: true, value: url };
}

function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}
