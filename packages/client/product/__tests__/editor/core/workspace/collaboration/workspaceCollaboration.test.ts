import { buildTextDocFragment, type NodeComponents } from '@repo/engine/nodes';
import { describe, expect, it, vi } from 'vitest';
import { createWorkspaceCollaboration } from '@/features/editor/core/workspace/collaboration/workspaceCollaboration';
import {
  MAX_COLLABORATION_PREVIEW_ENTRIES,
  MAX_COLLABORATION_SELECTED_NODES,
  type CollaborationServerFrame,
} from '@repo/api-contracts';

const snapshot = (clock = 1): CollaborationServerFrame => ({
  kind: 'collaboration',
  version: 1,
  documentId: 'doc',
  epoch: 'room-1',
  clock,
  event: 'snapshot',
  selfConnectionId: 'self',
  participants: [],
});
const peer = (clock: number, seq = clock): CollaborationServerFrame => ({
  kind: 'collaboration',
  version: 1,
  documentId: 'doc',
  epoch: 'room-1',
  clock,
  event: 'upsert',
  participant: {
    connectionId: 'peer',
    userId: 'user-2',
    state: {
      seq,
      profile: { displayName: 'Ada', color: '#12abef' },
      views: [
        {
          viewId: 'their-main',
          pageId: 'page-1',
          cursor: { x: 10, y: 20 },
          selectedNodeIds: ['node'],
          activity: 'active',
          gesture: {
            id: 'drag-1',
            seq,
            kind: 'drag',
            overrides: {
              node: {
                transform: {
                  x: 100,
                  y: 200,
                  width: 40,
                  height: 20,
                  rotation: 0,
                },
              },
            },
          },
        },
      ],
    },
  },
});
const receipt: CollaborationServerFrame = {
  kind: 'collaboration',
  version: 1,
  documentId: 'doc',
  epoch: 'room-1',
  clock: 3,
  event: 'receipt',
  receipt: {
    connectionId: 'peer',
    viewId: 'their-main',
    gestureId: 'drag-1',
    updateId: 'commit-1',
    generation: 3,
    serverSeq: 9,
    stateHash: `sha256:${'a'.repeat(64)}`,
  },
};

