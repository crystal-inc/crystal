import {
  findAllElements,
  isRetryableElementLookupError,
  readAccessibleName,
  selectorForSelectedMarker,
} from "../core/accessibility/element.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from "../core/wait.ts";
import { resolveCanvasRoot } from "./canvas.ts";

/**
 * How the product's accessibility mirror marks a selected scene node.
 *
 * The mirror never renders `aria-selected` on `role="img"`/`role="group"` scene
 * elements. The spatial mirror exposes its scene as a standards-valid
 * multiselectable tree, so the ONE black-box selection signal is the treeitem's
 * native `aria-selected` state (mapped to `XCUIElement.selected` by WebKit).
 * This is real accessible state — never the diagnostic-only `data-node-id`.
 */

async function readName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  element: WebdriverIO.Element,
): Promise<string> {
  try {
    return await readAccessibleName(target, automationProfile, element);
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      error.message === "Element is missing its accessible name"
    ) {
      throw new Error("A selected scene node is missing its accessible name");
    }
    throw error;
  }
}

async function observeSelectedNames(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WaitObservation<readonly string[]>> {
  let root: WebdriverIO.Element;
  let marked: readonly WebdriverIO.Element[];
  try {
    root = await resolveCanvasRoot(target, automationProfile);
    marked = await findAllElements(
      root,
      selectorForSelectedMarker(target, automationProfile),
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }

  try {
    const names = await Promise.all(
      marked.map((element) => readName(target, automationProfile, element)),
    );
    // Sorted so the result is independent of AX enumeration order.
    return observedValue(Object.freeze([...names].sort()));
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }
}

/**
 * The accessible names of the currently selected scene nodes, sorted. Retries only
 * transient stale/no-such-element observations (a mid-reconcile frame), never a
 * specific value — the scenario composes its own wait when it needs a settled set.
 */
export async function readSelectedNames(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<readonly string[]> {
  return waitUntilValue(
    () => observeSelectedNames(target, automationProfile),
    () => true,
    {
      description: "canvas selection",
    },
  );
}

export async function waitForSelectedNames(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  expected: readonly string[],
): Promise<void> {
  const expectedNames = [...expected].sort();
  await waitUntilValue(
    () => observeSelectedNames(target, automationProfile),
    (actual) =>
      actual.length === expectedNames.length &&
      actual.every((name, index) => name === expectedNames[index]),
    {
      description: `canvas selection ${JSON.stringify(expectedNames)}`,
    },
  );
}
