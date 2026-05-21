import { describe, it, expect } from 'vitest';
import { Container } from 'pixi.js';
import * as engine from '@repo/engine';
import { DraftScene } from '../../../src/features/ai-preview/DraftScene';
import { GhostContainer } from '../../../src/features/ai-preview/render/GhostContainer';

describe('GhostContainer addShape — re-add safety', () => {
  it('does not leak when same id is removed and re-added in one microtask', async () => {
    const draft = new DraftScene();
    const parent = new Container();
    const ghost = new GhostContainer(draft, parent, {
      getShape: () => undefined, getPixiApp: () => null, subscribeNode: () => () => {},
    });
    const n1 = engine.createNode('rect');
    n1.id = 'reuse';
    draft.addDraftNode({ kind: 'draft-node', node: n1 });
    await Promise.resolve();
    const childrenAfterFirst = parent.children[0]!.children.length;
    // Remove + re-add in same microtask cluster
    draft.removeDraftNode('reuse');
    const n2 = engine.createNode('rect');
    n2.id = 'reuse';
    draft.addDraftNode({ kind: 'draft-node', node: n2 });
    await Promise.resolve();
    // Children count should be the same (1 ghost), not 2
    expect(parent.children[0]!.children.length).toBe(childrenAfterFirst);
    ghost.destroy();
  });
});
