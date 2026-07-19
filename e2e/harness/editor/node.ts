import { elementBounds } from "../core/element.js";
import {
  type PointerInput,
  type Point,
  type Rect,
  type RelativePoint,
} from "../core/input.js";
import type { E2ETarget } from "../core/target.js";
import { resolveCanvasNamed } from "./canvas.js";

export interface EditorNode {
  bounds(): Promise<Rect>;
  click(point?: RelativePoint): Promise<void>;
  doubleClick(point?: RelativePoint): Promise<void>;
  rightClick(point?: RelativePoint): Promise<void>;
  dragBy(delta: Point): Promise<void>;
}

async function nodeBounds(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<Rect> {
  return elementBounds(await resolveCanvasNamed(target, name));
}

export async function createEditorNode(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  name: string,
): Promise<EditorNode> {
  if (name.trim().length === 0) {
    throw new Error("Canvas accessible name cannot be empty");
  }
  await resolveCanvasNamed(target, name);

  return Object.freeze({
    bounds: () => nodeBounds(target, name),
    async click(point?: RelativePoint): Promise<void> {
      await input.clickBounds(
        await nodeBounds(target, name),
        point === undefined ? undefined : { at: point },
      );
    },
    async doubleClick(point?: RelativePoint): Promise<void> {
      await input.doubleClick(
        await nodeBounds(target, name),
        point === undefined ? undefined : { at: point },
      );
    },
    async rightClick(point?: RelativePoint): Promise<void> {
      await input.rightClick(
        await nodeBounds(target, name),
        point === undefined ? undefined : { at: point },
      );
    },
    async dragBy(delta: Point): Promise<void> {
      await input.dragBoundsBy(await nodeBounds(target, name), delta);
    },
  });
}
