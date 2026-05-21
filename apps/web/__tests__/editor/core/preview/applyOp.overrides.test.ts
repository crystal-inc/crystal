import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { applyOp } from '@/features/editor/core/preview/applyOp';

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

  it.each(cases)('%s does not mutate LocalScene', (op) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const localScene = new LocalScene(emptyScene);
    applyOp(op as never, localScene, emptyScene);
    expect(localScene.isEmpty()).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
