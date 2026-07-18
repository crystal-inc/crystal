import { browser } from "@wdio/globals";

import type { ExecutionContext } from "../../config/executionProfile.js";
import { findUniqueByAccessibleName } from "../core/element.js";
import type { PointerInput } from "../core/input.js";
import type { E2ETarget } from "../core/target.js";
import { createCanvasViewport, type CanvasViewport } from "./viewport.js";
import { matchCanvasVisual } from "./visual.js";

const CANVAS_NAME = "Canvas";

export async function resolveCanvasRoot(
  target: Readonly<E2ETarget>,
): Promise<WebdriverIO.Element> {
  return findUniqueByAccessibleName(target, CANVAS_NAME, browser);
}

/**
 * Resolve the single element with accessible `name` INSIDE the canvas root. The
 * one canvas-scoped lookup shared by scene nodes (`node.ts`) and on-canvas
 * contextual controls (`handles.ts`) so both use the exact same accessible-name
 * resolver, scoped identically.
 */
export async function resolveCanvasNamed(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<WebdriverIO.Element> {
  const root = await resolveCanvasRoot(target);
  return findUniqueByAccessibleName(target, name, root);
}

export interface CanvasHarness extends CanvasViewport {
  matchVisual(tag: string): Promise<void>;
}

export function createEditorCanvas(
  target: Readonly<E2ETarget>,
  input: PointerInput,
  execution: ExecutionContext,
): CanvasHarness {
  const viewport = createCanvasViewport(input, () => resolveCanvasRoot(target));
  return Object.freeze({
    ...viewport,
    async matchVisual(tag: string): Promise<void> {
      await matchCanvasVisual(
        target,
        execution,
        await resolveCanvasRoot(target),
        tag,
      );
    },
  });
}
