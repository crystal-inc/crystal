/**
 * PKCE (RFC 7636, S256) for a provider sign-in that leaves the app. The code that comes back
 * through the deep link can be intercepted — any app can claim a URL scheme — so it is bound to a
 * verifier that never leaves this process: the server stored only the challenge derived from it.
 */

export interface PkcePair {
  /** Kept in memory by the one attempt that made it; never persisted, never sent until exchange. */
  readonly verifier: string;
  readonly challenge: string;
}

/** 32 random bytes → 43 base64url characters, the RFC's recommended verifier. */
const VERIFIER_BYTES = 32;

export function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** `BASE64URL(SHA256(ASCII(verifier)))`. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  return base64Url(new Uint8Array(digest));
}

export async function createPkcePair(): Promise<PkcePair> {
  const verifier = base64Url(
    crypto.getRandomValues(new Uint8Array(VERIFIER_BYTES)),
  );
  return Object.freeze({ verifier, challenge: await pkceChallenge(verifier) });
}
