import { browser } from "@wdio/globals";

import { findAllByAccessibleName } from "../core/accessibility/element.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import { observedValue, waitUntilValue } from "../core/wait.ts";

/**
 * Accessibility scale-measurement helpers (CORE, transport-only). Every metric
 * is keyed off the ONE public contract — the canvas root's accessible name and
 * its `aria-busy` readiness attribute — plus web-only in-page diagnostics
 * (`browser.execute`). No editor-harness import, no internal scene locator for
 * an action: the DOM-count / long-task probes are measurement, never a locator.
 *
 * The scale/perf runs these back are LIVE and HUMAN-GATED; this file only has to
 * typecheck under `pnpm --dir e2e check-types`.
 */

declare global {
  interface Window {
    /** Page-side `longtask` durations captured by `installLongTaskObserver`. */
    __glazeAccessibilityLongTasks?: number[];
  }
}

const CANVAS_ROOT_NAME = "Canvas";
const MIRROR_NODE_SELECTOR = "[data-node-id]";

/** The engine's chunk budget — no single materialization chunk may exceed it. */
export const CHUNK_BUDGET_MS = 12;

/** Per-scene initial-materialization budgets (warm build) from the plan. */
export const SCALE_MATERIALIZATION_BUDGET_MS: Readonly<
  Record<"1k" | "10k" | "100k", number>
> = Object.freeze({ "1k": 100, "10k": 1_000, "100k": 10_000 });

/** Generous readiness timeout so a cold 100k build is not a false timeout. */
const READINESS_TIMEOUT_MS = 30_000;

export interface CanvasReadinessOptions {
  readonly timeout?: number;
}

async function readCanvasBusy(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<"busy" | "ready" | "absent"> {
  const roots = await findAllByAccessibleName(
    target,
    automationProfile,
    CANVAS_ROOT_NAME,
    browser,
  );
  if (roots.length > 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(CANVAS_ROOT_NAME)}, found ${roots.length}`,
    );
  }
  const root = roots[0];
  if (root === undefined) return "absent";
  const busy = await root.getAttribute("aria-busy");
  return busy === "true" ? "busy" : "ready";
}

/**
 * Resolve once the canvas mirror has finished its chunked build: the single
 * `Canvas` root exists and its `aria-busy` is cleared. E2E waits on THIS before
 * a name query, so an offscreen-but-eventually-complete tree is never queried
 * mid-build.
 */
export async function waitForCanvasReady(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: CanvasReadinessOptions = {},
): Promise<void> {
  await waitUntilValue(
    async () => observedValue(await readCanvasBusy(target, automationProfile)),
    (state) => state === "ready",
    {
      description: "canvas accessibility build readiness (aria-busy cleared)",
      timeout: options.timeout ?? READINESS_TIMEOUT_MS,
    },
  );
}

/**
 * Wall-clock milliseconds from triggering a scene (`prepare`) to the mirror
 * reaching readiness — the initial-materialization metric the scale budgets gate.
 */
export async function measureMaterializationMs(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  prepare: () => Promise<void>,
  options: CanvasReadinessOptions = {},
): Promise<number> {
  const start = Date.now();
  await prepare();
  await waitForCanvasReady(target, automationProfile, options);
  return Date.now() - start;
}

/** Count the materialized mirror node elements (web-only diagnostic). */
export async function countMirrorNodes(): Promise<number> {
  return browser.execute(
    (selector: string) => document.querySelectorAll(selector).length,
    MIRROR_NODE_SELECTOR,
  );
}

/**
 * Install (or reset) a page-side `longtask` PerformanceObserver so a subsequent
 * `longestTaskMs()` reports the worst main-thread task since this call. Web-only.
 */
export async function installLongTaskObserver(): Promise<void> {
  await browser.execute(() => {
    const existing = window.__glazeAccessibilityLongTasks;
    if (existing) {
      existing.length = 0;
      return;
    }
    const durations: number[] = [];
    window.__glazeAccessibilityLongTasks = durations;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) durations.push(entry.duration);
    });
    observer.observe({ entryTypes: ["longtask"] });
  });
}

/** The longest main-thread task (ms) observed since `installLongTaskObserver`. */
export async function longestTaskMs(): Promise<number> {
  return browser.execute(() => {
    const durations = window.__glazeAccessibilityLongTasks ?? [];
    return durations.length === 0 ? 0 : Math.max(...durations);
  });
}

/** Milliseconds to resolve exactly one element by accessible name (both targets). */
export async function measureAccessibleNameLookupMs(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<number> {
  const start = Date.now();
  const matches = await findAllByAccessibleName(
    target,
    automationProfile,
    name,
    browser,
  );
  if (matches.length !== 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }
  return Date.now() - start;
}

/** Milliseconds for one caller-supplied reconcile action to settle. */
export async function measureReconcileMs(
  reconcile: () => Promise<void>,
): Promise<number> {
  const start = Date.now();
  await reconcile();
  return Date.now() - start;
}

/**
 * The `fraction` (0..1) percentile of `samples` using nearest-rank. Pure — the
 * reconcile/viewport p95 gates read this over their collected sample arrays.
 */
export function percentile(
  samples: readonly number[],
  fraction: number,
): number {
  if (samples.length === 0) {
    throw new Error("percentile requires at least one sample");
  }
  if (fraction < 0 || fraction > 1) {
    throw new Error("percentile fraction must be within [0, 1]");
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const rank = Math.ceil(fraction * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  const value = sorted[index];
  if (value === undefined) {
    throw new Error("percentile computed an out-of-range rank");
  }
  return value;
}
