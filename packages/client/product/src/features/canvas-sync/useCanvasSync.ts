/**
 * Canvas sync, as the editor sees it.
 *
 * The whole feature hangs off ONE question — does this shell have a local
 * bridge? The browser build omits the capability, so the hook cannot even be
 * asked to start there, and the panel says so plainly instead of offering a
 * button that would never connect.
 */

import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { CanvasSyncPairingStatus } from '@repo/canvas-sync/session';
import { getClientHost } from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { createCanvasSyncBridge, type CanvasSyncBridge } from './canvasSyncBridge';
import { createWorkspaceDocumentPort } from './workspaceDocumentPort';

/** Whether this shell can listen for a local client at all. */
export function canvasSyncAvailable(): boolean {
  return getClientHost().localBridge !== undefined;
}

export interface CanvasSyncPairingCode {
  readonly code: string;
  readonly expiresInMs: number;
}

export interface CanvasSyncState {
  readonly available: boolean;
  readonly port: number | null;
  readonly pairingCode: CanvasSyncPairingCode | null;
  readonly pairings: readonly CanvasSyncPairingStatus[];
  readonly error: string | null;
  start(): Promise<void>;
  stop(): Promise<void>;
  requestPairingCode(): Promise<void>;
  refresh(): void;
}

const HOST_IDENTITY = { name: 'Crystal', version: '1' } as const;

export function useCanvasSync(): CanvasSyncState {
  const doc = useWorkspaceDoc();
  const bridgeRef = useRef<CanvasSyncBridge | null>(null);
  const [port, setPort] = useState<number | null>(null);
  const [pairingCode, setPairingCode] = useState<CanvasSyncPairingCode | null>(null);
  const [pairings, setPairings] = useState<readonly CanvasSyncPairingStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const localBridge = getClientHost().localBridge;

  // Leaving the editor must not leave a socket listening.
  useMountEffect(() => () => {
    void bridgeRef.current?.stop();
    bridgeRef.current = null;
  });

  const refresh = useCallback(() => {
    setPairings(bridgeRef.current?.pairings() ?? []);
  }, []);

  const start = useCallback(async () => {
    if (localBridge === undefined || bridgeRef.current !== null) return;
    const bridge = createCanvasSyncBridge({
      bridge: localBridge,
      document: createWorkspaceDocumentPort({
        doc,
        currentPageId: () => useActivePageStore.getState().activePageId,
      }),
      host: HOST_IDENTITY,
    });
    bridgeRef.current = bridge;
    try {
      const started = await bridge.start();
      setPort(started.port);
      setError(null);
    } catch (cause) {
      bridgeRef.current = null;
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

  return {
    available: localBridge !== undefined,
    port,
    pairingCode,
    pairings,
    error,
    start,
    stop,
    requestPairingCode,
    refresh,
  };
}
