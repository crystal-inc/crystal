/**
 * Figma `networkAccess` match patterns.
 *
 * A pattern is an optional `http` / `https` / `ws` / `wss` scheme, a host that
 * may lead with a `*.` wildcard, an optional port, and an optional path. The
 * whole list may instead be the sentinel `["none"]` (no external network) or
 * `["*"]` (every external resource).
 *
 * Figma requires `networkAccess.reasoning` whenever `allowedDomains` names `*`
 * or a local or development server, so a projection has to be able to recognise
 * one from the pattern alone.
 */

const SCHEME_PREFIX = /^(?:https?|wss?):\/\//i;
const LOOPBACK_IPV4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** The host a match pattern names, without its scheme, port or path. */
function patternHost(pattern: string): string {
  const [authority = ''] = pattern.replace(SCHEME_PREFIX, '').split('/');
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    return close === -1 ? authority.toLowerCase() : authority.slice(0, close + 1).toLowerCase();
  }
  const port = authority.lastIndexOf(':');
  return (port === -1 ? authority : authority.slice(0, port)).toLowerCase();
}

/**
 * Whether a match pattern names a machine-local host: loopback, the `localhost`
 * name space, or an mDNS `.local` name. The all-domains `*` is deliberately not
 * one of these — it is a separate reason to require a reasoning.
 */
export function isLocalOrDevelopmentPattern(pattern: string): boolean {
  const host = patternHost(pattern);
  return (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host === '[::1]'
    || LOOPBACK_IPV4.test(host)
    || host.endsWith('.local')
  );
}

/**
 * Whether Figma will reject this domain list unless the manifest explains it.
 * Figma ties the requirement to `allowedDomains` alone, so development-only
 * domains deliberately do not trigger it.
 */
export function requiresNetworkReasoning(allowedDomains: readonly string[]): boolean {
  return allowedDomains.some((pattern) => pattern === '*' || isLocalOrDevelopmentPattern(pattern));
}
