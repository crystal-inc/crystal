import { Container, Graphics } from 'pixi.js';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import { useThemeColor } from '@/hooks/useThemeColor';
import { HANDLE_SIZE } from '@/constants/canvas';

function computeHandlePositions(
  sx: number,
  sy: number,
  sw: number,
  sh: number,
): [number, number][] {
  return [
    [sx, sy],
    [sx + sw / 2, sy],
    [sx + sw, sy],
    [sx + sw, sy + sh / 2],
    [sx + sw, sy + sh],
    [sx + sw / 2, sy + sh],
    [sx, sy + sh],
    [sx, sy + sh / 2],
  ];
}

export class SelectionRenderer {
  readonly container = new Container();
  private readonly boundaryGraphics: Graphics;
  private readonly handleGraphics: Graphics;

  constructor() {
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
      this.drawDropTarget(dropTargetFrameId, nodes, viewport);
    }

    if (selectedIds.size > 0) {
      this.drawSelections(selectedIds, nodes, viewport);
    }
  }

  private drawDropTarget(
    frameId: string,
    nodes: ReturnType<typeof useSceneStore.getState>['nodes'],
    viewport: ReturnType<typeof useViewportStore.getState>,
  ): void {
    const node = nodes.get(frameId);
    if (!node) return;

    const world = getWorldTransform(nodes, frameId);
    const sx = world.x * viewport.scale + viewport.x;
    const sy = world.y * viewport.scale + viewport.y;
    const sw = node.width * viewport.scale;
    const sh = node.height * viewport.scale;

    this.boundaryGraphics.rect(sx, sy, sw, sh);
    this.boundaryGraphics.stroke({ color: useThemeColor.getCssVar('--primary'), width: 2 });
  }

  private drawSelections(
    selectedIds: Set<string>,
    nodes: ReturnType<typeof useSceneStore.getState>['nodes'],
    viewport: ReturnType<typeof useViewportStore.getState>,
  ): void {
    const selectionColor = useThemeColor.getCssVar('--selection');
    const halfHandle = HANDLE_SIZE / 2;

    for (const id of selectedIds) {
      const node = nodes.get(id);
      if (!node) continue;

      const world = getWorldTransform(nodes, id);
      const sx = world.x * viewport.scale + viewport.x;
      const sy = world.y * viewport.scale + viewport.y;
      const sw = node.width * viewport.scale;
      const sh = node.height * viewport.scale;

      this.boundaryGraphics.rect(sx, sy, sw, sh);
      this.boundaryGraphics.stroke({ color: selectionColor, width: 1 });

      for (const [hx, hy] of computeHandlePositions(sx, sy, sw, sh)) {
        this.handleGraphics.rect(hx - halfHandle, hy - halfHandle, HANDLE_SIZE, HANDLE_SIZE);
        this.handleGraphics.fill({ color: '#ffffff' });
        this.handleGraphics.stroke({ color: selectionColor, width: 1 });
      }
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
