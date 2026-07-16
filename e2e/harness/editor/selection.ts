import { isRetryableElementLookupError } from "../core/element.js";
import type { E2ETarget } from "../core/target.js";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from "../core/wait.js";
import { resolveCanvasRoot } from "./canvas.js";

/**
 * How the product's accessibility mirror marks a selected scene node.
 *
 * The mirror never renders `aria-selected` on `role="img"`/`role="group"` scene
 * elements (and the Layers/property panels expose selection only visually, with no
 * accessible attribute). Its ONE black-box-observable selection signal is an
 * accessible DESCRIPTION whose first token is `Selected` (or `Selected, Editing`).
 * This is real accessible state — never the diagnostic-only `data-node-id`.
 */
const SELECTED_TOKEN = "Selected";

interface WdioQuery {
  getElements(): PromiseLike<{
    readonly length: number;
    readonly [index: number]: WebdriverIO.Element;
  }>;
}

function isWdioQuery(query: unknown): query is WdioQuery {
  return typeof query === "object" && query !== null && "getElements" in query;
}

/**
 * Selector for the selected-scene-node mirror elements, scoped inside the canvas
 * root. Platform-divergent by necessity — a CSS attribute selector on web, an
 * XCUIElement predicate over the AX help attribute on macOS.
 */
function selectedMarkerSelector(target: Readonly<E2ETarget>): string {
  if (target.os === "macos") {
    return `-ios predicate string:help CONTAINS '${SELECTED_TOKEN}'`;
  }
  return `[aria-description*="${SELECTED_TOKEN}"]`;
}

/** The accessible attribute that carries a scene node's name, per platform. */
function nameAttribute(target: Readonly<E2ETarget>): string {
  return target.os === "macos" ? "title" : "aria-label";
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
  element: WebdriverIO.Element,
): Promise<string> {
  const name = await element.getAttribute(nameAttribute(target));
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("A selected scene node is missing its accessible name");
  }
  return name;
}

async function observeSelectedNames(
  target: Readonly<E2ETarget>,
): Promise<WaitObservation<readonly string[]>> {
  let root: WebdriverIO.Element;
  let marked: readonly WebdriverIO.Element[];
  try {
    root = await resolveCanvasRoot(target);
    marked = await queryAll(root, selectedMarkerSelector(target));
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error)) return retryableObservation(error);
    throw error;
  }

  try {
    const names = await Promise.all(
      marked.map((element) => readName(target, element)),
    );
    // Sorted so the result is independent of AX enumeration order.
    return observedValue(Object.freeze([...names].sort()));
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error)) return retryableObservation(error);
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
): Promise<readonly string[]> {
  return waitUntilValue(() => observeSelectedNames(target), () => true, {
    description: "canvas selection",
  });
}
