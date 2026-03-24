import { useSelectionStore } from '@/store/selection';
import { useToolStore } from '@/store/tools';
import { insertNode } from '@/features/editor/hierarchy/insertNode';
import { getWorldPoint } from '@/utils/coordinateTransform';
import { createNode as engineCreateNode } from '@repo/engine/nodes';
import type { PreviewState } from '../renderers/CreationPreview';
import type { NodeType } from '@repo/engine/nodes';

const MIN_SIZE = 2;

type CreationMode = 'drag' | 'point-to-point' | 'click';

interface ElementConfig {
  type: NodeType;
  mode: CreationMode;
}

function getElementConfig(tool: string, subTool?: string): ElementConfig | null {
  switch (tool) {
    case 'frame':
      return { type: 'frame', mode: 'drag' };
    case 'shapes':
      switch (subTool) {
        case 'rectangle':
          return { type: 'rect', mode: 'drag' };
        case 'ellipse':
          return { type: 'ellipse', mode: 'drag' };
        case 'line':
          return { type: 'line', mode: 'point-to-point' };
        case 'arrow':
          return { type: 'arrow', mode: 'point-to-point' };
        default:
          return null;
      }
    case 'text':
      return { type: 'text', mode: 'click' };
    default:
      return null;
  }
}

export class CreationHandler {
  preview: PreviewState | null = null;
  config: ElementConfig | null = null;
  startX = 0;
  startY = 0;
  isCreating = false;

  getWorldPoint(clientX: number, clientY: number, canvasRect: DOMRect): { x: number; y: number } {
    return getWorldPoint(clientX, clientY, canvasRect);
  }

  shouldHandle(): boolean {
    const tool = useToolStore.getState().activeTool;
    return tool !== 'move';
  }

  onPointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    const { activeTool, activeSubTools } = useToolStore.getState();
    this.config = getElementConfig(activeTool, activeSubTools[activeTool]);
    if (!this.config) return;

    const worldPoint = this.getWorldPoint(e.clientX, e.clientY, canvasRect);
    this.startX = worldPoint.x;
    this.startY = worldPoint.y;

    if (this.config.mode === 'click') {
      this.createNode(worldPoint.x, worldPoint.y, 200, 24);
      return;
    }

    this.isCreating = true;
    this.preview = {
      type: this.config.type,
      x: worldPoint.x,
      y: worldPoint.y,
      width: 0,
      height: 0,
      points:
        this.config.mode === 'point-to-point'
          ? [
              [worldPoint.x, worldPoint.y],
              [worldPoint.x, worldPoint.y],
            ]
          : undefined,
    };
  }

  onPointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    if (!this.isCreating || !this.config || !this.preview) return;

    const worldPoint = this.getWorldPoint(e.clientX, e.clientY, canvasRect);

    if (this.config.mode === 'drag') {
      this.preview.x = Math.min(this.startX, worldPoint.x);
      this.preview.y = Math.min(this.startY, worldPoint.y);
      this.preview.width = Math.abs(worldPoint.x - this.startX);
      this.preview.height = Math.abs(worldPoint.y - this.startY);
    } else if (this.config.mode === 'point-to-point') {
      this.preview.points = [
        [this.startX, this.startY],
        [worldPoint.x, worldPoint.y],
      ];
    }
  }

  onPointerUp(e: PointerEvent, canvasRect: DOMRect): void {
    if (!this.isCreating || !this.config) {
      this.reset();
      return;
    }

    const worldPoint = this.getWorldPoint(e.clientX, e.clientY, canvasRect);

    if (this.config.mode === 'drag') {
      const x = Math.min(this.startX, worldPoint.x);
      const y = Math.min(this.startY, worldPoint.y);
      const w = Math.abs(worldPoint.x - this.startX);
      const h = Math.abs(worldPoint.y - this.startY);

      if (w >= MIN_SIZE && h >= MIN_SIZE) {
        this.createNode(x, y, w, h);
      }
    } else if (this.config.mode === 'point-to-point') {
      const dx = worldPoint.x - this.startX;
      const dy = worldPoint.y - this.startY;

      if (Math.sqrt(dx * dx + dy * dy) >= MIN_SIZE) {
        this.createNode(
          Math.min(this.startX, worldPoint.x),
          Math.min(this.startY, worldPoint.y),
          Math.abs(dx),
          Math.abs(dy),
          [
            [0, dy >= 0 ? 0 : Math.abs(dy)],
            [Math.abs(dx), dy >= 0 ? Math.abs(dy) : 0],
          ],
        );
      }
    }

    this.reset();
  }

  createNode(
    x: number,
    y: number,
    width: number,
    height: number,
    points?: [number, number][],
  ): void {
    if (!this.config) return;

    let node;

    if (this.config.type === 'line' || this.config.type === 'arrow') {
      const startX = this.startX;
      const startY = this.startY;
      node = engineCreateNode(this.config.type, { x: 0, y: 0, width: 0, height: 0 }, {
        points: { points: points ?? [[startX, startY], [startX, startY]] },
      });
    } else if (this.config.type === 'text') {
      node = engineCreateNode('text', { x, y, width, height }, {
        text: {
          content: '',
          fontSize: 16,
          fontFamily: 'Inter',
          fontWeight: 400,
          lineHeight: 'auto',
          textAlign: 'left',
          verticalAlign: 'top',
        },
      });
    } else {
      node = engineCreateNode(this.config.type, { x, y, width, height });
    }

    insertNode(node, this.startX, this.startY);
    useSelectionStore.getState().select(node.id);
    useToolStore.getState().setTool('move');
  }

  reset(): void {
    this.isCreating = false;
    this.preview = null;
    this.config = null;
  }

  destroy(): void {
    this.reset();
  }
}
