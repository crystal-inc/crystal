import { elementBounds } from "../core/element.js";
import { type PointerInput, type Rect } from "../core/input.js";
import type { E2ETarget } from "../core/target.js";
import { resolveCanvasNamed } from "./canvas.js";
import {
  createPointerTarget,
  type PointerTargetActions,
} from "./pointerTarget.js";

export interface EditorNode extends PointerTargetActions {
  bounds(): Promise<Rect>;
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
  const bounds = () => nodeBounds(target, name);

  return Object.freeze({
    bounds,
    ...createPointerTarget(bounds, input),
  });
}
