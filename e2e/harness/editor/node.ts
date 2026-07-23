import { elementBounds } from "../core/accessibility/element.ts";
import { type PointerInput, type Rect } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import { resolveCanvasNamed } from "./canvas.ts";
import {
  createPointerTarget,
  type PointerTargetActions,
} from "./pointerTarget.ts";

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
