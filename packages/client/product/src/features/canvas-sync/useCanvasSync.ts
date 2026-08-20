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
import type { CanvasSyncPairingStatus } from '@repo/canvas-sync/session';
import { getClientHost } from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { canvasSyncRecordsFor } from '@repo/workspace';
import { createCanvasSyncBridge, type CanvasSyncBridge } from './canvasSyncBridge';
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
  readonly pairings: readonly CanvasSyncPairingStatus[];
  readonly error: string | null;
  start(): Promise<void>;
  stop(): Promise<void>;
  requestPairingCode(): Promise<void>;
  pause(pairingId: string): void;
  resume(pairingId: string): Promise<void>;
  unpair(pairingId: string): void;
  refresh(): void;
}

const HOST_IDENTITY = { name: 'Crystal', version: '1' } as const;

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
  const [pairings, setPairings] = useState<readonly CanvasSyncPairingStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const localBridge = getClientHost().localBridge;

  useMountEffect(() => {
    /**
     * A pairing can take the page the designer is LOOKING AT.
     *
     * Adopting the other side rebuilds this document's pages from it, and a
     * page's correspondence exists only because the pairing created it — there
     * is no rule that keeps the page somebody happened to have open, because any
     * such rule would be a positional guess, and a mis-paired page moves
     * everything on it. So the page can go, and the editor would be left
     * pointing at one the document no longer has.
     *
     * The same fallback `usePageActions.removePage` uses, applied to the pages
     * sync removes. It is here rather than in the port because which page a
     * person is viewing is client-local state the port deliberately knows
     * nothing about.
     */
    const stopWatchingPages = doc.subscribePages(() => {
      const { activePageId, setActivePageId } = useActivePageStore.getState();
      if (activePageId === null || doc.getPage(activePageId) !== undefined) return;
      setActivePageId(doc.getPages()[0]?.id ?? null);
    });

    // Leaving the editor must not leave a socket listening.
    return () => {
      stopWatchingPages();
      void bridgeRef.current?.stop();
      bridgeRef.current = null;
    };
  });

  const refresh = useCallback(() => {
    setPairings(bridgeRef.current?.pairings() ?? []);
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
      document: createWorkspaceDocumentPort({ doc }),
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
    } catch (cause) {
      bridgeRef.current = null;
      // The session is ALIVE by now even though `start` failed: building the
      // bridge restored every stored pairing and subscribed each one to its
      // page, so every later edit would reach `persist` → `records.write` →
      // `transact` through a writer nobody holds a reference to — and each
      // retry (the port is taken, say) would add another. Dropping the
      // reference is not enough; it has to be stopped.
      await bridge.stop().catch(() => undefined);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [doc, localBridge]);

  const stop = useCallback(async () => {
    const bridge = bridgeRef.current;
    bridgeRef.current = null;
    setPort(null);
    setPairingCode(null);
    setPairings([]);
    await bridge?.stop();
  }, []);

  const requestPairingCode = useCallback(async () => {
    const bridge = bridgeRef.current;
    if (!bridge) return;
    try {
      setPairingCode(await bridge.issuePairingCode());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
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
      await bridgeRef.current?.resume(pairingId);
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

  return {
    unavailable: localBridge === undefined ? SHELL_CANNOT_LISTEN : null,
    port,
    pairingCode,
    pairings,
    error,
    start,
    stop,
    requestPairingCode,
    pause,
    resume,
    unpair,
    refresh,
  };
}
