import { screenToWorld, getParentWorldOffset, screenDistanceToWorld } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import { createImageNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';

const DEFAULT_IMAGE_SIZE_PX = 400;

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target!.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return createImageBitmap(file).then((bitmap) => {
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  });
}

function getImageFile(items: DataTransferItemList): File | null {
  const item = Array.from(items).find((i) => i.type.startsWith('image/'));
  return item?.getAsFile() ?? null;
}

function attachTransientChildren(graph: SceneGraphLike, parent: BaseNode, parentId: string): void {
  const transient = (parent as { _children?: BaseNode[] })._children;
  if (!transient || transient.length === 0) return;
  for (const child of transient) {
    graph.addNode(child, parentId);
    attachTransientChildren(graph, child, child.id);
  }
  delete (parent as { _children?: unknown })._children;
}

export class ClipboardHandler extends BaseInputHandler {
  readonly name = 'clipboard';
  readonly priority = 0;

  private onPaste!: (e: ClipboardEvent) => Promise<void>;
  private onDrop!: (e: DragEvent) => Promise<void>;
  private onDragOver!: (e: DragEvent) => void;

  isActiveInMode(_mode: InteractionMode): boolean { return true; }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean { return false; }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: EngineContext): void {
    super.init(context);

    this.onPaste = async (e: ClipboardEvent): Promise<void> => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const items = e.clipboardData?.items;
      if (!items) return;

      // 1. SVG markup in text/plain or text/html
      for (const item of Array.from(items)) {
        if (item.kind !== 'string') continue;
        if (item.type !== 'text/plain' && item.type !== 'text/html') continue;
        const text = await new Promise<string>((res) => item.getAsString(res));
        if (text.trimStart().startsWith('<svg')) {
          e.preventDefault();
          const rect = context.canvas.getBoundingClientRect();
          const viewport = context.state.getViewport();
          const world = screenToWorld(rect.width / 2, rect.height / 2, viewport);
          await this.placeSvgText(text, world.x, world.y).catch(() => {});
          return;
        }
      }

      // 2. SVG file in clipboard
      const svgFile = Array.from(items).find((i) => i.kind === 'file' && i.type === 'image/svg+xml')?.getAsFile();
      if (svgFile) {
        e.preventDefault();
        const rect = context.canvas.getBoundingClientRect();
        const viewport = context.state.getViewport();
        const world = screenToWorld(rect.width / 2, rect.height / 2, viewport);
        await this.placeSvgFile(svgFile, world.x, world.y).catch(() => {});
        return;
      }

      // 3. Existing image-file path
      const file = getImageFile(items);
      if (!file) return;
      e.preventDefault();
      const rect = context.canvas.getBoundingClientRect();
      const viewport = context.state.getViewport();
      const world = screenToWorld(rect.width / 2, rect.height / 2, viewport);
      await this.placeImageFile(file, world.x, world.y).catch(() => {});
    };

    this.onDrop = async (e: DragEvent): Promise<void> => {
      e.preventDefault();

      const file = e.dataTransfer?.files[0];
      if (!file) return;

      const rect = context.canvas.getBoundingClientRect();
      const viewport = context.state.getViewport();
      const worldPoint = screenToWorld(
        e.clientX - rect.left,
        e.clientY - rect.top,
        viewport,
      );

      if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
        await this.placeSvgFile(file, worldPoint.x, worldPoint.y).catch(() => {});
        return;
      }
      if (!file.type.startsWith('image/')) return;
      await this.placeImageFile(file, worldPoint.x, worldPoint.y).catch(() => {});
    };

    this.onDragOver = (e: DragEvent): void => {
      e.preventDefault();
    };

    window.addEventListener('paste', this.onPaste);
    context.canvas.addEventListener('drop', this.onDrop);
    context.canvas.addEventListener('dragover', this.onDragOver);
  }

  private async placeImageFile(file: File, worldX: number, worldY: number): Promise<void> {
    const state = this.context.state;
    const [src, { width: naturalWidth, height: naturalHeight }] = await Promise.all([
      readFileAsDataURL(file),
      getImageDimensions(file),
    ]);

    const viewport = state.getViewport();
    const maxSize = screenDistanceToWorld(DEFAULT_IMAGE_SIZE_PX, viewport);
    const node = createImageNode(src, naturalWidth, naturalHeight, worldX, worldY, maxSize);

    // Insert into frame if applicable
    const graph = state.getGraph();
    const frameId = findFrameAtPoint(graph, worldX, worldY);

    if (frameId) {
      const offset = getParentWorldOffset(graph, frameId);
      const t = node.components.transform;
      const adjusted = {
        ...node,
        components: {
          ...node.components,
          transform: { ...t, x: t.x - offset.x, y: t.y - offset.y },
        },
      };
      state.addNode(adjusted, frameId);
    } else {
      state.addNode(node);
    }

    state.select([node.id]);
  }

  private async placeSvgText(svgText: string, worldX: number, worldY: number): Promise<void> {
    const { parseSvg } = await import('@repo/engine/svg-import');
    const { tree } = await parseSvg(svgText, { fontResolver: this.context.fontResolver });
    const root = {
      ...tree,
      components: { ...tree.components, transform: { ...tree.components.transform, x: worldX, y: worldY } },
    };
    (root as { _children?: unknown })._children = (tree as { _children?: unknown })._children;
    const state = this.context.state;
    const graph = state.getGraph();
    const frameId = findFrameAtPoint(graph, worldX, worldY);
    if (frameId) state.addNode(root, frameId);
    else state.addNode(root);
    attachTransientChildren(graph, root, root.id);
    state.select([root.id]);
  }

  private async placeSvgFile(file: File, worldX: number, worldY: number): Promise<void> {
    const svgText = await file.text();
    const { parseSvg } = await import('@repo/engine/svg-import');
    const { tree } = await parseSvg(svgText, { fontResolver: this.context.fontResolver });

    const root = {
      ...tree,
      components: {
        ...tree.components,
        transform: { ...tree.components.transform, x: worldX, y: worldY },
      },
    };
    (root as { _children?: unknown })._children = (tree as { _children?: unknown })._children;

    const state = this.context.state;
    const graph = state.getGraph();
    const frameId = findFrameAtPoint(graph, worldX, worldY);

    if (frameId) {
      state.addNode(root, frameId);
    } else {
      state.addNode(root);
    }
    attachTransientChildren(graph, root, root.id);
    state.select([root.id]);
  }

  destroy(): void {
    window.removeEventListener('paste', this.onPaste);
    this.context.canvas.removeEventListener('drop', this.onDrop);
    this.context.canvas.removeEventListener('dragover', this.onDragOver);
  }
}
