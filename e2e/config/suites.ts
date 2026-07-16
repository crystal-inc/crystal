import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import type { E2ETarget } from "../harness/core/target.js";

/**
 * The e2e SUITE TAXONOMY — a single, explicit registry of which spec files each
 * runnable suite owns. Every suite membership decision is made HERE, from the
 * declared globs/files below; the WDIO configs and package scripts read this
 * registry rather than guessing spec names at runtime. The taxonomy unit test
 * (`tests/unit/suites.test.ts`) proves the registry exactly covers the
 * filesystem — no orphan spec (every file belongs to a primary suite) and no
 * phantom entry (every declared glob/file resolves to a real file).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SUITE MODEL
 *
 *   PRIMARY suites   — own a directory of specs (`tests/<name>/**`). Exactly one
 *                      per product area: editor, app, renderer, performance,
 *                      native, future.
 *   COMPOSED suites  — curated selections over the primaries:
 *                        smoke      — a tiny, fast gate (one editor + one input
 *                                     spec) run on every change.
 *                        full       — every CURRENT-PRODUCT primary, EXCLUDING
 *                                     `future` (which is expected-red). Native
 *                                     is folded in only on the macOS target.
 *                        quarantine — known-flaky specs, kept OUT of the gating
 *                                     smoke/full suites and only run explicitly.
 *
 * Because WDIO's `--suite` REPLACES the base `specs` glob (see @wdio/config
 * `ConfigParser.getSpecs`), a suite's files are discoverable purely from this
 * registry — the config keeps a cheap default `specs` (editor) and exposes
 * every other suite through `suites`.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * COST-AWARE CADENCE (Step 4 — documented as data + comments, NOT in a README)
 *
 *   CHEAP / FREQUENT   — run on every change or in a tight local loop:
 *                          `smoke`, web `editor`.
 *   OPT-IN / EXPENSIVE — run deliberately (heavier, slower, or host-gated):
 *                          `renderer` (visual diffing), `performance`,
 *                          `native` (macOS + Appium), `full`.
 *   EXPECTED-RED       — `future`: oracle specs for not-yet-built behavior; run
 *                          on purpose to watch for a feature landing, never in a
 *                          gating run.
 *
 * See `SUITE_CADENCE` below for the machine-readable form.
 * ────────────────────────────────────────────────────────────────────────────
 */

/** Repo-absolute path to the e2e package root (…/e2e). */
const e2eRoot = fileURLToPath(new URL("..", import.meta.url));

/** Absolute path to the e2e `tests` directory (spec root). */
export const E2E_TESTS_DIR = resolve(e2eRoot, "tests");

/** Resolve an e2e-root-relative spec glob/file to an absolute WDIO pattern. */
export function e2eSpec(relative: string): string {
  return resolve(e2eRoot, relative);
}

export type PrimarySuiteName =
  | "editor"
  | "app"
  | "renderer"
  | "performance"
  | "native"
  | "future";

export type ComposedSuiteName = "smoke" | "full" | "quarantine";

export type SuiteName = PrimarySuiteName | ComposedSuiteName;

/** Cadence hint used by the docs above; not enforced at runtime. */
export type SuiteCost = "cheap" | "expensive";

interface PrimarySuiteDef {
  /** e2e-root-relative directory this suite owns (all its `*.e2e.ts` specs). */
  readonly dir: string;
  /** Runnable only on the macOS target (native OS-shell coverage). */
  readonly nativeOnly: boolean;
  /** Cadence hint — cheap suites run frequently, expensive ones are opt-in. */
  readonly cost: SuiteCost;
  /** Oracle specs for unbuilt behavior — expected to fail today. */
  readonly expectedRed: boolean;
}

/**
 * The primary suites. Membership is a directory prefix: a spec belongs to a
 * primary suite iff its path is under that suite's `dir`. This is the single
 * source of truth — never branch on a spec filename anywhere else.
 */
export const PRIMARY_SUITES = {
  editor: {
    dir: "tests/editor",
    nativeOnly: false,
    cost: "cheap",
    expectedRed: false,
  },
  app: {
    dir: "tests/app",
    nativeOnly: false,
    cost: "cheap",
    expectedRed: false,
  },
  renderer: {
    dir: "tests/renderer",
    nativeOnly: false,
    cost: "expensive",
    expectedRed: false,
  },
  performance: {
    dir: "tests/performance",
    nativeOnly: false,
    cost: "expensive",
    expectedRed: false,
  },
  native: {
    dir: "tests/native",
    nativeOnly: true,
    cost: "expensive",
    expectedRed: false,
  },
  future: {
    dir: "tests/future",
    nativeOnly: false,
    cost: "expensive",
    expectedRed: true,
  },
} as const satisfies Record<PrimarySuiteName, PrimarySuiteDef>;

/** Stable ordering of every primary suite name. */
export const PRIMARY_SUITE_NAMES = [
  "editor",
  "app",
  "renderer",
  "performance",
  "native",
  "future",
] as const satisfies readonly PrimarySuiteName[];

