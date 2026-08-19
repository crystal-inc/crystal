/**
 * The hook, on a shell that CAN listen.
 *
 * Two things only this level can show, and both were defects:
 *
 * 1. A cut computed ten minutes into a session has to reach the panel by
 *    itself. Refreshing on button presses is the same as not reporting it —
 *    nothing prompts a designer to press Refresh.
 * 2. A failed `start()` must not leave a live writer behind. Building the
 *    bridge restores every stored pairing and subscribes each one to its page,
 *    so dropping the reference on failure leaves a session writing into the
 *    document that nobody holds — and each retry adds another.
 */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { canvasSyncRecordsFor, type WorkspaceDoc } from '@repo/workspace';
import { pairingRecordKey, STORED_PAIRING_VERSION } from '@repo/canvas-sync/record';
import type { LocalBridgeHostV1 } from '@/platform';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useCanvasSync } from '@/features/canvas-sync';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient } from './_fakeCanvasClient';

/** The shell capability under test, swapped per case. */
const shell = vi.hoisted(() => ({ localBridge: undefined as LocalBridgeHostV1 | undefined }));

vi.mock('@/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform')>();
  return {
    ...actual,
    getClientHost: () => ({ ...actual.getClientHost(), localBridge: shell.localBridge }),
  };
});

/** Reads the hook's answer out where the DOM can be asked about it. */
function Probe() {
  const sync = useCanvasSync();
  return (
    <div>
      <button type='button' onClick={() => void sync.start()}>
        Start
      </button>
      <pre data-testid='cuts'>
        {sync.pairings
          .flatMap((pairing) => pairing.rejected.map((cut) => `${cut.name}:${cut.reason}`))
          .join('|')}
      </pre>
      <pre data-testid='error'>{sync.error ?? ''}</pre>
    </div>
  );
}

describe('useCanvasSync on a shell that can listen', () => {
  let doc: WorkspaceDoc;
  let pageId: string;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `canvas-sync-hook-${Math.random().toString(36).slice(2)}`,
    });
    pageId = doc.getPages()[0]!.id;
    useActivePageStore.setState({ activePageId: pageId });
  });

  afterEach(async () => {
    cleanup();
    shell.localBridge = undefined;
    useActivePageStore.setState({ activePageId: null });
    await doc.destroy();
  });

  const mount = () =>
    render(
      <WorkspaceDocProvider value={doc}>
        <Probe />
      </WorkspaceDocProvider>,
    );

  it('shows an element cut mid-session without anyone pressing Refresh', async () => {
    const bridge: FakeLocalBridge = fakeLocalBridge();
    shell.localBridge = bridge.host;
    mount();

    screen.getByRole('button', { name: 'Start' }).click();
    await waitFor(() => expect(bridge.started).toBe(true));

    const client = fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes: { 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } },
    });
    await client.pair();
    await bridge.settle();

    // Ten minutes later: something the registry has no way to create appears on
    // the paired page. Nothing here asks the hook for anything.
    await client.create('fig-2', { kind: 'polygon', index: 1, properties: { name: 'Star' } });
    await bridge.settle();

    await waitFor(() =>
      expect(screen.getByTestId('cuts').textContent).toBe('Star:UnsupportedNodeKind'),
    );
  });

  it('leaves no writer behind when start fails, however many times it is retried', async () => {
    // A pairing already in the document, so building the bridge restores it and
    // subscribes it to this page — which is what makes the orphan possible.
    canvasSyncRecordsFor(doc).write(pairingRecordKey(pageId, 'figma'), {
      version: STORED_PAIRING_VERSION,
      documentPageId: pageId,
      target: 'figma',
      pageKey: 'client-page',
      pageName: 'Cover',
      paused: false,
      documentChangedAt: 1,
      clientOfSync: {},
      documentOfSync: {},
      nodes: {},
    });

    shell.localBridge = {
      start: async () => {
        throw new Error('port 8787 is already in use');
      },
      stop: async () => undefined,
      issuePairingCode: async () => ({ code: 'X', expiresInMs: 1 }),
      send: async () => undefined,
      onOpen: () => () => undefined,
      onFrame: () => () => undefined,
      onClose: () => () => undefined,
    };
    mount();

    const button = screen.getByRole('button', { name: 'Start' });
    button.click();
    await waitFor(() => expect(screen.getByTestId('error').textContent).toContain('already in use'));
    button.click();
    await waitFor(() => expect(screen.getByTestId('error').textContent).toContain('already in use'));

    const before = JSON.stringify([...canvasSyncRecordsFor(doc).read()]);
    // A person goes on drawing. A session left alive would hear it through the
    // scene-graph observer it registered, and answer by persisting — through a
    // writer nobody holds a reference to.
    await doc.atomic('Draw', () => {
      doc.getPage(pageId)!.sceneGraph.addNode({
        id: 'drawn-1',
        type: 'rect',
        name: 'Drawn',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        },
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(JSON.stringify([...canvasSyncRecordsFor(doc).read()])).toBe(before);
  });
});
