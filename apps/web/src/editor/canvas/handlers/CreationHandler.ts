import { nanoid } from 'nanoid';
import { useSceneStore } from '../../../store/scene';
import { useSelectionStore } from '../../../store/selection';
import { useToolStore } from '../../../store/tools';
import { useViewportStore } from '../../../store/viewport';
import {
  DEFAULT_FRAME_STYLES,
  DEFAULT_FRAME_PROPERTIES,
  DEFAULT_RECT_STYLES,
  DEFAULT_RECT_PROPERTIES,
  DEFAULT_ELLIPSE_STYLES,
  DEFAULT_ELLIPSE_PROPERTIES,
  DEFAULT_TEXT_STYLES,
  DEFAULT_TEXT_PROPERTIES,
  DEFAULT_LINE_STYLES,
  DEFAULT_LINE_PROPERTIES,
  DEFAULT_ARROW_STYLES,
  DEFAULT_ARROW_PROPERTIES,
} from '../../../constants/elementDefaults';
import type { PreviewState } from '../renderers/CreationPreview';
import type { NodeType, SceneNode } from '../../../types/nodes/node';

const MIN_SIZE = 2;

type CreationMode = 'drag' | 'point-to-point' | 'click';

interface ElementConfig {
  type: NodeType;
  mode: CreationMode;
  styles: any;
  properties: any;
}

function getElementConfig(tool: string, subTool?: string): ElementConfig | null {
  switch (tool) {
    case 'frame':
      return {
        type: 'frame',
        mode: 'drag',
        styles: DEFAULT_FRAME_STYLES,
        properties: DEFAULT_FRAME_PROPERTIES,
      };
    case 'shapes':
      switch (subTool) {
        case 'rectangle':
          return {
            type: 'rect',
            mode: 'drag',
            styles: DEFAULT_RECT_STYLES,
            properties: DEFAULT_RECT_PROPERTIES,
          };
        case 'ellipse':
          return {
            type: 'ellipse',
            mode: 'drag',
            styles: DEFAULT_ELLIPSE_STYLES,
            properties: DEFAULT_ELLIPSE_PROPERTIES,
          };
        case 'line':
          return {
            type: 'line',
            mode: 'point-to-point',
            styles: DEFAULT_LINE_STYLES,
            properties: DEFAULT_LINE_PROPERTIES,
          };
        case 'arrow':
          return {
            type: 'arrow',
            mode: 'point-to-point',
            styles: DEFAULT_ARROW_STYLES,
            properties: DEFAULT_ARROW_PROPERTIES,
          };
        default:
          return null;
      }
    case 'text':
      return {
        type: 'text',
        mode: 'click',
        styles: DEFAULT_TEXT_STYLES,
        properties: DEFAULT_TEXT_PROPERTIES,
      };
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
    const viewport = useViewportStore.getState();
    return {
      x: (clientX - canvasRect.left - viewport.x) / viewport.scale,
      y: (clientY - canvasRect.top - viewport.y) / viewport.scale,
    };
  }

  shouldHandle(): boolean {
    const tool = useToolStore.getState().activeTool;
    return tool !== 'move' && tool !== 'hand';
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

    const id = nanoid();
    const properties = { ...this.config.properties };
    if (points && (this.config.type === 'line' || this.config.type === 'arrow')) {
      properties.points = points;
    }

    const node = {
      id,
      type: this.config.type,
      name: this.config.type,
      parentId: null,
      childrenIds: [],
      x,
      y,
      width,
      height,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      styles: structuredClone(this.config.styles),
      properties,
    } as SceneNode;

    useSceneStore.getState().addNode(node);
    useSelectionStore.getState().select(id);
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
