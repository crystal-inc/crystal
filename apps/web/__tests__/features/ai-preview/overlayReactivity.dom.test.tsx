// apps/web/__tests__/features/ai-preview/overlayReactivity.dom.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { Container } from 'pixi.js';
import { DraftScene } from '../../../src/features/ai-preview/DraftScene';
import { GhostContainer } from '../../../src/features/ai-preview/render/GhostContainer';

const realNode = {
  id: 'r1',
  type: 'rect' as const,
  name: 'R',
  parentId: null,
  components: {
    transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' as const },
  },
};

describe('GhostContainer — override overlay reactivity', () => {
  it('subscribes to real-node changes for ids that have overrides; rebuilds overlay on change', () => {
    const subscribers = new Map<string, () => void>();
    const subscribeNode = vi.fn((id: string, cb: () => void) => {
      subscribers.set(id, cb);
      return () => subscribers.delete(id);
    });
    const getRealNode = vi.fn(() => realNode);

    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft,
      parent,
      {
        getShape: () => undefined,
        getPixiApp: () => null,
        subscribeNode,
      },
      getRealNode,
    );

    // Add an override → reconcileOverlays should subscribe to r1
    draft.addOverride({ kind: 'transform-override', nodeId: 'r1', patch: { x: 100 } });

    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        expect(subscribeNode).toHaveBeenCalledWith('r1', expect.any(Function));
        const callsBefore = getRealNode.mock.calls.length;
        // Simulate a real-node change
        subscribers.get('r1')?.();
        // Rebuild should consult getRealNode again
        expect(getRealNode.mock.calls.length).toBeGreaterThan(callsBefore);
        ghost.destroy();
        resolve();
      });
    });
  });

  it('unsubscribes when override is removed', () => {
    const subscribers = new Map<string, () => void>();
    const subscribeNode = vi.fn((id: string, cb: () => void) => {
      subscribers.set(id, cb);
      return () => subscribers.delete(id);
    });

    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft,
      parent,
      { getShape: () => undefined, getPixiApp: () => null, subscribeNode },
      () => realNode,
    );

    draft.addOverride({ kind: 'transform-override', nodeId: 'r1', patch: { x: 100 } });

    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        expect(subscribers.has('r1')).toBe(true);
        draft.removeOverride('r1', 'transform-override');
        queueMicrotask(() => {
          expect(subscribers.has('r1')).toBe(false);
          ghost.destroy();
          resolve();
        });
      });
    });
  });

  it('unsubscribes all on destroy', () => {
    const subscribers = new Map<string, () => void>();
    const subscribeNode = vi.fn((id: string, cb: () => void) => {
      subscribers.set(id, cb);
      return () => subscribers.delete(id);
    });

    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft,
      parent,
      { getShape: () => undefined, getPixiApp: () => null, subscribeNode },
      () => realNode,
    );

    draft.addOverride({ kind: 'transform-override', nodeId: 'r1', patch: { x: 100 } });

    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        expect(subscribers.has('r1')).toBe(true);
        ghost.destroy();
        expect(subscribers.has('r1')).toBe(false);
        resolve();
      });
    });
  });
});
