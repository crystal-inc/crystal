import { browser } from "@wdio/globals";

import type { ExecutionContext } from "../../config/executionProfile.ts";
import {
  findAllElements,
  findUniqueByAccessibleName,
  readAccessibleName,
} from "../core/accessibility/element.ts";
import type { PointerInput } from "../core/input/input.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import { accessibilityAdapterKey } from "../core/runtime/adapters.ts";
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
 * Resolve the single contextual control with accessible `name` inside the
 * canvas root.
 */
export async function resolveCanvasNamed(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WebdriverIO.Element> {
  const root = await resolveCanvasRoot(target, automationProfile);
  return findUniqueByAccessibleName(target, automationProfile, name, root);
}

export async function resolveCanvasNode(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WebdriverIO.Element> {
  const adapter = accessibilityAdapterKey(target, automationProfile);
  if (adapter !== "web-aria") {
    return findUniqueByAccessibleName(
      target,
      automationProfile,
      name,
      await resolveCanvasRoot(target, automationProfile),
    );
  }

  // WebKit can return a fresh element reference for the same ARIA root and then
  // inconsistently resolve its descendant query as empty. One document-scoped
  // CSS query expresses the same Canvas → scene-tree relationship atomically.
  const treeItems = await findAllElements<WebdriverIO.Element>(
    browser,
    '[role="main"][aria-label="Canvas"] [role="treeitem"]',
  );
  const names = await Promise.all(
    treeItems.map((element) =>
      readAccessibleName(target, automationProfile, element),
    ),
  );
  const matches = treeItems.filter((_, index) => names[index] === name);

  if (matches.length !== 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }

  const match = matches[0];
  if (match === undefined) {
    throw new Error(
      `Accessible-name query lost its sole match for ${JSON.stringify(name)}`,
    );
  }
  return match;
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
