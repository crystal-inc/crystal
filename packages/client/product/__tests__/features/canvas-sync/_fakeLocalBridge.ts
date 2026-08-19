import { LOCAL_BRIDGE_PORT } from '@repo/canvas-sync/protocol';
import type { LocalBridgeConnectionV1, LocalBridgeHostV1 } from '@/platform';

/**
 * A local bridge with the socket taken out.
 *
 * The real shell authenticates a connection and then relays opaque strings, so a
 * test that wants to drive the WHOLE chain only has to stand in for the relay:
 * `connect` is what the Rust listener does after a pairing code checks out, and
 * `send` is what a client writes down the socket. Everything above it — the
 * protocol, the session, the reconciler, the document — is the real thing.
 */
export interface FakeLocalBridge {
  readonly host: LocalBridgeHostV1;
  /** Frames Crystal pushed back to a connection, in order. */
  readonly sent: { connectionId: string; frame: string }[];
  /** Stand in for an authenticated handshake. */
  connect(connection: Partial<LocalBridgeConnectionV1> & { connectionId: string }): string;
  /** Stand in for a frame arriving off the wire. */
  deliver(connectionId: string, frame: string): Promise<void>;
  disconnect(connectionId: string): void;
  readonly started: boolean;
  readonly issuedCodes: string[];
}

export function fakeLocalBridge(port = LOCAL_BRIDGE_PORT): FakeLocalBridge {
  const openListeners: ((connection: LocalBridgeConnectionV1) => void)[] = [];
  const frameListeners: ((message: { connectionId: string; frame: string }) => void)[] = [];
  const closeListeners: ((message: { connectionId: string }) => void)[] = [];
  const sent: { connectionId: string; frame: string }[] = [];
  const issuedCodes: string[] = [];
  let started = false;
  let codeCounter = 0;
  let tokenCounter = 0;

  const subscribe = <T>(listeners: T[], listener: T): (() => void) => {
    listeners.push(listener);
    return () => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    };
  };

  const bridge: FakeLocalBridge = {
    sent,
    issuedCodes,
    get started() {
      return started;
    },
    host: {
      async start(requested) {
        started = true;
        return { port: requested || port };
      },
      async stop() {
        started = false;
      },
      async issuePairingCode() {
        const code = `CODE${++codeCounter}`;
        issuedCodes.push(code);
        return { code, expiresInMs: 120_000 };
      },
      async send(connectionId, frame) {
        sent.push({ connectionId, frame });
      },
      onOpen: (listener) => subscribe(openListeners, listener),
      onFrame: (listener) => subscribe(frameListeners, listener),
      onClose: (listener) => subscribe(closeListeners, listener),
    },
    connect(connection) {
      const sessionToken = connection.sessionToken ?? `token-${++tokenCounter}`;
      for (const listener of openListeners) {
        listener({
          connectionId: connection.connectionId,
          sessionToken,
          resumed: connection.resumed ?? false,
          origin: connection.origin ?? null,
        });
      }
      return sessionToken;
    },
    async deliver(connectionId, frame) {
      const before = sent.length;
      for (const listener of frameListeners) listener({ connectionId, frame });
      // The shell's relay is fire-and-forget, and applying a frame goes through
      // the document's action queue, so there is no promise to await here. Every
      // accepted frame answers, so the reply IS the completion signal.
      const deadline = Date.now() + 2000;
      while (sent.length === before && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    },
    disconnect(connectionId) {
      for (const listener of closeListeners) listener({ connectionId });
    },
  };

  return bridge;
}
