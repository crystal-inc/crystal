/**
 * Canvas sync, as the editor sees it.
 *
 * The whole feature hangs off ONE question — does this shell have a local
 * bridge? `ClientHost.localBridge` is OPTIONAL, which is the codebase's way of
 * saying "this shell may not be able to do that", and it is a stronger statement
 * than an implementation that throws: an absent optional property cannot be
 * called at all, so a build that omits it cannot compile a call to the sync
 * entry point rather than failing at runtime in front of a designer.
 *
 * Two shells omit it, for two different reasons, and both are stated at their
 * own composition root: the browser cannot listen on a socket at all, and iOS
 * reclaims one the moment the application goes to the background.
 *
 * What the product does with the absence is report it as a TYPED unavailability
 * carrying a reason, so the panel can say something a designer can act on
 * instead of showing a control that could never work.
 */

import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type {
  CanvasSyncPairingStatus,
  CanvasSyncProposal,
  CanvasSyncReturnRequest,
} from '@repo/canvas-sync/session';
import type { PageAdoption } from '@repo/canvas-sync/protocol';
import { getClientHost } from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { canvasSyncRecordsFor } from '@repo/workspace';
import { createCanvasSyncBridge, type CanvasSyncBridge } from './canvasSyncBridge';
import { authoredEditGesture } from './authoredEditGesture';
import { describePairingBurn, type CanvasSyncPairingBurnNotice } from './pairingBurn';
import { createWorkspaceDocumentPort } from './workspaceDocumentPort';

export interface CanvasSyncPairingCode {
  readonly code: string;
  readonly expiresInMs: number;
}

/**
 * Why canvas sync cannot run here.
 *
 * A closed set with exactly one member today, and typed rather than a bare
 * boolean so that the surface which reports it has to say something: a spinner
 * that never resolves, or a button that silently does nothing, is the failure
 * this replaces.
 *
 * There is one member because the product genuinely knows one thing — the shell
 * did not offer the capability. WHY a given shell omits it is knowledge that
 * belongs to that shell's composition root, and each states it there.
 */
export type CanvasSyncUnavailableReason = 'ShellCannotListen';

export interface CanvasSyncUnavailable {
  readonly reason: CanvasSyncUnavailableReason;
  /** One sentence a designer reads. */
  readonly detail: string;
}

export interface CanvasSyncState {
  /**
   * Why sync cannot run here, or `null` when it can.
   *
   * Not a boolean: a surface handed `false` can only hide a button, and hiding
   * is how a feature that "does not work on this machine" becomes a feature
   * nobody can find out about.
   */
  readonly unavailable: CanvasSyncUnavailable | null;
  readonly port: number | null;
  readonly pairingCode: CanvasSyncPairingCode | null;
  /**
   * The last pairing window that was cancelled because something guessed at it,
   * and which the person has not answered by asking for a new code.
   *
   * `null` is the resting state, and it is the state this feature was stuck in:
   * the shell has announced every burn since the cap was introduced, and nothing
   * anywhere listened. A designer whose window was attacked saw a code that had
   * silently stopped working, pressed for another, watched that one die too, and
   * was never told why — which is the one outcome the only gate on a document
   * must never produce.
   */
  readonly pairingBurn: CanvasSyncPairingBurnNotice | null;
  readonly pairings: readonly CanvasSyncPairingStatus[];
  /**
   * First pairings the other tool asked for that would REMOVE content here, and
   * which nothing has acted on.
   *
   * The half of this feature that used to be missing entirely: the direction of
   * a first pairing was chosen in the plugin, and this document's own surface
   * said nothing and asked nothing. Empty is the resting state.
   */
  readonly proposals: readonly CanvasSyncProposal[];
  /**
   * Files that have been paired with this document before and are asking to
   * come back, which nothing has acted on.
   *
   * The second question this feature can put to a person here, and the one that
   * replaced a rule nobody could satisfy: returning without a code used to turn
   * on the client proving WHICH file it was, which needs a Figma capability the
   * public Community build cannot have. A press works on every build. Empty is
   * the resting state.
   */
  readonly returnRequests: readonly CanvasSyncReturnRequest[];
  readonly error: string | null;
  start(): Promise<void>;
  stop(): Promise<void>;
  requestPairingCode(): Promise<void>;
  pause(pairingId: string): void;
  resume(pairingId: string): Promise<void>;
  unpair(pairingId: string): void;
  /**
   * Answer one proposal: pair in this mode, or `null` to refuse and pair at all.
   *
   * Nothing was written when the proposal was made — no pairing, no record, no
   * edit — so refusing is not an undo. Both files are exactly as they were.
   */
  decideAdoption(proposalId: string, mode: PageAdoption | null): Promise<void>;
  /**
   * Answer one return: let this file back onto its pairing, or turn it away.
   *
   * Nothing was bound when it asked, so `false` is not an undo — the pairing is
   * exactly as it was and neither file has been touched.
   */
  decideReturn(requestId: string, allow: boolean): Promise<void>;
  refresh(): void;
}

