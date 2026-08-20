/**
 * Wire the shell's loopback listener to the canvas-sync session.
 *
 * Everything security-relevant already happened by the time a frame arrives
 * here: the shell refused the connection unless it carried a valid pairing code
 * or session token, and the session's parser refuses anything that is not in the
 * protocol's closed vocabulary. This file only moves frames between the two and
 * records what it saw.
 */

import { devTrace, type DevTraceEvent } from '@repo/shared';
import { CAPABILITIES } from '@crystal/universal-plugin';
import { encodeFrame, LOCAL_BRIDGE_PORT } from '@repo/canvas-sync/protocol';
import type { SyncRecordStore } from '@repo/canvas-sync/record';
import {
  createCanvasSyncSession,
  type CanvasSyncHostIdentity,
  type CanvasSyncPairingStatus,
  type CanvasSyncProposal,
  type CanvasSyncReturnRequest,
  type SyncDocumentPort,
} from '@repo/canvas-sync/session';
import type { PageAdoption } from '@repo/canvas-sync/protocol';
import type { LocalBridgeHostV1, LocalBridgePairingBurnV1 } from '@/platform';
import { CRYSTAL_CAPABILITY_HOST } from './workspaceDocumentPort';

export interface CanvasSyncBridgeOptions {
  readonly bridge: LocalBridgeHostV1;
  readonly document: SyncDocumentPort;
  /**
   * Where pairings are remembered — the workspace document, outside undo scope.
   *
   * Handed in rather than reached for, so the one file that knows about Yjs is
   * still the one file that knows about Yjs.
   */
  readonly records: SyncRecordStore;
  readonly host: CanvasSyncHostIdentity;
  /**
   * How often a gesture in THIS document is carried to the client, in ms.
   *
   * Handed through for tests alone. A soak that drove hundreds of pointer moves
   * at the shipped interval would be a test that waits minutes; there is no
   * product reason to change it.
   */
  readonly liveTickMs?: number;
  /** Defaults to the port the protocol publishes to every client. */
  readonly port?: number;
  /**
   * The pairing list moved — a node was cut, a client connected, a pass caught
   * up. Handed straight through from the session.
   *
   * A push, because the fact that most needs saying is the one nothing prompts
   * a person to ask about: an element cut ten minutes into a session.
   */
  readonly onPairingsChanged?: (pairings: readonly CanvasSyncPairingStatus[]) => void;
  /**
   * A first pairing is waiting on somebody HERE, because what the other tool
   * asked for would take content away from this document.
   *
   * A push for the same reason the one above is, and more so: the whole defect
   * it answers is that this side said nothing and asked nothing while the other
   * tool decided the direction. An answer that had to be polled for would be the
   * same silence with a different shape.
   */
  readonly onAdoptionProposed?: (proposals: readonly CanvasSyncProposal[]) => void;
  /**
   * A file that has been paired before wants back in, and nothing binds until
   * somebody here presses.
   *
   * A push for the same reason the two above are: the person who has to answer
   * is looking at a canvas in Crystal, and the client that asked is in another
   * application. Nothing here would prompt them to press Refresh.
   */
  readonly onReturnRequested?: (requests: readonly CanvasSyncReturnRequest[]) => void;
  /**
   * The shell cancelled every live pairing code, having been guessed at too
   * often.
   *
   * It goes STRAIGHT past the session, which is the one thing worth noticing
   * here. Every other subscription on this bridge feeds `session`, because every
   * other one carries something a client said. This carries something the GATE
   * did, in front of a caller that never got through it — so there is nobody to
   * reply to, no pairing to update, and nothing the protocol has a word for. Its
   * only destination is the person watching Crystal.
   */
  readonly onPairingBurned?: (burn: LocalBridgePairingBurnV1) => void;
}

