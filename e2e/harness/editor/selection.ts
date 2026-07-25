import {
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

interface WdioQuery {
  getElements(): PromiseLike<{
    readonly length: number;
    readonly [index: number]: WebdriverIO.Element;
  }>;
}

function isWdioQuery(query: unknown): query is WdioQuery {
  return typeof query === "object" && query !== null && "getElements" in query;
}

async function queryAll(
  root: WebdriverIO.Element,
  selector: string,
): Promise<readonly WebdriverIO.Element[]> {
  const query = root.$$(selector);
  const matches = isWdioQuery(query) ? await query.getElements() : await query;
  return Array.from(matches);
}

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
    marked = await queryAll(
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