const HOST_IDENTITY = { name: 'Crystal', version: '1' } as const;

/**
 * What a caught cause says to a person, whatever kind of thing it turned out to
 * be.
 *
 * One function rather than the four copies of this ternary that grew up beside
 * each other, and the reason is not tidiness: every press in this hook reports
 * through the same `error`, and four spellings of "turn a cause into words" are
 * four places for one of them to start reporting `[object Object]` while the
 * other three go on looking fine.
 */
const readableCause = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const SHELL_CANNOT_LISTEN: CanvasSyncUnavailable = {
  reason: 'ShellCannotListen',
  detail:
    'Canvas sync connects to a design tool running on this machine, which needs a shell that can listen for a local connection. This one cannot. Open Crystal in the desktop app on a Mac to use it.',
};

export function useCanvasSync(): CanvasSyncState {
  const doc = useWorkspaceDoc();
  const bridgeRef = useRef<CanvasSyncBridge | null>(null);
  const [port, setPort] = useState<number | null>(null);
  const [pairingCode, setPairingCode] = useState<CanvasSyncPairingCode | null>(null);
  const [pairingBurn, setPairingBurn] = useState<CanvasSyncPairingBurnNotice | null>(null);
  const [pairings, setPairings] = useState<readonly CanvasSyncPairingStatus[]>([]);
  const [proposals, setProposals] = useState<readonly CanvasSyncProposal[]>([]);
  const [returnRequests, setReturnRequests] = useState<readonly CanvasSyncReturnRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  const localBridge = getClientHost().localBridge;

  /*
   * A pairing can take the page the designer is LOOKING AT, and nothing here
   * has to defend against it.
   *
   * Adopting the other side rebuilds this document's pages from it, and a page's
   * correspondence exists only because the pairing created it — there is no rule
   * that keeps the page somebody happened to have open, because any such rule
   * would be a positional guess, and a mis-paired page moves everything on it.
   * So the page can go.
   *
   * `attachActivePageGuard` in `useBootstrapWorkspace` already answers that, on
   * `doc.subscribePages`, for every page removal whoever made it — its own
   * comment says it is centralized there so that consumers "can read the store
   * directly without each one having to defend against staleness". A pairing
   * removing a page is one of those removals and needs no second guard.
   */

  // Leaving the editor must not leave a socket listening.
  useMountEffect(() => () => {
    void bridgeRef.current?.stop();
    bridgeRef.current = null;
  });

  const refresh = useCallback(() => {
    setPairings(bridgeRef.current?.pairings() ?? []);
    setProposals(bridgeRef.current?.proposals() ?? []);
    setReturnRequests(bridgeRef.current?.returnRequests() ?? []);
  }, []);

  const start = useCallback(async () => {
    if (localBridge === undefined || bridgeRef.current !== null) return;
    // Named before the bridge exists so the push below can check that the
    // bridge it is speaking for is still the one this hook holds. A late frame
    // from a bridge we have since stopped must not repopulate the panel.
    //
    // Nothing is announced before the assignment two statements down: building
    // a session restores its pairings and subscribes them, and neither of those
    // announces — the first push comes from `start()`, `open()` or a frame.
    let mine: CanvasSyncBridge | null = null;
    const bridge = createCanvasSyncBridge({
      bridge: localBridge,
      // A pairing binds the whole document, so the port needs no idea of which
      // page the designer is looking at — every page carries.
      // The gesture channel is handed in rather than reached for, so a port in
      // a test can be driven without a canvas — and so the one place that knows
      // how a presence override decodes stays the renderer's.
      document: createWorkspaceDocumentPort({ doc, liveGesture: authoredEditGesture() }),
      // The document is where a pairing is remembered, outside undo scope. Ask
      // for it here rather than inside the session, so the package that owns the
      // protocol never has to know what a Y.Doc is.
      records: canvasSyncRecordsFor(doc),
      host: HOST_IDENTITY,
      // What a designer most needs to hear — an element cut mid-session — is
      // exactly what nothing prompts them to press Refresh for. So the session
      // pushes and this only has to hold what it is told.
      onPairingsChanged: (next) => {
        if (mine !== null && bridgeRef.current === mine) setPairings(next);
      },
      // The one question this feature can ask a person, so it arrives the same
      // way every other status does — pushed. Nothing on this machine prompts
      // somebody to press Refresh while a client sits waiting on them.
      onAdoptionProposed: (next) => {
        if (mine !== null && bridgeRef.current === mine) setProposals(next);
      },
      // The other question, pushed for the same reason: a file asking to come
      // back arrives while somebody here is drawing, and nothing prompts them to
      // press Refresh.
      onReturnRequested: (next) => {
        if (mine !== null && bridgeRef.current === mine) setReturnRequests(next);
      },
      // Pushed like the three above, and for a sharper version of the same
      // reason: nothing about a burn happens where the designer is looking. The
      // guessing is in another application's tab, the cancellation is in the
      // shell, and the only visible consequence — a code that stops working — is
      // indistinguishable from having mistyped it.
      onPairingBurned: (burn) => {
        if (mine === null || bridgeRef.current !== mine) return;
        // The displayed code goes WITH the message, and that ordering is the
        // point rather than housekeeping. The shell burns every live code, so
        // whatever is on screen is dead; leaving it up beside "Valid for 120
        // seconds" would keep the panel making the exact claim that this whole
        // ticket exists to stop it making.
        setPairingCode(null);
        setPairingBurn(describePairingBurn(burn));
      },
    });
    mine = bridge;
    bridgeRef.current = bridge;
    try {
      const started = await bridge.start();
      setPort(started.port);
      setError(null);
      // A pairing restored from the document exists before any client connects,
      // and the designer is entitled to see it — including to unpair it with the
      // other tool closed.
      setPairings(bridge.pairings());
      setProposals(bridge.proposals());
      setReturnRequests(bridge.returnRequests());
    } catch (cause) {
      bridgeRef.current = null;
      // The session is ALIVE by now even though `start` failed: building the
      // bridge restored every stored pairing and subscribed each one to its
      // page, so every later edit would reach `persist` → `records.write` →
      // `transact` through a writer nobody holds a reference to — and each
      // retry (the port is taken, say) would add another. Dropping the
      // reference is not enough; it has to be stopped.
      await bridge.stop().catch(() => undefined);
      setError(readableCause(cause));
    }
  }, [doc, localBridge]);

  const stop = useCallback(async () => {
    const bridge = bridgeRef.current;
    bridgeRef.current = null;
    setPort(null);
    setPairingCode(null);
    setPairingBurn(null);
    setPairings([]);
    setProposals([]);
    setReturnRequests([]);
    // A press that FAILS has to say so, and this one is the sharpest case in the
    // hook: the panel reaches it as a bare `void sync.stop()`, and everything
    // above has ALREADY been cleared — so a shell that could not close its
    // socket left a panel reading "not started" over a listener that was still
    // listening, with the rejection going nowhere but an unhandled-promise
    // warning. `start` and `requestPairingCode` have always reported through
    // `error`; `stop` and `resume` were the pair that did not.
    try {
      await bridge?.stop();
      setError(null);
    } catch (cause) {
      setError(readableCause(cause));
    }
  }, []);

  const requestPairingCode = useCallback(async () => {
    const bridge = bridgeRef.current;
    if (!bridge) return;
    try {
      setPairingCode(await bridge.issuePairingCode());
      setError(null);
      // The notice describes the code that was cancelled, and that code has now
      // been replaced. Kept beside a live one it would read as "this one is
      // cancelled too", which is the opposite of what it says. It comes straight
      // back if the new code is burned as well — and THAT recurrence is what the
      // notice's own last sentence tells the person to watch for, so nothing is
      // lost by letting the first one go.
      setPairingBurn(null);
    } catch (cause) {
      setError(readableCause(cause));
    }
  }, []);

  const pause = useCallback(
    (pairingId: string) => {
      bridgeRef.current?.pause(pairingId);
      refresh();
    },
    [refresh],
  );

  const resume = useCallback(
    async (pairingId: string) => {
      // Reported for the same reason `stop` above is, and it is the same press:
      // the panel reaches this as a bare `void sync.resume(...)`, so a rejection
      // became an unhandled promise. Nothing on screen moved, the pairing stayed
      // paused, and the only thing left for the person to do was press Resume
      // again and watch it not work.
      try {
        await bridgeRef.current?.resume(pairingId);
        setError(null);
      } catch (cause) {
        setError(readableCause(cause));
      }
      // Either way. A resume that threw part-way still moved something, and the
      // panel should show what is true now rather than what it was showing
      // before the press.
      refresh();
    },
    [refresh],
  );

  const unpair = useCallback(
    (pairingId: string) => {
      bridgeRef.current?.unpair(pairingId);
      refresh();
    },
    [refresh],
  );

  const decideAdoption = useCallback(
    async (proposalId: string, mode: PageAdoption | null) => {
      await bridgeRef.current?.decideAdoption(proposalId, mode);
      refresh();
    },
    [refresh],
  );

  const decideReturn = useCallback(
    async (requestId: string, allow: boolean) => {
      await bridgeRef.current?.decideReturn(requestId, allow);
      refresh();
    },
    [refresh],
  );

  return {
    unavailable: localBridge === undefined ? SHELL_CANNOT_LISTEN : null,
    port,
    pairingCode,
    pairingBurn,
    pairings,
    proposals,
    returnRequests,
    error,
    start,
    stop,
    requestPairingCode,
    pause,
    resume,
    unpair,
    decideAdoption,
    decideReturn,
    refresh,
  };
}