export interface CanvasSyncBridge {
  /** Bind the listener and start relaying. Resolves with the bound port. */
  start(): Promise<{ port: number }>;
  /** Mint the code the user reads out of Crystal and types into the client. */
  issuePairingCode(): Promise<{ code: string; expiresInMs: number }>;
  pairings(): readonly CanvasSyncPairingStatus[];
  /** First pairings waiting on a person here. Empty is the resting state. */
  proposals(): readonly CanvasSyncProposal[];
  /** Answer one: pair in this mode, or `null` to refuse and pair at all. */
  decideAdoption(proposalId: string, mode: PageAdoption | null): Promise<void>;
  /** Files waiting to come back to a pairing. Empty is the resting state. */
  returnRequests(): readonly CanvasSyncReturnRequest[];
  /** Answer one: let this file back onto its pairing, or turn it away. */
  decideReturn(requestId: string, allow: boolean): Promise<void>;
  /** Stop carrying anything in either direction, without unpairing. */
  pause(pairingId: string): void;
  /** Carry again, reconciling the two pages as they are now. */
  resume(pairingId: string): Promise<void>;
  /** Let the two pages diverge deliberately, and forget the correspondence. */
  unpair(pairingId: string): void;
  /**
   * Stop relaying and stop listening.
   *
   * The BRIDGE forgets every session token, so a client has to present a fresh
   * code next time. The pairings themselves are in the document and outlive
   * this — which is the difference between hanging up and unpairing.
   */
  stop(): Promise<void>;
}

/**
 * Something this bridge could not do, written down where a SHIPPED build still
 * writes it down.
 *
 * `devTrace` on its own was not that, and the gap was invisible because the call
 * looks like reporting. It opens `const store = currentStore(); if (!store)
 * return;`, and the only non-test caller of `installEditorDevtools` is guarded
 * by `if (import.meta.env.DEV)` — so in the configuration a designer runs there
 * is no store, every event is dropped, and the one call carrying every outbound
 * edit was the one call whose failure left no trace anywhere. A never-silent
 * rule that holds only in development is not a rule.
 *
 * Both, rather than either. The structured event is where somebody diagnosing
 * this feature already looks — the Devtools Logs panel, filtered to
 * `canvas-sync` — and it carries fields a console line cannot. The console line
 * is what survives the build, and it is a SENTENCE naming what failed and to
 * whom, because the person reading it in a shipped build has no channel picker
 * and no surrounding events to read it against.
 */
const reportFailure = (
  event: DevTraceEvent,
  sentence: string,
  details: Readonly<Record<string, unknown>>,
  cause: unknown,
): void => {
  devTrace(event, () => ({ ...details, cause: String(cause) }));
  console.warn(`[canvas sync] ${sentence}`, cause);
};

