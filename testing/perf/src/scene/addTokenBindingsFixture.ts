import { createNode } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';

const TOKEN_ID = parseTokenId('perf-card-size');

/** `count` cards far below the scene, each width bound to the same Token. */
export function addTokenBindingsFixture(
  doc: WorkspaceDoc,
  count: number,
): void {
  const graph = doc.getPages()[0]!.sceneGraph;
  doc.writeOutsideHistory(() => {
    doc.tokenStore.addSet({ id: 'perf', name: 'Perf', tokens: {} });
    doc.tokenStore.setToken('perf', TOKEN_ID, {
      id: TOKEN_ID,
      setId: 'perf',
      path: 'card.size',
      name: 'card.size',
      type: 'sizing',
      value: { type: 'sizing', source: '40px' },
    });
    graph.batchUpdate(() => {
      for (let i = 0; i < count; i += 1)
        graph.addNode({
          ...createNode('rect', {
            transform: {
              x: (i % 100) * 60,
              y: 60_000 + Math.floor(i / 100) * 60,
              width: 40,
              height: 40,
              rotation: 0,
            },
            valueSources: {
              sources: { 'transform:width': { source: '{card.size}' } },
            },
          }),
          id: `bound-${i}`,
        });
    });
  });
}
