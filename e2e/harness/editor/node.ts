import { elementBounds, findUniqueByAccessibleName } from "../core/element.js";
import {
  clickBounds,
  dragBoundsBy,
  type Point,
  type Rect,
  type RelativePoint,
} from "../core/input.js";
import { resolveCanvasRoot } from "./canvas.js";

export interface EditorNode {
  bounds(): Promise<Rect>;
  click(relative?: RelativePoint): Promise<void>;
  dragBy(delta: Point): Promise<void>;
}

async function resolveNode(name: string): Promise<WebdriverIO.Element> {
  const root = await resolveCanvasRoot();
  return findUniqueByAccessibleName(name, root);
}

async function nodeBounds(name: string): Promise<Rect> {
  return elementBounds(await resolveNode(name));
}

export async function createEditorNode(name: string): Promise<EditorNode> {
  if (name.trim().length === 0) {
    throw new Error("Canvas accessible name cannot be empty");
  }
  await resolveNode(name);

  return Object.freeze({
    bounds: () => nodeBounds(name),
    async click(relative?: RelativePoint): Promise<void> {
      await clickBounds(await nodeBounds(name), relative);
    },
    async dragBy(delta: Point): Promise<void> {
      await dragBoundsBy(await nodeBounds(name), delta);
    },
  });
}