describe('workspace collaboration ownership and causal projection', () => {
  it('keeps local gestures and keys isolated per view and document', () => {
    const doc = createWorkspaceCollaboration('doc');
    const other = createWorkspaceCollaboration('other');
    const main = doc.getView('main');
    const side = doc.getView('side');
    main.setLocalPresence({
      gestureId: 'one',
      kind: 'drag',
      nodeIds: ['n'],
      overrides: new Map(),
    });
    main.setLocalKey('plugin/draft', { secret: 'local' });
    expect(side.getLocalPresence()).toBeNull();
    expect(side.getKeyedPresences().size).toBe(0);
    expect(other.getView('main').getLocalPresence()).toBeNull();
    expect(doc.getLocalState().views).not.toContainEqual(
      expect.objectContaining({ secret: 'local' }),
    );
    doc.dispose();
    other.dispose();
  });

  it('shows a foreign view on the same page without requiring equal view IDs', () => {
    const doc = createWorkspaceCollaboration('doc');
    const main = doc.getView('main');
    doc.receive(snapshot());
    doc.receive(peer(2));
    expect(main.getRemoteCollaborators('page-1')).toMatchObject([
      { name: 'Ada', viewId: 'their-main', cursor: { x: 10, y: 20 } },
    ]);
    expect(main.getRemoteCollaborators('another-page')).toEqual([]);
    doc.dispose();
  });

  it('retains preview until its server-authenticated receipt is covered by applied canonical state', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView('main');
    doc.receive(snapshot());
    doc.receive(peer(2));
    doc.receive(receipt);
    expect(view.getRemoteCollaborators('page-1')[0]?.gesture?.gestureId).toBe(
      'drag-1',
    );
    doc.publishApplied({
      generation: 3,
      serverSequence: 8,
      stateHash: `sha256:${'b'.repeat(64)}`,
    });
    expect(view.getRemoteCollaborators('page-1')[0]?.gesture).toBeDefined();
    doc.publishApplied({
      generation: 3,
      serverSequence: 9,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    expect(view.getRemoteCollaborators('page-1')[0]?.gesture).toBeUndefined();
    doc.receive(peer(4, 2));
    expect(view.getRemoteCollaborators('page-1')[0]?.gesture).toBeUndefined();
    doc.dispose();
  });

  it('accepts an out-of-order update for a different peer but not a stale same-peer frame', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(peer(7));
    const second = peer(6);
    if (second.event !== 'upsert') throw new Error('fixture');
    second.participant.connectionId = 'second';
    doc.receive(second);
    doc.receive(peer(5));
    expect(doc.getSnapshot()).toHaveLength(2);
    expect(
      doc
        .getView('main')
        .getRemoteCollaborators('page-1')
        .find((p) => p.connectionId === 'peer')
        ?.gesture?.overrides.get('node')?.transform?.x,
    ).toBe(100);
    doc.dispose();
  });

  it('keeps a finishing local preview associated with the immutable queued update ID', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView('main');
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: ['node'],
    });
    view.setLocalPresence({
      gestureId: 'local-drag',
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map([
        [
          'node',
          { transform: { x: 3, y: 4, width: 20, height: 20, rotation: 0 } },
        ],
      ]),
    });
    const end = view.beginAuthoredCommit('local-drag');
    expect(doc.captureQueuedUpdate('actual-update-id')).toEqual({
      viewId: 'main',
      gestureId: 'local-drag',
    });
    end();
    view.setLocalPresence(null);
    expect(view.getLocalPresence()).toBeNull();
    expect(doc.getLocalState().views[0]?.gesture?.id).toBe('local-drag');
    doc.dispose();
  });

  it('retracts peers and stops publishing when connection or view is retired', () => {
    const doc = createWorkspaceCollaboration('doc');
    const send = vi.fn();
    const detach = doc.attachTransport(send);
    const view = doc.getView('main');
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: { x: 2, y: 3 },
      selectedNodeIds: [],
    });
    doc.receive(snapshot());
    doc.receive(peer(2));
    doc.connectionLost();
    expect(doc.getSnapshot()).toEqual([]);
    detach();
    send.mockClear();
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    expect(send).not.toHaveBeenCalled();
    doc.dispose();
    view.setLocalPresence(null);
    expect(doc.getSnapshot()).toEqual([]);
  });
  it('does not regress a newer peer or revive a leave when a delayed snapshot arrives', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(peer(8));
    const delayed = snapshot(7);
    if (delayed.event !== 'snapshot') throw new Error('fixture');
    doc.receive(delayed);
    expect(doc.getSnapshot()).toHaveLength(1);
    doc.receive({
      kind: 'collaboration',
      version: 1,
      documentId: 'doc',
      epoch: 'room-1',
      clock: 10,
      event: 'leave',
      connectionId: 'peer',
    });
    const stalePeer = peer(9);
    if (stalePeer.event !== 'upsert') throw new Error('fixture');
    doc.receive({
      ...delayed,
      clock: 9,
      participants: [stalePeer.participant],
    });
    expect(doc.getSnapshot()).toEqual([]);
    doc.dispose();
  });

  it('keeps React roster snapshot identity stable while a collaborator moves', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(peer(2));
    const roster = doc.getRoster();
    doc.receive(peer(3));
    expect(doc.getRoster()).toBe(roster);
    doc.dispose();
  });

  it('keeps oversized authored previews out of transport without denying durable edits', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView();
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    view.publishLocalScenePreview({
      previewId: 'large',
      overrides: new Map(
        Array.from({ length: 4097 }, (_, i) => [
          `node-${i}`,
          { transform: { x: i } },
        ]),
      ),
      ghosts: [],
      hiddenNodeIds: [],
      reparents: [],
      reorders: [],
    });
    expect(() => doc.getLocalState()).not.toThrow();
    expect(doc.getLocalState().views[0]?.gesture).toBeUndefined();
    doc.dispose();
  });

  it('holds a finishing preview when the sender clears it before this receiver applies replay', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(peer(2));
    doc.receive(receipt);
    const clear = peer(4);
    if (clear.event !== 'upsert') throw new Error('fixture');
    delete clear.participant.state.views[0]!.gesture;
    doc.receive(clear);
    expect(
      doc
        .getView()
        .getRemoteCollaborators('page-1')
        .some((remote) => remote.gesture?.gestureId === 'drag-1'),
    ).toBe(true);
    doc.publishApplied({
      generation: 3,
      serverSequence: 9,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    expect(
      doc
        .getView()
        .getRemoteCollaborators('page-1')
        .every((remote) => !remote.gesture),
    ).toBe(true);
    doc.dispose();
  });

  it('advertises accepted-pending A beside new B, retaining A on its original page', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView();
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: ['node'],
    });
    view.setLocalPresence({
      gestureId: 'A',
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map([
        [
          'node',
          { transform: { x: 5, y: 4, width: 20, height: 20, rotation: 0 } },
        ],
      ]),
    });
    const end = view.beginAuthoredCommit('A');
    doc.captureQueuedUpdate('update-A');
    end();
    view.setLocalPresence(null);
    view.publishLocalViewState({
      pageId: 'page-2',
      cursor: null,
      selectedNodeIds: [],
    });
    view.setLocalPresence({
      gestureId: 'B',
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map(),
    });
    expect(doc.getLocalState().views[0]).toMatchObject({
      pageId: 'page-2',
      gesture: { id: 'B' },
      pendingGestures: [{ pageId: 'page-1', gesture: { id: 'A' } }],
    });
    doc.dispose();
  });

  it('keeps pending A before its delayed receipt while new B is active', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(peer(2));
    const next = peer(4);
    if (next.event !== 'upsert') throw new Error('fixture');
    const view = next.participant.state.views[0]!;
    view.pendingGestures = [{ pageId: view.pageId, gesture: view.gesture! }];
    view.gesture = {
      id: 'B',
      seq: 1,
      kind: 'drag',
      overrides: {
        other: {
          transform: { x: 7, y: 0, width: 20, height: 20, rotation: 0 },
        },
      },
    };
    doc.receive(next);
    expect(
      doc
        .getView()
        .getRemoteCollaborators('page-1')
        .map((remote) => remote.gesture?.gestureId),
    ).toEqual(['drag-1', 'B']);
    doc.receive(receipt);
    expect(
      doc
        .getView()
        .getRemoteCollaborators('page-1')
        .map((remote) => remote.gesture?.gestureId),
    ).toEqual(['drag-1', 'B']);
    doc.publishApplied({
      generation: 3,
      serverSequence: 9,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    expect(
      doc
        .getView()
        .getRemoteCollaborators('page-1')
        .some((remote) => remote.gesture?.gestureId === 'drag-1'),
    ).toBe(false);
    doc.dispose();
  });
  it('captures the final preview before an asynchronous action emits its first update', () => {
    const doc = createWorkspaceCollaboration('doc'),
      view = doc.getView();
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    view.setLocalPresence({
      gestureId: 'A',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    });
    const end = view.beginAuthoredCommit('A');
    view.setLocalPresence(null);
    view.publishLocalViewState({
      pageId: 'page-2',
      cursor: null,
      selectedNodeIds: [],
    });
    view.setLocalPresence({
      gestureId: 'B',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    });
    doc.captureQueuedUpdate('late-A');
    end();
    expect(doc.getLocalState().views[0]?.pendingGestures).toMatchObject([
      { pageId: 'page-1', gesture: { id: 'A' } },
    ]);
    doc.dispose();
  });

  it('combines world drag movement with its authored topology preview in one frame', () => {
    const doc = createWorkspaceCollaboration('doc'),
      view = doc.getView();
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: ['node'],
    });
    view.setLocalPresence({
      gestureId: 'drag-A',
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map([
        [
          'node',
          { transform: { x: 140, y: 30, width: 20, height: 20, rotation: 0 } },
        ],
      ]),
    });
    view.publishLocalScenePreview({
      previewId: 'drag-A',
      overrides: new Map([['sibling', { transform: { x: 55 } }]]),
      ghosts: [],
      hiddenNodeIds: [],
      reparents: [{ nodeId: 'node', parentId: 'frame' }],
      reorders: [],
    });
    const wire = doc.getLocalState().views[0]?.gesture;
    expect(wire).toMatchObject({
      id: 'drag-A',
      kind: 'drag',
      overrides: { node: { transform: { x: 140 } } },
      sceneOverrides: { sibling: { transform: { x: 55 } } },
      reparents: [{ nodeId: 'node', parentId: 'frame' }],
    });
    doc.dispose();
  });

  it('preserves complete topology and movement while either authored channel clears before ACK', () => {
    const doc = createWorkspaceCollaboration('doc'),
      view = doc.getView();
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: ['node'],
    });
    view.setLocalPresence({
      gestureId: 'drag-A',
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map([
        [
          'node',
          { transform: { x: 140, y: 30, width: 20, height: 20, rotation: 0 } },
        ],
      ]),
    });
    view.publishLocalScenePreview({
      previewId: 'drag-A',
      overrides: new Map([['sibling', { transform: { x: 55 } }]]),
      ghosts: [],
      hiddenNodeIds: [],
      reparents: [{ nodeId: 'node', parentId: 'frame' }],
      reorders: [],
    });
    const end = view.beginAuthoredCommit('drag-A');
    doc.captureQueuedUpdate('last');
    end();
    view.setLocalPresence(null);
    expect(doc.getLocalState().views[0]?.gesture).toMatchObject({
      kind: 'drag',
      overrides: { node: { transform: { x: 140 } } },
      sceneOverrides: { sibling: { transform: { x: 55 } } },
    });
    // One authored owner clears before the remaining topology owner releases.
    view.publishLocalScenePreview({
      previewId: 'drag-A',
      overrides: new Map(),
      ghosts: [],
      hiddenNodeIds: [],
      reparents: [{ nodeId: 'node', parentId: 'frame' }],
      reorders: [],
    });
    expect(doc.getLocalState().views[0]?.gesture).toMatchObject({
      kind: 'drag',
      overrides: { node: { transform: { x: 140 } } },
      sceneOverrides: { sibling: { transform: { x: 55 } } },
    });
    view.publishLocalScenePreview(null);
    expect(doc.getLocalState().views[0]?.gesture).toMatchObject({
      kind: 'drag',
      overrides: { node: { transform: { x: 140 } } },
      sceneOverrides: { sibling: { transform: { x: 55 } } },
    });
    doc.dispose();
  });
});

