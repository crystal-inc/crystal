import { elementBounds, findUniqueByAccessibleName } from "../core/element.js";
import {
  type PointerInput,
  type Point,
  type Rect,
  type RelativePoint,
} from "../core/input.js";
import type { E2ETarget } from "../core/target.js";
import { resolveCanvasRoot } from "./canvas.js";

export interface EditorNode {
  bounds(): Promise<Rect>;
  click(relative?: RelativePoint): Promise<void>;
  dragBy(delta: Point): Promise<void>;
}

async function resolveNode(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<WebdriverIO.Element> {
  const root = await resolveCanvasRoot(target);
  return findUniqueByAccessibleName(target, name, root);
}

async function nodeBounds(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<Rect> {
  return elementBounds(await resolveNode(target, name));
}

export async function createEditorNode(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  name: string,
): Promise<EditorNode> {
  if (name.trim().length === 0) {
    throw new Error("Canvas accessible name cannot be empty");
  }
  await resolveNode(target, name);

  return Object.freeze({
    bounds: () => nodeBounds(target, name),
    async click(relative?: RelativePoint): Promise<void> {
      await input.clickBounds(await nodeBounds(target, name), relative);
    },
    async dragBy(delta: Point): Promise<void> {
      await input.dragBoundsBy(await nodeBounds(target, name), delta);
    },
  });
}
