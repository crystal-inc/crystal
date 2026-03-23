import { Container, Graphics } from 'pixi.js';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';

const HANDLE_SIZE = 8;
const STROKE_COLOR = '#2196F3';

export class SelectionRenderer {
  readonly container = new Container();
  private readonly boundaryGraphics: Graphics;
  private readonly handleGraphics: Graphics;
  private readonly getColor: (varName: string) => string;

  constructor(getColor: (varName: string) => string) {
    this.getColor = getColor;
    this.boundaryGraphics = new Graphics();
    this.handleGraphics = new Graphics();
    this.container.addChild(this.boundaryGraphics);
    this.container.addChild(this.handleGraphics);
    this.container.interactive = false;
  }

  update(): void {
    this.boundaryGraphics.clear();
    this.handleGraphics.clear();

    const { selectedIds, dropTargetFrameId } = useSelectionStore.getState();
    const nodes = useSceneStore.getState().nodes;
    const viewport = useViewportStore.getState();

    if (dropTargetFrameId) {
      const node = nodes.get(dropTargetFrameId);
      if (node) {
        const world = getWorldTransform(nodes, dropTargetFrameId);
        const screenX = world.x * viewport.scale + viewport.x;
        const screenY = world.y * viewport.scale + viewport.y;
        const screenW = node.width * viewport.scale;
        const screenH = node.height * viewport.scale;
        this.boundaryGraphics.rect(screenX, screenY, screenW, screenH);
        this.boundaryGraphics.stroke({ color: this.getColor('--primary'), width: 2 });
      }
    }

    if (selectedIds.size === 0) return;

    for (const id of selectedIds) {
      const node = nodes.get(id);
      if (!node) continue;

      const world = getWorldTransform(nodes, id);
      const screenX = world.x * viewport.scale + viewport.x;
      const screenY = world.y * viewport.scale + viewport.y;
      const screenW = node.width * viewport.scale;
      const screenH = node.height * viewport.scale;

      this.boundaryGraphics.rect(screenX, screenY, screenW, screenH);
      this.boundaryGraphics.stroke({ color: STROKE_COLOR, width: 1 });

      const halfHandle = HANDLE_SIZE / 2;
      const handlePositions = [
        [screenX, screenY],
        [screenX + screenW / 2, screenY],
        [screenX + screenW, screenY],
        [screenX + screenW, screenY + screenH / 2],
        [screenX + screenW, screenY + screenH],
        [screenX + screenW / 2, screenY + screenH],
        [screenX, screenY + screenH],
        [screenX, screenY + screenH / 2],
      ];

      for (const [hx, hy] of handlePositions) {
        this.handleGraphics.rect(hx - halfHandle, hy - halfHandle, HANDLE_SIZE, HANDLE_SIZE);
        this.handleGraphics.fill({ color: '#ffffff' });
        this.handleGraphics.stroke({ color: STROKE_COLOR, width: 1 });
      }
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
