/**
 * Where a client looks for Crystal, and how it presents its key.
 *
 * The port is FIXED rather than advertised, because the only thing the user is
 * asked to carry from one application to the other is the pairing code. Crystal
 * refuses to start the bridge when this port is taken rather than quietly moving
 * — a bridge on an address no client will look at is worse than none.
 */

/** The loopback port the bridge listens on. */
export const LOCAL_BRIDGE_PORT = 48151;

/**
 * The bridge listens on loopback and nothing else, so this is the only host a
 * client ever connects to. `0.0.0.0` would also put the desktop app behind the
 * macOS firewall prompt for no caller it means to serve.
 *
 * It is the NAME and not `127.0.0.1`, and that is not a style choice. Figma
 * refuses an IP literal in `allowedDomains` — importing an artifact that grants
 * `ws://127.0.0.1:48151` fails with *"Invalid value for allowedDomains … must be
 * a valid URL"*, observed against Figma Desktop. Every localhost example in
 * Figma's own manifest documentation uses the name. Since a client may only
 * connect to what the manifest granted, the name has to be what we dial too.
 *
 * `localhost` resolves to a loopback address on every platform we ship, so the
 * security property is unchanged. The bridge does have to answer on both
 * loopback addresses, because the name can resolve to `::1` before `127.0.0.1`.
 */
export const LOCAL_BRIDGE_HOST = 'localhost';

/**
 * Build the URL a client connects to.
 *
 * `key` is either the one-time pairing code the user read out of Crystal or the
 * session token a previous pairing minted. It rides the handshake because a
 * browser cannot set a header on a WebSocket, and the connection is refused
 * before any upgrade when it does not check out.
 */
export function localBridgeUrl(key: string, port: number = LOCAL_BRIDGE_PORT): string {
  return `ws://${LOCAL_BRIDGE_HOST}:${port}/?key=${encodeURIComponent(key)}`;
}
