/**
 * Close codes of the workspace realtime socket that either side acts on. A client of a retired
 * protocol version treats only the codes it shipped with as terminal, so retiring a version
 * closes it with one of those.
 */
export const WORKSPACE_REALTIME_CLOSE_CODE = {
  protocolViolation: 4400,
  unauthenticated: 4401,
  forbidden: 4403,
  protocolRetired: 4426,
} as const;

/** How a workspace socket carries the session: the browser cookie, or a native bearer token. */
export type WorkspaceSessionCarrier = 'cookie' | 'bearer';

type CarrierSubprotocols = Readonly<{
  /** Offered first; the credential (CSRF proof or bearer token) rides in the second slot. */
  current: string;
  /**
   * Also admitted: older document-only peers (v2) and the compact-document protocol (v4,
   * `./compact.ts`), which a client offers only for a document it knows to be compact.
   */
  supported: readonly string[];
  /** Retired names still complete the upgrade and are then closed with the mapped code. */
  retired: ReadonlyMap<string, number>;
}>;

/**
 * The workspace subprotocol of each session carrier, bumped when the wire contract changes. v1
 * predates `protocolRetired`; `forbidden` is the only close code a v1 client treats as terminal.
 */
export const WORKSPACE_SUBPROTOCOLS: Readonly<
  Record<WorkspaceSessionCarrier, CarrierSubprotocols>
> = {
  cookie: {
    current: 'crystal-workspace-v3',
    supported: ['crystal-workspace-v2', 'crystal-workspace-v4'],
    retired: new Map([
      ['crystal-workspace-v1', WORKSPACE_REALTIME_CLOSE_CODE.forbidden],
    ]),
  },
  bearer: {
    current: 'crystal-workspace-bearer-v3',
    supported: ['crystal-workspace-bearer-v2', 'crystal-workspace-bearer-v4'],
    retired: new Map([
      ['crystal-workspace-bearer-v1', WORKSPACE_REALTIME_CLOSE_CODE.forbidden],
    ]),
  },
};

/** The close code for `protocol` on `carrier`: `null` when current, `undefined` when unknown. */
export function workspaceSubprotocolCloseCode(
  carrier: WorkspaceSessionCarrier,
  protocol: string,
): number | null | undefined {
  const protocols = WORKSPACE_SUBPROTOCOLS[carrier];
  if (protocol === protocols.current || protocols.supported.includes(protocol))
    return null;
  return protocols.retired.get(protocol);
}
