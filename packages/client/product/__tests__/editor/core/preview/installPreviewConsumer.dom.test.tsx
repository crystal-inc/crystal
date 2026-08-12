import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { installPreviewConsumer } from '@/features/editor/core/preview/installPreviewConsumer';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget } from '@/features/editor/core/selection/sceneSelection';
import type { PreviewPayload } from '@repo/ai/bridge';
import { ComponentRegistry } from '@repo/workspace';

const realNode = {
  id: 'pframe',
  type: 'frame' as const,
  name: 'P',
  parentId: null,
  components: {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    appearance: {
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal' as const,
    },
  },
};

function insertRectPreviewOp(): PreviewPayload['ops'][number] {
  return {
    kind: 'insertNode',
    input: {
      parentId: 'pframe',
      node: {
        type: 'rect',
        components: {
          transform: {
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            rotation: 0,
          },
        },
      },
    },
  };
}

function fakeMainScene(): SceneGraphLike {
  return {
    getNode: (id: string) => (id === 'pframe' ? realNode : undefined),
    getChildIds: () => [],
    getChildEntries: () => [],
    getDescendants: () => [],
    getRootIds: () => ['pframe'],
  } as unknown as SceneGraphLike;
}

function setup() {
  const subscribers = new Map<
    string,
    (uid: string, key: string, payload: unknown) => void
  >();
  const presence = {
    subscribeKeyed: (pattern: string, cb: never) => {
      subscribers.set(pattern, cb);
      return () => subscribers.delete(pattern);
    },
    setLocalKey: vi.fn(),
    setSharedKey: vi.fn(),
    getLocalPresence: () => null,
    setLocalPresence: vi.fn(),
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    getKeyedPresences: () => new Map(),
  } as never;

  const mainScene = fakeMainScene();
  // Capture structure listeners so tests can fire them.
  let structureListener:
    | ((event: { added: string[]; removed: string[] }) => void)
    | null = null;
  const sceneGraph = {
    ...mainScene,
    subscribeStructure: vi.fn(
      (cb: (event: { added: string[]; removed: string[] }) => void) => {
        structureListener = cb;
        return () => {
          structureListener = null;
        };
      },
    ),
    subscribeNode: vi.fn(() => () => {}),
  } as never;

  const localScene = new LocalScene(mainScene);

  const ctrl = new AbortController();
  const onPreviewActiveChange = vi.fn();
  installPreviewConsumer({
    presence,
    sceneGraph,
    localScene,
    pageId: 'page',
    components: new ComponentRegistry(),
    signal: ctrl.signal,
    keyPattern: 'ai/preview/*',
    onPreviewActiveChange,
  });

  return {
    subscribers,
    ctrl,
    localScene,
    onPreviewActiveChange,
    fireStructure: (removed: string[]) =>
      structureListener?.({ added: [], removed }),
  };
}

