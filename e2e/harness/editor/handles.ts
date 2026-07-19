import { elementBounds } from "../core/element.js";
import {
  type PointerInput,
  type Point,
  type Rect,
  type RelativePoint,
} from "../core/input.js";
import type { E2ETarget } from "../core/target.js";
import { resolveCanvasNamed } from "./canvas.js";

/**
 * An on-canvas contextual control (a resize/rotation handle, connector endpoint,
 * or path vertex) exposed by the product's accessibility mirror as a `role=button`
 * with a deterministic accessible name (e.g. `Movable rectangle — bottom right
 * resize handle`). It is resolved by the SAME accessible-name resolver as a scene
 * node, and its physical actions target the control's REPORTED bounds — the mirror
 * element is `pointer-events: none`, so the pointer lands on the underlying
 * renderer control at those coordinates.
 */
export interface EditorHandle {
  bounds(): Promise<Rect>;
  click(point?: RelativePoint): Promise<void>;
  dragBy(delta: Point): Promise<void>;
}

async function handleBounds(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<Rect> {
  return elementBounds(await resolveCanvasNamed(target, name));
}

export async function createEditorHandle(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  name: string,
): Promise<EditorHandle> {
  if (name.trim().length === 0) {
    throw new Error("Canvas control accessible name cannot be empty");
  }
  await resolveCanvasNamed(target, name);

  return Object.freeze({
    bounds: () => handleBounds(target, name),
    async click(point?: RelativePoint): Promise<void> {
      await input.clickBounds(
        await handleBounds(target, name),
        point === undefined ? undefined : { at: point },
      );
    },
    async dragBy(delta: Point): Promise<void> {
      await input.dragBoundsBy(await handleBounds(target, name), delta);
    },
  });
}
