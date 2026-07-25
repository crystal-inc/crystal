import { browser } from "@wdio/globals";

import type { ExecutionContext } from "../../config/executionProfile.ts";
import { findUniqueByAccessibleName } from "../core/accessibility/element.ts";
import type { PointerInput } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import {
  createPointerTarget,
  type PointerTargetActions,
} from "./pointerTarget.ts";
import { createCanvasViewport, type CanvasViewport } from "./viewport.ts";
import { matchCanvasVisual } from "./visual/matchCanvasVisual.ts";

const CANVAS_NAME = "Canvas";

export async function resolveCanvasRoot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WebdriverIO.Element> {
  return findUniqueByAccessibleName(
    target,
    automationProfile,
    CANVAS_NAME,
    browser,
  );
}

/**
 * Resolve the single element with accessible `name` INSIDE the canvas root. The
 * one canvas-scoped lookup shared by scene nodes (`node.ts`) and on-canvas
 * contextual controls (`handles.ts`) so both use the exact same accessible-name
 * resolver, scoped identically.
 */
export async function resolveCanvasNamed(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WebdriverIO.Element> {
  const root = await resolveCanvasRoot(target, automationProfile);
  return findUniqueByAccessibleName(target, automationProfile, name, root);
}

export interface CanvasHarness extends CanvasViewport, PointerTargetActions {
  matchVisual(tag: string): Promise<void>;
}

export function createEditorCanvas(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  execution: ExecutionContext,
): CanvasHarness {
  const viewport = createCanvasViewport(() =>
    resolveCanvasRoot(target, automationProfile),
  );
  return Object.freeze({
    ...viewport,
    ...createPointerTarget(viewport.bounds, input),
    async matchVisual(tag: string): Promise<void> {
      await matchCanvasVisual(
        target,
        automationProfile,
        execution,
        await resolveCanvasRoot(target, automationProfile),
        tag,
      );
    },
  });
}
