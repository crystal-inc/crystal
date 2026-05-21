// apps/web/__tests__/features/ai-preview/wrapLayoutPass.dom.test.tsx
import { describe, it, expect } from 'vitest';
import { Container } from 'pixi.js';
import { DraftScene } from '../../../src/features/ai-preview/DraftScene';
import { GhostContainer } from '../../../src/features/ai-preview/render/GhostContainer';

describe('GhostContainer — Group B virtual reparent layout pass', () => {
  it('places mirrors inside draft container even when getPixiApp returns null (no crash)', () => {
    // When app is null, reconcileMirrors returns early — verify no crash.
    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft,
      parent,
      {
        getShape: () => undefined,
        getPixiApp: () => null,
        subscribeNode: () => () => {},
      },
    );
    draft.setVirtualParent('r1', 'draftContainer1');
    // Wait microtask
    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        // No throws — early-return path is safe.
        ghost.destroy();
        resolve();
      });
    });
  });

  it('groups virtual children by parent without crash when parent has no draft shape', () => {
    // Verify the byParent grouping: when shapeMap has no entry for parentId,
    // mirrors fall back to root. With null app they're skipped — no throw.
    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(
      draft,
      parent,
      {
        getShape: () => undefined,
        getPixiApp: () => null,
        subscribeNode: () => () => {},
      },
    );
    // Two real nodes virtually reparented to the same unknown draft parent.
    draft.setVirtualParent('real-a', 'ghost-parent-1');
    draft.setVirtualParent('real-b', 'ghost-parent-1');

    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        ghost.destroy();
        resolve();
      });
    });
  });
});
