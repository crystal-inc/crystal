import { elementBounds } from "../core/accessibility/element.ts";
import { type PointerInput, type Rect } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import { resolveCanvasNamed } from "./canvas.ts";
import {
  createPointerTarget,
  type PointerTargetActions,
} from "./pointerTarget.ts";

/**
 * An on-canvas contextual control (a resize/rotation handle, connector endpoint,
 * or path vertex) exposed by the product's accessibility mirror as a `role=button`
 * with a deterministic accessible name (e.g. `Movable rectangle — bottom right
 * resize handle`). It is resolved by the SAME accessible-name resolver as a scene
 * node, and its physical actions target the control's REPORTED bounds — the mirror
 * element is `pointer-events: none`, so the pointer lands on the underlying
 * renderer control at those coordinates.
 */
export interface EditorHandle extends PointerTargetActions {
  bounds(): Promise<Rect>;
}

async function handleBounds(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<Rect> {
  return elementBounds(
    await resolveCanvasNamed(target, automationProfile, name),
  );
}

export async function createEditorHandle(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  name: string,
): Promise<EditorHandle> {
  if (name.trim().length === 0) {
    throw new Error("Canvas control accessible name cannot be empty");
  }
  await resolveCanvasNamed(target, automationProfile, name);
  const bounds = () => handleBounds(target, automationProfile, name);

  return Object.freeze({
    bounds,
    ...createPointerTarget(bounds, input),
  });
}