describe('installPreviewConsumer', () => {
  it('subscribes to preview payloads', () => {
    const { subscribers } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    expect(cb).toBeDefined();

    const payload: PreviewPayload = {
      experimentId: 'test',
      ops: [insertRectPreviewOp()],
    };
    expect(() => cb('local', 'ai/preview/run-1', payload)).not.toThrow();
  });

  it('routes insertNode payload into LocalScene as a ghost', () => {
    const { subscribers, localScene } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    const payload: PreviewPayload = {
      experimentId: 'test',
      ops: [insertRectPreviewOp()],
    };
    cb('local', 'ai/preview/run-1', payload);
    expect(localScene.size().ghosts).toBe(1);
  });

  it('handles null payload without throwing', () => {
    const { subscribers } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    expect(() => cb('local', 'ai/preview/run-1', null)).not.toThrow();
  });

  it('clears LocalScene on each new payload', () => {
    const { subscribers, localScene } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    cb('local', 'ai/preview/run-1', {
      experimentId: 't',
      ops: [insertRectPreviewOp()],
    });
    expect(localScene.size().ghosts).toBe(1);
    // Second payload — first ghost dropped before second is applied.
    cb('local', 'ai/preview/run-2', {
      experimentId: 't',
      ops: [insertRectPreviewOp()],
    });
    expect(localScene.size().ghosts).toBe(1);
  });

  it('preserves live preview when a malformed payload arrives — does NOT clear', () => {
    const { subscribers, localScene } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    // Install a live preview.
    cb('local', 'ai/preview/run-1', {
      experimentId: 't',
      ops: [insertRectPreviewOp()],
    });
    expect(localScene.size().ghosts).toBe(1);
    // Now an in-progress status push / malformed payload arrives — must NOT
    // nuke the live preview.
    cb('local', 'ai/preview/run-1', { experimentId: 't' });
    cb('local', 'ai/preview/run-1', null);
    cb('local', 'ai/preview/run-1', { experimentId: 't', ops: 'not an array' });
    expect(localScene.size().ghosts).toBe(1);
  });

  it('releases this consumer owner when the user changes selection', () => {
    const { subscribers, localScene, onPreviewActiveChange } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    cb('local', 'ai/preview/run-1', {
      experimentId: 't',
      ops: [insertRectPreviewOp()],
    });
    expect(localScene.size().ghosts).toBe(1);

    // User selects something — only this consumer's owner is released.
    useSelectionStore.getState().setSelection([nodeSceneTarget('pframe')]);
    expect(localScene.size().ghosts).toBe(0);
    expect(onPreviewActiveChange).toHaveBeenLastCalledWith(false);
  });

  it('signals onPreviewActiveChange(true) when a payload produces ghost content', () => {
    const { subscribers, onPreviewActiveChange } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    cb('local', 'ai/preview/run-1', {
      experimentId: 't',
      ops: [insertRectPreviewOp()],
    });
    expect(onPreviewActiveChange).toHaveBeenLastCalledWith(true);
  });

  it('signals onPreviewActiveChange(false) when every op silently no-ops (LocalScene stays empty)', () => {
    // Regression: chip used to be shown without a ghost because the consumer
    // fired `true` unconditionally. Payloads whose ops all no-op (e.g.
    // addVariant against a non-existent set) must surface as inactive so the
    // key-hint chip doesn't lie about a ghost the user can't see.
    const { subscribers, localScene, onPreviewActiveChange } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    cb('local', 'ai/preview/run-1', {
      experimentId: 't',
      ops: [
        // addVariant targets a setId that doesn't exist → applyOpToLocalScene
        // silently returns without writing anything.
        { kind: 'addVariant', input: { setId: 'no-such-set' } },
      ],
    });
    expect(localScene.isEmpty()).toBe(true);
    expect(onPreviewActiveChange).toHaveBeenLastCalledWith(false);
  });

  it('signals onPreviewActiveChange(false) when payload carries an empty ops array', () => {
    const { subscribers, localScene, onPreviewActiveChange } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    cb('local', 'ai/preview/run-1', { experimentId: 't', ops: [] });
    expect(localScene.isEmpty()).toBe(true);
    expect(onPreviewActiveChange).toHaveBeenLastCalledWith(false);
  });

  it('cascades real-node removal: subscribeStructure removed ids release any overlay state on them', () => {
    const { subscribers, localScene, fireStructure } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    // Install an override on the real id `pframe`.
    cb('local', 'ai/preview/run-1', {
      experimentId: 't',
      ops: [insertRectPreviewOp()],
    });
    // A second producer owns an override on pframe. The root removal cascade
    // must clear affected state regardless of which owner wrote it.
    const projection = localScene.forOwner(Symbol('test-preview-owner'));
    projection.overrideNode('pframe', { appearance: { opacity: 0.5 } });
    expect(localScene.isOverridden('pframe')).toBe(true);

    fireStructure(['pframe']);

    expect(localScene.isOverridden('pframe')).toBe(false);
  });
});
