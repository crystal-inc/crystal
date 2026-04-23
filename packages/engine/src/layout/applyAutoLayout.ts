import type { TransformComponent } from '../nodes/types';
import type { LayoutConfig } from './types';
import {
  computeLayout,
  computeHugSize,
  type LayoutChildInput,
  type LayoutResult,
} from './computeLayout';

export interface AppliedLayout {
  /** Desired frame size after hug-resolution. Same as input when both axes are 'fixed'. */
  frameSize: { width: number; height: number };
  /** Map of childId → resolved local transform (position + size). */
  children: Map<string, LayoutResult>;
}

/**
 * Resolve the "auto-layout pass" for a single frame:
 *   1. Decide which axes hug — 'hug' on a config axis only takes effect when no
 *      flow child claims FILL on that axis (FILL needs free parent space).
 *   2. Compute the new frame size (hug ⇒ fit children, fixed ⇒ keep current).
 *   3. Run computeLayout against the *new* frame size and return child positions.
 *
 * Pure: does not touch the SceneGraph. The caller is responsible for writing
 * the returned values via its own update mechanism (renderer system, test
 * helper, or any future consumer).
 */
export function applyAutoLayout(
  frameTransform: TransformComponent,
  layout: LayoutConfig,
  childInputs: readonly LayoutChildInput[],
): AppliedLayout {
  const isHorizontal = layout.mode === 'horizontal';
  const hasFillPrimary = childInputs.some(
    (c) => !c.layoutChild?.isAbsolute && c.layoutChild?.sizingAlongPrimary === 'fill',
  );
  const hasFillCross = childInputs.some(
    (c) => !c.layoutChild?.isAbsolute && c.layoutChild?.sizingAlongCross === 'fill',
  );

  const widthSizing = layout.widthSizing ?? 'hug';
  const heightSizing = layout.heightSizing ?? 'hug';
  const hugWidth = widthSizing === 'hug' && !(isHorizontal ? hasFillPrimary : hasFillCross);
  const hugHeight = heightSizing === 'hug' && !(isHorizontal ? hasFillCross : hasFillPrimary);

  const hug = computeHugSize(layout, childInputs);
  const frameSize = {
    width: hugWidth ? hug.width : frameTransform.width,
    height: hugHeight ? hug.height : frameTransform.height,
  };

  const resolvedTransform: TransformComponent = {
    ...frameTransform,
    width: frameSize.width,
    height: frameSize.height,
  };
  const children = computeLayout(resolvedTransform, layout, childInputs);

  return { frameSize, children };
}
