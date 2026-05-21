// apps/web/__tests__/features/ai-preview/installPreviewConsumer.dom.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { Container } from 'pixi.js';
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

function setup() {
  // Subscriber registry to drive the consumer with synthetic payloads.
  const subscribers = new Map<string, (uid: string, key: string, payload: unknown) => void>();
  const presence = {
    subscribeKeyed: (pattern: string, cb: never) => {
      subscribers.set(pattern, cb);
      return () => subscribers.delete(pattern);
    },
    // Other PresenceProvider methods unused in this test.
    setLocalKey: vi.fn(),
    setSharedKey: vi.fn(),
    getLocalPresence: () => null,
    setLocalPresence: vi.fn(),
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    getKeyedPresences: () => new Map(),
  } as never;

  const sceneGraph = {
    getNode: (id: string) => (id === 'pframe' ? realNode : undefined),
    subscribeStructure: vi.fn(() => () => {}),
    subscribeNode: vi.fn(() => () => {}),
  } as never;

  const pageContainer = new Container();
  const renderer = {
    getPageContainer: () => pageContainer,
    getShape: () => undefined,
    getPixiApp: () => null,
  } as never;

  const ctrl = new AbortController();
  installPreviewConsumer({
    presence, renderer, sceneGraph,
    pageId: 'page-1', signal: ctrl.signal,
  } as never);

  return { subscribers, ctrl, pageContainer };
}

describe('installPreviewConsumer', () => {
  it('subscribes to preview payloads', async () => {
    const { subscribers } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    expect(cb).toBeDefined();

    const payload: PreviewPayload = {
      experimentId: 'test',
      ops: [{ kind: 'insertNode', input: { parentId: 'pframe', node: { type: 'rect' } } }],
    };
    expect(() => cb('local', 'ai/preview/run-1', payload)).not.toThrow();
  });

  it('handles null payload without throwing', async () => {
    const { subscribers } = setup();
    const cb = subscribers.get('ai/preview/*')!;
    expect(() => cb('local', 'ai/preview/run-1', null)).not.toThrow();
  });

  it('does nothing if page container is missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const presence = { subscribeKeyed: vi.fn(), setLocalKey: vi.fn() } as never;
    const sceneGraph = { getNode: () => undefined, subscribeStructure: vi.fn(), subscribeNode: vi.fn(() => () => {}) } as never;
    const renderer = { getPageContainer: () => undefined, getShape: () => undefined, getPixiApp: () => null } as never;
    installPreviewConsumer({ presence, renderer, sceneGraph, pageId: 'nope', signal: new AbortController().signal } as never);
    expect((presence as { subscribeKeyed: ReturnType<typeof vi.fn> }).subscribeKeyed).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
