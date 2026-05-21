// apps/web/__tests__/features/ai-preview/installPreviewConsumer.dom.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { installPreviewConsumer } from '../../../src/features/ai-preview/installPreviewConsumer';
import type { PreviewPayload } from '@repo/ai/bridge';

const realNode = {
  id: 'pframe',
  type: 'frame' as const,
  name: 'P',
  parentId: null,
  components: {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' as const },
  },
};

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
  const subscribers = new Map<string, (uid: string, key: string, payload: unknown) => void>();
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
  const sceneGraph = {
    ...mainScene,
    subscribeStructure: vi.fn(() => () => {}),
    subscribeNode: vi.fn(() => () => {}),
  } as never;

  const localScene = new LocalScene(mainScene);

  const ctrl = new AbortController();
  installPreviewConsumer({
    presence,
    sceneGraph,
    localScene,
    signal: ctrl.signal,
  });

  return { subscribers, ctrl, localScene };
}

describe('installPreviewConsumer', () => {
  it('subscribes to preview payloads', () => {
    const { subscribers } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    expect(cb).toBeDefined();

    const payload: PreviewPayload = {
      experimentId: 'test',
      ops: [{ kind: 'insertNode', input: { parentId: 'pframe', node: { type: 'rect' } } }],
    };
    expect(() => cb('local', 'ai/preview/run-1', payload)).not.toThrow();
  });

  it('routes insertNode payload into LocalScene as a ghost', () => {
    const { subscribers, localScene } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    const payload: PreviewPayload = {
      experimentId: 'test',
      ops: [{ kind: 'insertNode', input: { parentId: 'pframe', node: { type: 'rect' } } }],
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
      ops: [{ kind: 'insertNode', input: { parentId: 'pframe', node: { type: 'rect' } } }],
    });
    expect(localScene.size().ghosts).toBe(1);
    // Second payload — first ghost dropped before second is applied.
    cb('local', 'ai/preview/run-2', {
      experimentId: 't',
      ops: [{ kind: 'insertNode', input: { parentId: 'pframe', node: { type: 'rect' } } }],
    });
    expect(localScene.size().ghosts).toBe(1);
  });
});