describe('global authored body routing', () => {
  const globalPeer = (clock: number): CollaborationServerFrame => {
    const frame = peer(clock);
    if (frame.event !== 'upsert') throw new Error('fixture');
    frame.participant.state.views[0]!.gesture = {
      id: 'drag-1',
      seq: clock,
      kind: 'scene',
      overrides: {},
      pageScenes: [
        {
          pageId: 'page-1',
          scene: { overrides: { node: { transform: { width: 120 } } } },
        },
        {
          pageId: 'page-2',
          scene: { overrides: { node: { transform: { width: 240 } } } },
        },
      ],
    };
    return frame;
  };
  it('paints addressed bodies on other pages without moving view chrome there', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(globalPeer(2));
    const a = doc.remoteCollaborators('page-1')[0]!;
    const b = doc.remoteCollaborators('page-2')[0]!;
    expect(a.cursor).toEqual({ x: 10, y: 20 });
    expect(a.scenePreview?.overrides.get('node')?.transform?.width).toBe(120);
    expect(b.cursor).toBeNull();
    expect(b.selectedNodeIds).toEqual([]);
    expect(b.scenePreview?.overrides.get('node')?.transform?.width).toBe(240);
    expect(doc.remoteCollaborators('page-3')).toEqual([]);
    expect(doc.getRoster()).toHaveLength(1);
    doc.dispose();
  });
  it('invalidates only active view edits on page change and connection/disposal, with owned subscription cleanup', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView('main');
    const listener = vi.fn();
    const unsubscribe = view.subscribeLocalEditInvalidation(listener);
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: { x: 1, y: 2 },
      selectedNodeIds: [],
    });
    expect(listener).not.toHaveBeenCalled();
    view.publishLocalViewState({
      pageId: 'page-2',
      cursor: null,
      selectedNodeIds: [],
    });
    expect(listener).toHaveBeenCalledTimes(1);
    doc.connectionLost();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    doc.dispose();
    expect(listener).toHaveBeenCalledTimes(2);
  });
  it('lets a new numeric gesture replace an older active document preview', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView('main');
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    view.publishLocalDocumentPreview({
      previewId: 'token-a',
      pages: new Map(),
    });
    view.publishLocalAuthoredEdit({
      gestureId: 'drag-b',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    });
    expect(doc.getLocalState().views[0]?.gesture?.id).toBe('drag-b');
    doc.dispose();
  });
  it('freezes all local pages into one queued receipt and survives access cancellation and page switch', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView('main');
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    const frame = (width: number) => ({
      overrides: new Map([['node', { transform: { width } }]]),
      ghosts: [],
      hiddenNodeIds: [],
      reparents: [],
      reorders: [],
    });
    view.publishLocalDocumentPreview({
      previewId: 'global-token',
      pages: new Map([
        ['page-1', frame(120)],
        ['page-2', frame(240)],
      ]),
    });
    expect(doc.getLocalState().views).toHaveLength(1);
    expect(doc.getLocalState().views[0]?.gesture?.pageScenes).toHaveLength(2);
    const end = view.beginAuthoredCommit('global-token');
    expect(doc.captureQueuedUpdate('global-update')).toEqual({
      viewId: 'main',
      gestureId: 'global-token',
    });
    end();
    doc.cancelLocalEdits();
    view.publishLocalViewState({
      pageId: 'page-3',
      cursor: null,
      selectedNodeIds: [],
    });
    expect(
      doc.getLocalState().views[0]?.pendingGestures?.[0]?.gesture.pageScenes,
    ).toHaveLength(2);
    expect(doc.getLocalState().views[0]?.pendingGestures?.[0]?.gesture.id).toBe(
      'global-token',
    );
    doc.dispose();
  });
  it('does not lose a retained page when a same-ID frame shrinks after receipt', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(globalPeer(2));
    doc.receive(receipt);
    const reduced = globalPeer(4);
    if (reduced.event !== 'upsert') throw new Error('fixture');
    reduced.participant.state.views[0]!.gesture!.pageScenes!.splice(1, 1);
    reduced.participant.state.views[0]!.gesture!.pageScenes![0]!.scene.overrides.node!.transform =
      { width: 150 };
    doc.receive(reduced);
    expect(
      doc.remoteCollaborators('page-2')[0]?.scenePreview?.overrides.get('node')
        ?.transform?.width,
    ).toBe(240);
    expect(
      doc.remoteCollaborators('page-1')[0]?.scenePreview?.overrides.get('node')
        ?.transform?.width,
    ).toBe(150);
    doc.dispose();
  });
  it('omits an oversized new gesture without clearing an admitted queued multi-page gesture before receipt', () => {
    const doc = createWorkspaceCollaboration('doc');
    const view = doc.getView('main');
    view.publishLocalViewState({
      pageId: 'page-1',
      cursor: null,
      selectedNodeIds: [],
    });
    const pages = new Map([
      [
        'page-2',
        {
          overrides: new Map(
            Array.from({ length: 16 }, (_, index) => [
              `text-${index}`,
              {
                text: {
                  doc: buildTextDocFragment([
                    { runs: [{ text: 'x'.repeat(8500), marks: [] }] },
                  ]),
                },
              },
            ]),
          ),
          ghosts: [],
          hiddenNodeIds: [],
          reparents: [],
          reorders: [],
        },
      ],
    ]);
    view.publishLocalDocumentPreview({ previewId: 'a', pages });
    expect(doc.getLocalState().views[0]?.gesture?.id).toBe('a');
    const end = view.beginAuthoredCommit('a');
    doc.captureQueuedUpdate('update-a');
    end();
    view.publishLocalDocumentPreview(null);
    view.publishLocalDocumentPreview({ previewId: 'b', pages });
    const secondEnd = view.beginAuthoredCommit('b');
    doc.captureQueuedUpdate('update-b');
    secondEnd();
    const admitted = doc.getLocalState();
    expect(admitted.views[0]?.gesture).toBeUndefined();
    expect(
      admitted.views[0]?.pendingGestures?.map((entry) => entry.gesture.id),
    ).toEqual(['a']);
    expect(
      admitted.views[0]?.pendingGestures?.[0]?.gesture.pageScenes,
    ).toHaveLength(1);
    doc.dispose();
  });
  it('retains every page through receipt-before-apply and sender page switch until exact coverage', () => {
    const doc = createWorkspaceCollaboration('doc');
    doc.receive(snapshot());
    doc.receive(globalPeer(2));
    doc.receive(receipt);
    const clear = peer(4);
    if (clear.event !== 'upsert') throw new Error('fixture');
    clear.participant.state.views[0]!.pageId = 'page-3';
    delete clear.participant.state.views[0]!.gesture;
    doc.receive(clear);
    expect(
      doc.remoteCollaborators('page-2')[0]?.scenePreview?.overrides.get('node')
        ?.transform?.width,
    ).toBe(240);
    doc.publishApplied({
      generation: 3,
      serverSequence: 9,
      stateHash: `sha256:${'b'.repeat(64)}`,
    });
    expect(doc.remoteCollaborators('page-2')).toHaveLength(1);
    doc.publishApplied({
      generation: 3,
      serverSequence: 9,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    expect(doc.remoteCollaborators('page-2')).toEqual([]);
    expect(doc.remoteCollaborators('page-1')).toEqual([]);
    doc.dispose();
  });
});

