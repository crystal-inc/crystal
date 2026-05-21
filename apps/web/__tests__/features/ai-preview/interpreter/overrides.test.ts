import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter/applyOpToDraft';

const emptyScene = {
  getNode: () => undefined,
  getChildIds: () => [],
  getChildEntries: () => [],
  getDescendants: () => [],
  getRootIds: () => [],
} as unknown as SceneGraphLike;

describe('interpreter — Group C (real-node overrides, out-of-scope in v1)', () => {
  const cases = [
    { kind: 'applyAutoLayout', input: { nodeIds: ['a'], config: { direction: 'horizontal' } } },
    { kind: 'removeAutoLayout', input: { nodeIds: ['a'] } },
    { kind: 'toggleAutoLayout', input: { nodeIds: ['a'] } },
    { kind: 'applyVariable', input: { nodeId: 'n1', variablePath: 'color.primary', variableSetId: 's1', target: { kind: 'fill', field: '0.color' } } },
    { kind: 'clearVariableBinding', input: { nodeId: 'n1', target: { kind: 'fill', field: '0.color' } } },
  ] as const;

  it.each(cases)('%s does not mutate LocalScene or DraftScene', (op) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = new DraftScene();
    const localScene = new LocalScene(emptyScene);
    applyOpToDraft(op as never, d, localScene, emptyScene);
    expect(localScene.isEmpty()).toBe(true);
    expect(d.size()).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
