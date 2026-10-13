import { describe, expect, it } from 'vitest';
import {
  CollaborationClientFrameSchema,
  CollaborationServerFrameSchema,
  CollaborationStateSchema,
  CollaborationGestureSchema,
} from './collaboration';

const state = {
  seq: 1,
  profile: { displayName: 'Alice', color: '#aa33cc' },
  views: [
    {
      viewId: 'canvas-1',
      pageId: 'page-1',
      cursor: { x: 1, y: 2 },
      selectedNodeIds: ['node-1'],
      activity: 'active',
    },
  ],
};

describe('collaboration wire', () => {
  it('accepts page presence while refusing client supplied participant identity', () => {
    expect(
      CollaborationClientFrameSchema.parse({
        kind: 'collaboration',
        version: 1,
        documentId: 'doc-1',
        state,
      }),
    ).toEqual({
      kind: 'collaboration',
      version: 1,
      documentId: 'doc-1',
      state,
    });
    expect(
      CollaborationClientFrameSchema.safeParse({
        kind: 'collaboration',
        version: 1,
        documentId: 'doc-1',
        state,
        userId: 'someone-else',
      }).success,
    ).toBe(false);
  });
  it('bounds finite canvas coordinates, unique views and preview JSON', () => {
    expect(
      CollaborationStateSchema.safeParse({
        ...state,
        views: [{ ...state.views[0], cursor: { x: Infinity, y: 0 } }],
      }).success,
    ).toBe(false);
    expect(
      CollaborationStateSchema.safeParse({
        ...state,
        views: [state.views[0], state.views[0]],
      }).success,
    ).toBe(false);
    expect(
      CollaborationStateSchema.safeParse({
        ...state,
        views: [
          {
            ...state.views[0],
            gesture: {
              id: 'g-1',
              seq: 1,
              kind: 'move',
              overrides: { 'node-1': { transform: { x: NaN } } },
            },
          },
        ],
      }).success,
    ).toBe(false);
  });
  it('accepts bounded relative text positions and rejects spoofed or nonfinite caret metadata', () => {
    const textSelection = {
      nodeId: 'text-1',
      anchor: {
        type: { client: 42, clock: 7 },
        item: { client: 42, clock: 8 },
        assoc: -1,
      },
      head: { tname: 'text', assoc: 0 },
    };
    expect(
      CollaborationStateSchema.parse({
        ...state,
        views: [{ ...state.views[0]!, textSelection }],
      }).views[0]?.textSelection,
    ).toEqual(textSelection);
    expect(
      CollaborationStateSchema.safeParse({
        ...state,
        views: [
          {
            ...state.views[0]!,
            textSelection: {
              ...textSelection,
              head: { type: { client: Infinity, clock: 0 } },
            },
          },
        ],
      }).success,
    ).toBe(false);
  });
  it('carries a pending gesture on its original page without accepting client-authored receipts', () => {
    const gesture = {
      id: 'gesture-a',
      seq: 2,
      kind: 'reparent',
      overrides: {},
      reparents: [{ nodeId: 'node-1', parentId: 'frame-1', index: 'a1' }],
    };
    const pendingState = {
      ...state,
      views: [
        {
          ...state.views[0]!,
          pageId: 'page-2',
          pendingGestures: [{ pageId: 'page-1', gesture }],
        },
      ],
    };
    expect(
      CollaborationClientFrameSchema.parse({
        kind: 'collaboration',
        version: 1,
        documentId: 'doc-1',
        state: pendingState,
      }).state,
    ).toEqual(pendingState);
    const receipt = {
      connectionId: 'connection-1',
      viewId: 'canvas-1',
      gestureId: 'gesture-a',
      updateId: 'update-a',
      generation: 1,
      serverSeq: 1,
      stateHash: `sha256:${'a'.repeat(64)}`,
    };
    expect(
      CollaborationClientFrameSchema.safeParse({
        kind: 'collaboration',
        version: 1,
        documentId: 'doc-1',
        state: {
          ...pendingState,
          views: [
            {
              ...pendingState.views[0],
              pendingGestures: [
                {
                  pageId: 'page-1',
                  gesture: { ...gesture, finishing: receipt },
                },
              ],
            },
          ],
        },
      }).success,
    ).toBe(false);
  });
  it('gives a new connection an ordered snapshot with server participant identity', () => {
    expect(
      CollaborationServerFrameSchema.parse({
        kind: 'collaboration',
        version: 1,
        documentId: 'doc-1',
        epoch: 'epoch-1',
        clock: 4,
        event: 'snapshot',
        selfConnectionId: 'connection-2',
        participants: [
          { connectionId: 'connection-1', userId: 'user-1', state },
        ],
      }),
    ).toMatchObject({ event: 'snapshot', clock: 4 });
  });
  it('accepts compound world movement and bounded parent-local scene patches', () => {
    const gesture = {
      id: 'drag',
      seq: 1,
      kind: 'drag',
      overrides: { copy: { transform: { x: 140, y: 20 } } },
      sceneOverrides: { sibling: { transform: { x: 55 } } },
      ghosts: [],
      reparents: [{ nodeId: 'copy', parentId: 'frame', index: 'a1' }],
    };
    const frame = {
      kind: 'collaboration',
      version: 1,
      documentId: 'doc-1',
      state: { ...state, views: [{ ...state.views[0], gesture }] },
    };
    expect(
      CollaborationClientFrameSchema.parse(frame).state?.views[0]?.gesture,
    ).toEqual(gesture);
    expect(
      CollaborationClientFrameSchema.safeParse({
        ...frame,
        state: {
          ...frame.state,
          views: [
            {
              ...frame.state.views[0],
              gesture: {
                ...gesture,
                sceneOverrides: { sibling: { transform: { x: Infinity } } },
              },
            },
          ],
        },
      }).success,
    ).toBe(false);
  });
});

