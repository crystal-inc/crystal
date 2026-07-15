import { createHmac, timingSafeEqual } from 'node:crypto';
import { pluginNetworkClaimsSchema, type PluginNetworkClaims } from '@repo/api-contracts';
import { parseExactNetworkOrigin } from '@glaze/plugin-runtime';

const MAX_TOKEN_LIFETIME_MS = 5 * 60 * 1_000;
const PLUGIN_ID_PATTERN = /^(?=.{3,128}$)[a-z0-9]+(?:[.-][a-z0-9]+)+$/;

export interface NonceStore {
  consume(key: string, expiresAt: number, now: number): boolean;
}

export class MemoryNonceStore implements NonceStore {
  readonly #entries = new Map<string, number>();

  consume(key: string, expiresAt: number, now: number): boolean {
    for (const [stored, expiry] of this.#entries) if (expiry <= now) this.#entries.delete(stored);
    if (this.#entries.has(key)) return false;
    this.#entries.set(key, expiresAt);
    return true;
  }
}

export type PluginNetworkTokenError =
  | { readonly kind: 'TokenMalformed' }
  | { readonly kind: 'TokenSignatureInvalid' }
  | { readonly kind: 'TokenExpired' }
  | { readonly kind: 'TokenRevoked' }
  | { readonly kind: 'TokenReplayed' };

export interface PluginNetworkTokenService {
  issue(claims: PluginNetworkClaims): string;
  consume(token: string):
    | { readonly ok: true; readonly claims: PluginNetworkClaims }
    | { readonly ok: false; readonly error: PluginNetworkTokenError };
}

export function createPluginNetworkTokenService(options: {
  readonly secret: Uint8Array;
  readonly now?: () => number;
  readonly nonces: NonceStore;
  readonly isActive: (claims: PluginNetworkClaims) => boolean;
}): PluginNetworkTokenService {
  if (options.secret.byteLength < 32) throw new Error('plugin network token secret must contain at least 32 bytes');
  const secret = options.secret.slice();
  const now = options.now ?? Date.now;
  const sign = (payload: string): Uint8Array => createHmac('sha256', secret).update(payload).digest();

  const service: PluginNetworkTokenService = {
    issue(input: PluginNetworkClaims) {
      const claims = pluginNetworkClaimsSchema.parse(input);
      const timestamp = now();
      if (
        !PLUGIN_ID_PATTERN.test(claims.pluginId) ||
        claims.expiresAt <= timestamp ||
        claims.expiresAt > timestamp + MAX_TOKEN_LIFETIME_MS ||
        new Set(claims.origins).size !== claims.origins.length ||
        claims.origins.some((origin) => !parseExactNetworkOrigin(origin).ok)
      ) {
        throw new Error('invalid plugin network capability claims');
      }
      const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
      return `${payload}.${Buffer.from(sign(payload)).toString('base64url')}`;
    },
    consume(token: string) {
      const parts = token.split('.');
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        return { ok: false, error: { kind: 'TokenMalformed' } };
      }
      let received: Uint8Array;
      try {
        received = Buffer.from(parts[1], 'base64url');
      } catch {
        return { ok: false, error: { kind: 'TokenMalformed' } };
      }
      const expected = sign(parts[0]);
      if (received.byteLength !== expected.byteLength || !timingSafeEqual(received, expected)) {
        return { ok: false, error: { kind: 'TokenSignatureInvalid' } };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      } catch {
        return { ok: false, error: { kind: 'TokenMalformed' } };
      }
      const validated = pluginNetworkClaimsSchema.safeParse(parsed);
      if (!validated.success) return { ok: false, error: { kind: 'TokenMalformed' } };
      const timestamp = now();
      if (validated.data.expiresAt <= timestamp) return { ok: false, error: { kind: 'TokenExpired' } };
      if (!options.isActive(validated.data)) return { ok: false, error: { kind: 'TokenRevoked' } };
      const nonceKey = `${validated.data.userId}\0${validated.data.sessionId}\0${validated.data.nonce}`;
      if (!options.nonces.consume(nonceKey, validated.data.expiresAt, timestamp)) {
        return { ok: false, error: { kind: 'TokenReplayed' } };
      }
      return { ok: true, claims: validated.data };
    },
  };
  return Object.freeze(service);
}
