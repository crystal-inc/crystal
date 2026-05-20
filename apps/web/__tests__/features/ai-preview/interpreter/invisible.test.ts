import { describe, it, expect } from 'vitest';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter';

const emptyScene = {
  getNode: () => undefined,
  getChildIds: () => [],
  getDescendants: () => [],
  getRootIds: () => [],
} as never;

describe('interpreter — Group D (invisible lock ops)', () => {
  it.each(['setEscapeLock', 'setEnterLock', 'clearLocks'] as const)('%s does not mutate draft', (kind) => {
    const d = new DraftScene();
    const op = kind === 'clearLocks'
      ? { kind, input: { nodeId: 'n1' } }
      : { kind, input: { nodeId: 'n1', parentId: 'p1' } };
    applyOpToDraft(op as never, d, emptyScene);
    const snap = d.snapshot();
    expect(snap.nodes.size).toBe(0);
    expect(snap.overrides.length).toBe(0);
    expect(snap.virtualParents.size).toBe(0);
  });
});