describe('page-addressed authored scene frames', () => {
  const scene = { overrides: { node: { transform: { width: 120 } } } };
  const gesture = {
    id: 'global-token',
    seq: 1,
    kind: 'scene',
    overrides: {},
    pageScenes: [
      { pageId: 'page-1', scene },
      { pageId: 'page-2', scene },
    ],
  };
  it('keeps multiple pages under one gesture identity', () => {
    expect(CollaborationGestureSchema.parse(gesture)).toEqual(gesture);
  });
  it('rejects duplicate pages and identity/receipt fields inside scene frames', () => {
    expect(
      CollaborationGestureSchema.safeParse({
        ...gesture,
        pageScenes: [gesture.pageScenes[0], gesture.pageScenes[0]],
      }).success,
    ).toBe(false);
    expect(
      CollaborationGestureSchema.safeParse({
        ...gesture,
        pageScenes: [{ pageId: 'page-1', scene: { ...scene, id: 'forged' } }],
      }).success,
    ).toBe(false);
  });
  it('refuses ambiguous legacy bodies beside a complete addressed frame', () => {
    expect(
      CollaborationGestureSchema.safeParse({
        ...gesture,
        overrides: { node: { transform: { width: 999 } } },
      }).success,
    ).toBe(false);
  });
  it('bounds all addressed pages and their aggregate entries', () => {
    const pages = Array.from({ length: 64 }, (_, i) => ({
      pageId: `page-${i}`,
      scene: {
        overrides: Object.fromEntries(
          Array.from({ length: 64 }, (_, j) => [
            `node-${j}`,
            { transform: { width: 120 } },
          ]),
        ),
      },
    }));
    expect(
      CollaborationGestureSchema.safeParse({ ...gesture, pageScenes: pages })
        .success,
    ).toBe(true);
    expect(
      CollaborationGestureSchema.safeParse({
        ...gesture,
        overrides: { extra: { transform: { width: 1 } } },
        pageScenes: pages,
      }).success,
    ).toBe(false);
    expect(
      CollaborationGestureSchema.safeParse({
        ...gesture,
        pageScenes: [
          ...pages,
          { pageId: 'page-extra', scene: { overrides: {} } },
        ],
      }).success,
    ).toBe(false);
  });
});
