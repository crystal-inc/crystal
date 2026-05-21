// apps/web/__tests__/features/ai-preview/reconcileGating.dom.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { Container } from 'pixi.js';
import { DraftScene } from '../../../src/features/ai-preview/DraftScene';
import { GhostContainer } from '../../../src/features/ai-preview/render/GhostContainer';

describe('GhostContainer — reconcile gating', () => {
  it('reconcileMirrors does not re-run when virtualParents unchanged', () => {
    const getPixiApp = vi.fn(() => null);
    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft, parent,
      {
        getShape: () => undefined,
        getPixiApp,
        subscribeNode: () => () => {},
      },
    );
    draft.setVirtualParent('r1', 'p1');
    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        const callsAfterFirst = getPixiApp.mock.calls.length;
        // Add an UNRELATED override — virtualParents digest is unchanged, so
        // reconcileMirrors must be skipped and getPixiApp must not be called again.
        draft.addOverride({ kind: 'transform-override', nodeId: 'r2', patch: { x: 1 } });
        queueMicrotask(() => {
          expect(getPixiApp.mock.calls.length).toBe(callsAfterFirst);
          ghost.destroy();
          resolve();
        });
      });
    });
  });

  it('reconcileOverlays does not re-run when overrides unchanged and changed ids do not overlap', () => {
    const subscribeNode = vi.fn(() => () => {});
    const getRealNode = vi.fn(() => undefined);
    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft, parent,
      { getShape: () => undefined, getPixiApp: () => null, subscribeNode },
      getRealNode,
    );

    // Add an override so overlaysDigest is non-empty after first flush.
    draft.addOverride({ kind: 'transform-override', nodeId: 'r1', patch: { x: 1 } });

    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        const subscribeCallsAfterFirst = subscribeNode.mock.calls.length;
        // Change a virtual parent for an unrelated id — digest for overrides is unchanged,
        // 'changed' id ('unrelated') does not appear in overridesByNodeId, so
        // reconcileOverlays must be skipped.
        draft.setVirtualParent('unrelated', 'p1');
        queueMicrotask(() => {
          expect(subscribeNode.mock.calls.length).toBe(subscribeCallsAfterFirst);
          ghost.destroy();
          resolve();
        });
      });
    });
  });
});