it('retains the admitted queued preview without encoding an over-budget terminal gesture', () => {
  const doc = createWorkspaceCollaboration('budget-regression');
  const view = doc.getView('main');
  view.publishLocalViewState({
    pageId: 'page',
    cursor: { x: 1, y: 2 },
    selectedNodeIds: ['node0'],
  });
  view.setLocalPresence({
    gestureId: 'A',
    kind: 'drag',
    nodeIds: ['node0'],
    overrides: new Map([
      [
        'node0',
        { transform: { x: 1, y: 2, width: 20, height: 10, rotation: 0 } },
      ],
    ]),
  });
  const end = view.beginAuthoredCommit('A');
  doc.captureQueuedUpdate('pending-A');
  try {
    const admitted = doc.getLocalState().views[0]!.gesture;
    let bodyReads = 0;
    const overrides = new Map<string, Partial<NodeComponents>>();
    for (let index = 0; index <= MAX_COLLABORATION_PREVIEW_ENTRIES; index++)
      overrides.set('node' + index, {
        get transform() {
          bodyReads++;
          return { x: index, y: 2, width: 20, height: 10, rotation: 0 };
        },
      });
    view.setLocalPresence({
      gestureId: 'A',
      kind: 'drag',
      nodeIds: [...overrides.keys()],
      overrides,
    });
    expect(doc.getLocalState().views[0]!.gesture).toEqual(admitted);
    view.setLocalPresence(null);
    expect(doc.getLocalState().views[0]!.gesture).toEqual(admitted);
    expect(bodyReads).toBe(0);
  } finally {
    end();
    doc.dispose();
  }
});

