import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { insertNode } from '@/features/editor/core/operations/insertNode';

const CARD_WIDTH = 280;
const CARD_HEIGHT = 180;
const CARD_GAP = 32;

const CARDS = Object.freeze([
  Object.freeze({
    name: 'AI Flow — Structure',
    color: Object.freeze({ r: 0.15, g: 0.36, b: 0.95, a: 1 }),
  }),
  Object.freeze({
    name: 'AI Flow — Visual',
    color: Object.freeze({ r: 0.11, g: 0.12, b: 0.14, a: 1 }),
  }),
]);

export function createAiFlowDemoCanvasSession() {
  const visible = getCanvasVisibleRect();
  const viewport = useViewportStore.getState();
  const centerX = (visible.x + visible.width / 2 - viewport.x) / viewport.scale;
  const centerY =
    (visible.y + visible.height / 2 - viewport.y) / viewport.scale;
  const firstX = centerX - (CARD_WIDTH * 2 + CARD_GAP) / 2;
  const top = centerY - CARD_HEIGHT / 2;

  return Object.freeze({
    async addBatch(batch: 1 | 2): Promise<void> {
      const index = batch - 1;
      const card = CARDS[index];
      const result = await insertNode({
        parentId: null,
        node: {
          type: 'rect',
          name: card.name,
          components: {
            transform: {
              x: firstX + index * (CARD_WIDTH + CARD_GAP),
              y: top,
              width: CARD_WIDTH,
              height: CARD_HEIGHT,
              rotation: 0,
            },
            fills: {
              fills: [
                {
                  paint: { type: 'solid', color: card.color },
                  opacity: 1,
                  visible: true,
                },
              ],
            },
          },
        },
      });
      if (!result.ok) {
        throw new Error(result.error?.message ?? 'Could not update the canvas');
      }
    },
  });
}
