/**
 * Dev-only heavy-scene seeding harness for renderer performance testing.
 *
 * NOT a product feature — wired to `window.__seed` only under
 * `import.meta.env.DEV` so a developer can stress the renderer from the
 * console: `window.__seed(5000)` drops 5000 rects into the active page.
 */
import { createNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { RGBA } from '@repo/paint';

const RECT_SIZE = 80;
const GRID_GAP = 40;
const FILL_COLORS: RGBA[] = [
  { r: 0.26, g: 0.52, b: 0.96, a: 1 },
  { r: 0.96, g: 0.42, b: 0.36, a: 1 },
];

/**
 * Add `count` rect nodes to `graph` laid out in a square-ish grid with a
 * couple of alternating fill colors. Wrapped in a single `batchUpdate` so the
 * whole seed emits one shadow rebuild.
 */
export function seedManyNodes(graph: SceneGraphLike, count: number): void {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const stride = RECT_SIZE + GRID_GAP;

  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const node = createNode('rect', {
        transform: {
          x: col * stride,
          y: row * stride,
          width: RECT_SIZE,
          height: RECT_SIZE,
          rotation: 0,
        },
        fills: {
          fills: [
            {
              paint: {
                type: 'solid',
                color: { ...FILL_COLORS[i % FILL_COLORS.length]! },
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      });
      graph.addNode(node, null);
    }
  });
}
