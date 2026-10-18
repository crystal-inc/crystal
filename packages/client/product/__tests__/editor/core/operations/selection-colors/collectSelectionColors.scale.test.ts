import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { Paint } from '@repo/paint';
import * as shared from '@repo/shared';
import { collectSelectionColors } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';

const canonical = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof shared>();
  return {
    ...actual,
    canonicalJsonStringify: (
      ...args: Parameters<typeof actual.canonicalJsonStringify>
    ) => {
      canonical.calls += 1;
      return actual.canonicalJsonStringify(...args);
    },
  };
});

const solid = (r: number): Paint => ({
  type: 'solid',
  color: { r, g: 0, b: 0, a: 1 },
});

describe('collectSelectionColors at selection scale', () => {
  it('builds each color identity once, not once per layer that uses it', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `colors-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0]!;
    const ids: string[] = [];
    for (let index = 0; index < 300; index += 1) {
      const id = `layer-${index}`;
      ids.push(id);
      page.sceneGraph.addNode(
        {
          ...createTestNode('rect', {
            // Three colors repeated over 300 layers, each its own paint object.
            fills: {
              fills: [
                {
                  paint: solid(index % 3),
                  opacity: 1,
                  visible: true,
                  referenceId: id,
                },
              ],
            },
          }),
          id,
        },
        null,
      );
    }
    canonical.calls = 0;
    const colors = collectSelectionColors({
      pageId: page.id,
      graph: page.sceneGraph,
      components: doc.componentIndex,
      targets: ids.map(nodeSceneTarget),
    });
    expect(colors.map((color) => color.occurrences.length)).toEqual([
      100, 100, 100,
    ]);
    expect(canonical.calls).toBe(3);
  });
});
