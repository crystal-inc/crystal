/**
 * The relay/host protocol this build speaks, the ONE value a borrowing helper
 * compares before it reuses a relay another process owns.
 *
 * Bump it in the same change as anything a peer relies on across processes:
 * the `/health` status, the `/host/*` bridge (registration, authority such as
 * `authorize-local-host`, poll/results) or the `/mcp` authorization. A relay
 * that reports another version — or none, as builds before this constant
 * did — is treated like a foreign listener, so a long-lived older helper can
 * never capture newer clients or editors on its port.
 */
export const RELAY_PROTOCOL_VERSION = 2;