export function createCanvasSyncBridge(options: CanvasSyncBridgeOptions): CanvasSyncBridge {
  const session = createCanvasSyncSession({
    document: options.document,
    host: options.host,
    // The capability registry, verbatim. What sync carries is derived from it
    // at runtime, per pairing — there is no second list here, and adding a row
    // to the registry is the whole edit that changes what crosses.
    registry: CAPABILITIES,
    capabilityHost: CRYSTAL_CAPABILITY_HOST,
    records: options.records,
    ...(options.liveTickMs === undefined ? {} : { liveTickMs: options.liveTickMs }),
    ...(options.onPairingsChanged === undefined ? {} : { onPairingsChanged: options.onPairingsChanged }),
    ...(options.onAdoptionProposed === undefined ? {} : { onAdoptionProposed: options.onAdoptionProposed }),
    ...(options.onReturnRequested === undefined ? {} : { onReturnRequested: options.onReturnRequested }),
    // The reverse direction: a change a person makes in Crystal has no inbound
    // frame to answer, so the session pushes. Fire and forget, like the relay
    // below — whether a pairing has anyone to send TO is the session's own
    // bookkeeping, which `onClose` keeps current.
    //
    // Fire and forget is not the same as fire and never find out. This was a
    // bare `void` with no `.catch`, which made the ONE call carrying every
    // outbound edit the one call whose failure left no trace anywhere — the
    // relay below has been traced since it was written. Nothing is retried
    // here, for the same reason it is not there: the session's baseline only
    // advances on success, so the next change derives the same work again.
    send: (connectionId, message) => {
      const failed = (cause: unknown): void =>
        reportFailure(
          'canvas-sync.push-failed',
          `a "${message.kind}" frame could not be pushed to connection ${connectionId}`,
          { connectionId, kind: message.kind },
          cause,
        );
      // A `try` AROUND the chain as well as a `.catch` on it, because the two
      // catch different halves of one call and only one half was covered.
      // `encodeFrame` and the shell's `send` are both evaluated while the chain
      // is being BUILT — before there is a promise to reject — so anything
      // either of them throws synchronously went straight past a `.catch` whose
      // whole purpose was to notice it.
      try {
        void options.bridge.send(connectionId, encodeFrame(message)).catch(failed);
      } catch (cause) {
        failed(cause);
      }
    },
  });
  let unsubscribes: (() => void)[] = [];

  const relay = async (connectionId: string, frame: string): Promise<void> => {
    const replies = await session.receive(connectionId, frame);
    for (const reply of replies) {
      await options.bridge.send(connectionId, encodeFrame(reply));
    }
  };

  return {
    async start() {
      const started = await options.bridge.start(options.port ?? LOCAL_BRIDGE_PORT);
      unsubscribes = [
        options.bridge.onOpen((connection) => {
          // `resumed` travels because it is the one fact about a caller that the
          // caller did not supply: the shell knows whether a stored token or a
          // fresh pairing code got this connection through its gate, and that is
          // exactly the ticket's condition for asking a person before a pairing
          // is rebound.
          session.open(connection.connectionId, connection.sessionToken, connection.resumed);
          // The one place the `Origin` a caller claimed is written down. It is
          // never compared against anything — see `LocalBridgeConnectionV1`.
          devTrace('canvas-sync.connection-opened', () => ({
            connectionId: connection.connectionId,
            resumed: connection.resumed,
            observedOrigin: connection.origin,
          }));
        }),
        options.bridge.onFrame(({ connectionId, frame }) => {
          // A frame that cannot be handled is written down rather than
          // disappearing. It is not retried here: the session's baseline only
          // advances on success, so the client's next report derives the same
          // work again.
          void relay(connectionId, frame).catch((cause: unknown) => {
            reportFailure(
              'canvas-sync.frame-failed',
              `a frame from connection ${connectionId} could not be handled`,
              { connectionId },
              cause,
            );
          });
        }),
        options.bridge.onClose(({ connectionId }) => {
          session.close(connectionId);
          devTrace('canvas-sync.connection-closed', () => ({ connectionId }));
        }),
        options.bridge.onPairingBurned((burn) => {
          options.onPairingBurned?.(burn);
          // Written down as well as shown, because the panel's copy is gone the
          // moment the person presses for a new code, and a burst of these is
          // the shape of the attack rather than one instance of it.
          devTrace('canvas-sync.pairing-burned', () => ({
            codesBurned: burn.codesBurned,
            guesses: burn.guesses,
          }));
        }),
      ];
      devTrace('canvas-sync.listening', () => ({ port: started.port }));
      return started;
    },

    issuePairingCode: () => options.bridge.issuePairingCode(),

    pairings: () => session.pairings(),

    proposals: () => session.proposals(),

    decideAdoption: (proposalId, mode) => session.decideAdoption(proposalId, mode),

    returnRequests: () => session.returnRequests(),

    decideReturn: (requestId, allow) => session.decideReturn(requestId, allow),

    pause: (pairingId) => session.pause(pairingId),

    resume: (pairingId) => session.resume(pairingId),

    unpair: (pairingId) => session.unpair(pairingId),

    async stop() {
      for (const unsubscribe of unsubscribes) unsubscribe();
      unsubscribes = [];
      // Stopping the bridge must also stop watching the document. A pairing that
      // outlived its socket would go on reconciling every edit against a client
      // that cannot be reached, for as long as the editor stays open.
      session.dispose();
      await options.bridge.stop();
    },
  };
}