it('skips only unqueued preview bodies when the selection header exceeds its protocol limit', () => {
  const doc = createWorkspaceCollaboration('header-budget');
  const view = doc.getView('main');
  let bodyReads = 0;
  const presence = (gestureId: string, x: number) => ({
    gestureId,
    kind: 'drag' as const,
    nodeIds: ['node0'],
    overrides: new Map([
      [
        'node0',
        {
          get transform() {
            bodyReads++;
            return { x, y: 2, width: 20, height: 10, rotation: 0 };
          },
        },
      ],
    ]),
  });
  view.publishLocalViewState({
    pageId: 'page',
    cursor: { x: 1, y: 2 },
    selectedNodeIds: Array.from(
      { length: MAX_COLLABORATION_SELECTED_NODES },
      (_, i) => 'node' + i,
    ),
  });
  view.setLocalPresence(presence('A', 1));
  expect(
    doc.getLocalState().views[0]?.gesture?.overrides.node0?.transform,
  ).toMatchObject({ x: 1 });
  expect(bodyReads).toBeGreaterThan(0);
  const end = view.beginAuthoredCommit('A');
  doc.captureQueuedUpdate('pending-A');
  try {
    view.publishLocalViewState({
      pageId: 'page',
      cursor: { x: 1, y: 2 },
      selectedNodeIds: Array.from(
        { length: MAX_COLLABORATION_SELECTED_NODES + 1 },
        (_, i) => 'node' + i,
      ),
    });
    view.setLocalPresence(presence('A', 2));
    bodyReads = 0;
    expect(
      doc.getLocalState().views[0]?.gesture?.overrides.node0?.transform,
    ).toMatchObject({ x: 2 });
    expect(bodyReads).toBeGreaterThan(0);
    view.setLocalPresence(presence('B', 3));
    bodyReads = 0;
    expect(doc.getLocalState().views).toEqual([
      {
        viewId: 'main',
        pageId: 'page',
        cursor: null,
        selectedNodeIds: [],
        activity: 'idle',
        pendingGestures: [
          {
            pageId: 'page',
            gesture: {
              id: 'A',
              seq: 1,
              kind: 'drag',
              overrides: {
                node0: {
                  transform: { x: 1, y: 2, width: 20, height: 10, rotation: 0 },
                },
              },
            },
          },
        ],
      },
    ]);
    expect(bodyReads).toBe(0);
  } finally {
    end();
    doc.dispose();
  }
});
