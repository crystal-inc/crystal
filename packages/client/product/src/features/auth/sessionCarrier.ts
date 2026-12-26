import { getClientHost, type SessionCarrier } from '@/platform';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';

export type ResolveSessionCarrier = () => SessionCarrier;

export const COOKIE_SESSION_CARRIER: SessionCarrier = Object.freeze({
  kind: 'cookie',
});

/**
 * The installed host's carrier, read on every use rather than at import: the product's module
 * singletons are built before the application installs its host, so resolving eagerly would pin
 * them to whatever answer existed before there was a host at all.
 */
export const hostSessionCarrier: ResolveSessionCarrier = () =>
  getClientHost().sessionCarrier;

/**
 * What `fetch` sends along on its own. A cookie carrier needs the browser to attach the cookie
 * across origins. A bearer carrier sends nothing: the server answers a native origin's CORS
 * preflight WITHOUT allowing credentials, so a credentialed request would be refused outright,
 * and a cookie riding beside the bearer would be a second, unintended way in.
 */
export function carrierRequestCredentials(
  carrier: SessionCarrier,
): RequestCredentials {
  return carrier.kind === 'bearer' ? 'omit' : 'include';
}

/** Resolve at request time, after the composition root installs the host. */
export function authFetchFor(resolve: ResolveSessionCarrier): typeof fetch {
  return (input, init) => {
    const current = resolve();
    return current.kind === 'bearer' && current.fetchAuth
      ? current.fetchAuth(input, init)
      : globalThis.fetch(input, init);
  };
}

export const fetchHostAuth = authFetchFor(hostSessionCarrier);

/** Optional transport for requests that already carry a native session. */
export function resolveHostProductFetch(): typeof fetch | undefined {
  return optionalBearerCarrier()?.fetchProduct;
}

export function optionalBearerCarrier() {
  const carrier = getOptionalClientHost()?.sessionCarrier;
  return carrier?.kind === 'bearer' ? carrier : undefined;
}