/**
 * The `full` suite's members: every current-product primary, EXCLUDING the
 * expected-red `future` suite. Native is included here but the per-target WDIO
 * builder drops it on the web target.
 */
export const FULL_SUITE_MEMBERS = [
  "editor",
  "app",
  "renderer",
  "performance",
  "native",
] as const satisfies readonly PrimarySuiteName[];

/**
 * The `smoke` suite: a minimal, fast gate. One editor spec + one input spec —
 * enough to prove the app boots, the canvas renders, and input reaches it.
 * e2e-root-relative paths.
 */
export const SMOKE_SPECS = [
  "tests/editor/move-node.e2e.ts",
  "tests/app/input-smoke.e2e.ts",
] as const satisfies readonly string[];

/**
 * Known-flaky specs, kept OUT of the gating `smoke`/`full` suites. This is a
 * quarantine, NOT a silent retry: a quarantined spec still runs — via
 * `--suite quarantine` and, for pass-rate evidence, via the repeat command
 * (`wdio ... --suite <name> --repeat <N>`) — so flakiness surfaces as data
 * instead of being masked by an auto-retry. Empty until a spec earns its place.
 * e2e-root-relative paths.
 */
export const QUARANTINE: readonly string[] = [];

/**
 * Machine-readable cadence map (mirrors the doc block above). Consumers can key
 * cost decisions off this instead of re-deriving from `PRIMARY_SUITES.cost`.
 */
export const SUITE_CADENCE = {
  /** Run on every change / in a tight local loop. */
  cheap: ["smoke", "editor", "app"],
  /** Run deliberately — heavier, slower, or host-gated. */
  expensive: ["renderer", "performance", "native", "full"],
  /** Run on purpose to watch for a feature landing; never gate on these. */
  expectedRed: ["future"],
} as const satisfies Record<string, readonly SuiteName[]>;

const SPEC_GLOB_SUFFIX = "**/*.e2e.ts";

/** Absolute WDIO glob for a primary suite's directory. */
function primarySuiteGlob(name: PrimarySuiteName): string {
  return e2eSpec(`${PRIMARY_SUITES[name].dir}/${SPEC_GLOB_SUFFIX}`);
}

/** Whether a primary suite is runnable only on the macOS target. */
export function isNativeOnly(name: PrimarySuiteName): boolean {
  return PRIMARY_SUITES[name].nativeOnly;
}

/**
 * The primary suites a given spec belongs to. Selection is registry-driven:
 * a directory-prefix match against `PRIMARY_SUITES`, never a filename guess.
 * `spec` is an e2e-root-relative POSIX path (e.g. `tests/editor/x.e2e.ts`).
 */
export function primarySuitesForSpec(spec: string): PrimarySuiteName[] {
  const normalized = spec.split("\\").join("/");
  return PRIMARY_SUITE_NAMES.filter((name) => {
    const dir = PRIMARY_SUITES[name].dir;
    return normalized === dir || normalized.startsWith(`${dir}/`);
  });
}

/**
 * Build the WDIO `suites` map for a target. The web target OMITS native-only
 * suites (so `--suite native` on web fails loudly rather than running native
 * specs headless); the macOS target includes them. `full` folds native in only
 * on macOS. `quarantine` may be empty — WDIO reports an empty requested suite
 * loudly, which is the intended signal when nothing is quarantined.
 *
 * Touch/mobile targets (`ios-simulator`, `android-emulator`) run the SAME
 * cross-platform suites (editor / app / renderer / performance / smoke / full)
 * through the touch binding — no per-target scenario rewrite. They deliberately
 * do NOT pick up the `native` suite: that suite is macOS OS-SHELL coverage
 * (window / menu / clipboard via `macos:` commands), which is macOS-specific.
 * The gate below is therefore `os === 'macos'`, not `host === 'native'` — a
 * native host is not automatically macOS-shell-capable. Mobile-native OS
 * behaviors get their own `.ios.e2e.ts` / `.android.e2e.ts` specs when they are
 * authored; until then a mobile target's `full` is every current-product
 * primary minus `native`.
 */
export function wdioSuitesForTarget(
  target: Readonly<E2ETarget>,
): Record<string, string[]> {
  const includeNative = target.os === "macos";
  const suites: Record<string, string[]> = {};

  for (const name of PRIMARY_SUITE_NAMES) {
    if (PRIMARY_SUITES[name].nativeOnly && !includeNative) continue;
    suites[name] = [primarySuiteGlob(name)];
  }

  suites.smoke = SMOKE_SPECS.map((relative) => e2eSpec(relative));
  suites.full = FULL_SUITE_MEMBERS.filter(
    (name) => includeNative || !PRIMARY_SUITES[name].nativeOnly,
  ).map((name) => primarySuiteGlob(name));
  suites.quarantine = QUARANTINE.map((relative) => e2eSpec(relative));

  return suites;
}
