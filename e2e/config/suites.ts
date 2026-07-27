import { fileURLToPath } from "node:url";
import { isAbsolute, relative, resolve, sep } from "node:path";

import {
  supportsCapability,
  type E2ETarget,
  type HarnessCapability,
} from "../harness/core/runtime/target.ts";
import {
  automationProfileTargets,
  type AutomationProfile,
  type AutomationProfileId,
} from "../harness/core/runtime/automationProfile.ts";
import { supportsAutomationCapability } from "../harness/core/runtime/adapters.ts";
import { E2E_SPECS_DIR, discoverSpecs } from "./specCatalog.ts";
import {
  buildPrimarySuitePatterns,
  type WdioSuiteSpecs,
} from "./suitePatterns.ts";

/**
 * The e2e SUITE TAXONOMY — a single, explicit registry of which spec files each
 * runnable suite owns. Every suite membership decision is made HERE, from the
 * declared globs/files below; the WDIO configs and package scripts read this
 * registry rather than guessing spec names at runtime. The taxonomy unit test
 * (`__tests__/config/suites.test.ts`) proves the registry exactly covers the
 * filesystem — no orphan spec (every file belongs to a primary suite) and no
 * phantom entry (every declared glob/file resolves to a real file).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SUITE MODEL
 *
 *   PRIMARY suites   — own a directory of specs (`specs/<name>/**`). Exactly one
 *                      per product area: editor, app, renderer, performance,
 *                      macOS shell, future.
 *   COMPOSED suites  — curated selections over the primaries:
 *                        smoke      — a tiny, fast gate (one editor + one input
 *                                     spec) run on every change.
 *                        full       — every CURRENT-PRODUCT primary, EXCLUDING
 *                                     `future` (which is expected-red). Target
 *                                     eligibility is capability-driven.
 *                        creation   — the shape-creation slice of `editor`.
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
 *                          `macos-shell` (Mac2), `full`.
 *   EXPECTED-RED       — `future`: oracle specs for not-yet-built behavior; run
 *                          on purpose to watch for a feature landing, never in a
 *                          gating run.
 * ────────────────────────────────────────────────────────────────────────────
 */

/** Repo-absolute path to the e2e package root (…/e2e). */
const e2eRoot = fileURLToPath(new URL("..", import.meta.url));

/** Resolve an e2e-root-relative spec glob/file to an absolute WDIO pattern. */
export function e2eSpec(relative: string): string {
  return resolve(e2eRoot, relative);
}

export type PrimarySuiteName =
  | "editor"
  | "app"
  | "renderer"
  | "performance"
  | "macos-shell"
  | "future";

export type ComposedSuiteName = "smoke" | "full" | "creation" | "quarantine";

export type SuiteName = PrimarySuiteName | ComposedSuiteName;

/** Cadence hint used by the docs above; not enforced at runtime. */
export type SuiteCost = "cheap" | "expensive";

interface PrimarySuiteDef {
  /** e2e-root-relative directory this suite owns (all its `*.e2e.ts` specs). */
  readonly dir: string;
  /** Platforms on which this product area exists. Omitted means every platform. */
  readonly platforms?: readonly E2ETarget["os"][];
  /** Semantic harness capabilities required by every spec in the suite. */
  readonly requires?: readonly HarnessCapability[];
  /** Cadence hint — cheap suites run frequently, expensive ones are opt-in. */
  readonly cost: SuiteCost;
  /** Oracle specs for unbuilt behavior — expected to fail today. */
  readonly expectedRed: boolean;
  /** Whether specs may share one mounted editor worker by default. */
  readonly execution: "resettable" | "isolated";
}

/**
 * The primary suites. Membership is a directory prefix: a spec belongs to a
 * primary suite iff its path is under that suite's `dir`. This is the single
 * source of truth — never branch on a spec filename anywhere else.
 */
export const PRIMARY_SUITES = {
  editor: {
    dir: "specs/editor",
    cost: "cheap",
    expectedRed: false,
    execution: "resettable",
  },
  app: {
    dir: "specs/app",
    cost: "cheap",
    expectedRed: false,
    execution: "resettable",
  },
  renderer: {
    dir: "specs/renderer",
    requires: ["visualComparison"],
    cost: "expensive",
    expectedRed: false,
    execution: "resettable",
  },
  performance: {
    dir: "specs/performance",
    requires: ["webPageExecution"],
    cost: "expensive",
    expectedRed: false,
    execution: "isolated",
  },
  "macos-shell": {
    dir: "specs/native",
    platforms: ["macos"],
    requires: ["macosShell"],
    cost: "expensive",
    expectedRed: false,
    execution: "isolated",
  },
  future: {
    dir: "specs/future",
    cost: "expensive",
    expectedRed: true,
    execution: "isolated",
  },
} as const satisfies Record<PrimarySuiteName, PrimarySuiteDef>;

/** Stable ordering of every primary suite name. */
export const PRIMARY_SUITE_NAMES = [
  "editor",
  "app",
  "renderer",
  "performance",
  "macos-shell",
  "future",
] as const satisfies readonly PrimarySuiteName[];

/** Stable ordering of every canonical composed suite name. */
export const COMPOSED_SUITE_NAMES = [
  "smoke",
  "full",
  "creation",
  "quarantine",
] as const satisfies readonly ComposedSuiteName[];

/** Stable ordering of every canonical suite name exposed to callers. */
export const SUITE_NAMES = [
  ...PRIMARY_SUITE_NAMES,
  ...COMPOSED_SUITE_NAMES,
] as const satisfies readonly SuiteName[];

/**
 * The `full` suite's members: every current-product primary, EXCLUDING the
 * expected-red `future` suite. The builder drops any member whose platform or
 * capability requirements are unavailable on the selected target.
 */
export const FULL_SUITE_MEMBERS = [
  "editor",
  "app",
  "renderer",
  "performance",
  "macos-shell",
] as const satisfies readonly PrimarySuiteName[];

export interface SpecEligibility {
  /** Platforms on which this specific behavior is meaningful. */
  readonly platforms?: readonly E2ETarget["os"][];
  /** Capabilities required in addition to its owning primary suite. */
  readonly requires?: readonly HarnessCapability[];
  /** Automation backends allowed to execute this spec. */
  readonly automationProfiles?: readonly AutomationProfileId[];
  /** Whether suites exclude this spec unless it is selected by path. */
  readonly explicitOnly?: boolean;
}

/**
 * Narrow exceptions inside otherwise shared product-area suites. Specs absent
 * from this registry inherit only their primary suite's eligibility. This is
 * explicit data, not runtime filename inference.
 */
export const SPEC_ELIGIBILITY: Readonly<Record<string, SpecEligibility>> =
  Object.freeze({
    "specs/app/import-export.e2e.ts": { requires: ["fileImport"] },
    "specs/app/keyboard-clipboard.e2e.ts": { requires: ["keyboard"] },
    "specs/editor/create-delete-undo.e2e.ts": { requires: ["keyboard"] },
    "specs/editor/components-instances.e2e.ts": {
      requires: ["visualComparison"],
    },
    "specs/editor/creation/native-pointer.delivery.gate.e2e.ts": {
      automationProfiles: ["macos-embedded"],
      explicitOnly: true,
    },
    "specs/editor/creation/native-pointer.gate.e2e.ts": {
      automationProfiles: ["macos-embedded"],
      explicitOnly: true,
    },
    "specs/editor/handles.e2e.ts": { requires: ["visualComparison"] },
    "specs/editor/hierarchy.e2e.ts": { requires: ["keyboard"] },
    "specs/editor/move-node.e2e.ts": { requires: ["visualComparison"] },
    "specs/editor/selection.e2e.ts": {
      requires: ["keyboard", "visualComparison"],
    },
    "specs/editor/text-editing.e2e.ts": {
      requires: ["keyboard", "visualComparison"],
    },
    "specs/editor/transforms.e2e.ts": {
      requires: ["keyboard", "visualComparison"],
    },
    "specs/editor/viewport.e2e.ts": {
      requires: ["scrollWheel", "keyboard"],
    },
  } satisfies Readonly<Record<string, SpecEligibility>>);

/**
 * Specs that intentionally own their whole browser/app session. These mutate
 * persistence, preferences, workspace lifecycle, import/export, or page
 * topology beyond the cheap-reset contract.
 */
export const ISOLATED_SPECS = [
  "specs/editor/persistence.e2e.ts",
  "specs/app/import-export.e2e.ts",
  "specs/app/preferences.e2e.ts",
  "specs/app/workspaces.e2e.ts",
] as const satisfies readonly string[];

/**
 * The `smoke` suite: a minimal, fast gate. One editor spec + one input spec —
 * enough to prove the app boots, the canvas renders, and input reaches it.
 * e2e-root-relative paths.
 */
export const SMOKE_SPECS = [
  "specs/editor/move-node.e2e.ts",
  "specs/app/input-smoke.e2e.ts",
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
 * Targeted integration gates that are runnable only through an explicit
 * `--spec`. They live beside the shared editor specs so their domain remains
 * obvious, but must not leak into generic editor/full runs on other automation
 * backends.
 */
export const EXPLICIT_ONLY_SPECS = [
  ...Object.entries(SPEC_ELIGIBILITY)
    .filter(([, eligibility]) => eligibility.explicitOnly === true)
    .map(([spec]) => spec),
] as const;

const CREATION_SPECS_DIR = "specs/editor/creation";

export type SpecSelection =
  | Readonly<{
      kind: "suites";
      names: readonly [SuiteName, ...SuiteName[]];
    }>
  | Readonly<{ kind: "spec"; path: string }>;

export class UnknownSuiteError extends Error {
  readonly suiteName: string;
  readonly knownSuiteNames: readonly SuiteName[];

  constructor(suiteName: string) {
    super(
      `Unknown E2E suite ${JSON.stringify(suiteName)}. Known suites: ${SUITE_NAMES.map((name) => JSON.stringify(name)).join(", ")}`,
    );
    this.name = "UnknownSuiteError";
    this.suiteName = suiteName;
    this.knownSuiteNames = SUITE_NAMES;
  }
}

export class UnavailableSuiteError extends Error {
  readonly suiteName: SuiteName;
  readonly targetId: E2ETarget["id"];

  constructor(suiteName: SuiteName, targetId: E2ETarget["id"]) {
    super(
      `E2E suite ${JSON.stringify(suiteName)} has no available specs on target ${JSON.stringify(targetId)}`,
    );
    this.name = "UnavailableSuiteError";
    this.suiteName = suiteName;
    this.targetId = targetId;
  }
}

export class UnavailableSpecError extends Error {
  readonly specPath: string;
  readonly targetId: E2ETarget["id"];

  constructor(specPath: string, targetId: E2ETarget["id"]) {
    super(
      `E2E spec ${JSON.stringify(specPath)} is unavailable on target ${JSON.stringify(targetId)}`,
    );
    this.name = "UnavailableSpecError";
    this.specPath = specPath;
    this.targetId = targetId;
  }
}

function isSuiteName(name: string): name is SuiteName {
  return (SUITE_NAMES as readonly string[]).includes(name);
}

function isPrimarySuiteName(name: SuiteName): name is PrimarySuiteName {
  return (PRIMARY_SUITE_NAMES as readonly SuiteName[]).includes(name);
}

/**
 * Resolve raw suite membership to concrete, sorted registry candidates.
 * Eligibility gates are deliberately applied later by `resolveSpecSelection`.
 */
export function resolveSuiteCandidates(name: string): readonly string[] {
  if (!isSuiteName(name)) throw new UnknownSuiteError(name);

  const discovered = discoverSpecs();
  if (isPrimarySuiteName(name)) {
    return discovered.filter((spec) =>
      primarySuitesForSpec(spec).includes(name),
    );
  }

  const quarantine = new Set<string>(QUARANTINE);
  switch (name) {
    case "smoke": {
      const smoke = new Set<string>(SMOKE_SPECS);
      return discovered.filter((spec) => smoke.has(spec));
    }
    case "full":
      return discovered.filter((spec) => {
        const primary = primarySuitesForSpec(spec)[0];
        return (
          primary !== undefined &&
          (FULL_SUITE_MEMBERS as readonly PrimarySuiteName[]).includes(
            primary,
          ) &&
          !quarantine.has(spec)
        );
      });
    case "creation":
      return discovered.filter((spec) =>
        spec.startsWith(`${CREATION_SPECS_DIR}/`),
      );
    case "quarantine":
      return discovered.filter((spec) => quarantine.has(spec));
  }
}

function normalizeExplicitSpecPath(path: string): string {
  const e2eRoot = resolve(E2E_SPECS_DIR, "..");
  const absolutePath = isAbsolute(path)
    ? resolve(path)
    : resolve(e2eRoot, path);
  const relativePath = relative(E2E_SPECS_DIR, absolutePath);
  if (
    isAbsolute(relativePath) ||
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`)
  ) {
    throw new Error(
      `Spec path ${JSON.stringify(path)} is outside the E2E specs directory`,
    );
  }

  return `specs/${relativePath.split(sep).join("/")}`;
}

/**
 * Resolve an explicit spec or named suite for one product target.
 *
 * Named suites apply gates in order: raw membership, explicit-only removal,
 * then target eligibility. Explicit paths bypass only the explicit-only gate.
 */
export function resolveSpecSelection(
  selection: SpecSelection,
  target: Readonly<E2ETarget>,
): readonly string[] {
  if (selection.kind === "spec") {
    const spec = normalizeExplicitSpecPath(selection.path);
    if (!discoverSpecs().includes(spec)) {
      throw new Error(
        `Spec path ${JSON.stringify(selection.path)} is not a discovered E2E spec`,
      );
    }
    if (!isSpecTargetEligible(target, spec)) {
      throw new UnavailableSpecError(spec, target.id);
    }
    return [spec];
  }

  if (selection.names.length === 0) {
    throw new Error("E2E selection requires at least one suite");
  }

  const explicitOnly = new Set<string>(EXPLICIT_ONLY_SPECS);
  const selected = new Set<string>();
  for (const name of selection.names) {
    const candidates = resolveSuiteCandidates(name)
      .filter((spec) => !explicitOnly.has(spec))
      .filter((spec) => isSpecTargetEligible(target, spec));
    if (candidates.length === 0) {
      throw new UnavailableSuiteError(name, target.id);
    }
    for (const spec of candidates) selected.add(spec);
  }
  return discoverSpecs().filter((spec) => selected.has(spec));
}

const SPEC_GLOB_SUFFIX = "**/*.e2e.ts";

/** Absolute WDIO glob for a primary suite's directory. */
function primarySuiteGlob(name: PrimarySuiteName): string {
  return e2eSpec(`${PRIMARY_SUITES[name].dir}/${SPEC_GLOB_SUFFIX}`);
}

function targetAllowsEligibility(
  target: Readonly<E2ETarget>,
  eligibility: SpecEligibility,
): boolean {
  return (
    (eligibility.platforms === undefined ||
      eligibility.platforms.includes(target.os)) &&
    (eligibility.requires ?? []).every((capability) =>
      supportsCapability(target, capability),
    )
  );
}

function profileAllowsEligibility(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  eligibility: SpecEligibility,
): boolean {
  return (
    automationProfileTargets(automationProfile, target) &&
    targetAllowsEligibility(target, eligibility) &&
    (eligibility.automationProfiles === undefined ||
      eligibility.automationProfiles.includes(automationProfile.id)) &&
    (eligibility.requires ?? []).every((capability) =>
      supportsAutomationCapability(target, automationProfile, capability),
    )
  );
}

/**
 * The primary suites a given spec belongs to. Selection is registry-driven:
 * a directory-prefix match against `PRIMARY_SUITES`, never a filename guess.
 * `spec` is an e2e-root-relative POSIX path (e.g. `specs/editor/x.e2e.ts`).
 */
export function primarySuitesForSpec(spec: string): PrimarySuiteName[] {
  const normalized = spec.split("\\").join("/");
  return PRIMARY_SUITE_NAMES.filter((name) => {
    const dir = PRIMARY_SUITES[name].dir;
    return normalized === dir || normalized.startsWith(`${dir}/`);
  });
}

/** Capabilities a spec requires through its primary suite and narrow metadata. */
export function requirementsForSpec(
  spec: string,
): readonly HarnessCapability[] {
  const normalized = spec.split("\\").join("/");
  const primary = primarySuitesForSpec(normalized)[0];
  if (primary === undefined) return [];
  return [
    ...((PRIMARY_SUITES[primary] as PrimarySuiteDef).requires ?? []),
    ...(SPEC_ELIGIBILITY[normalized]?.requires ?? []),
  ];
}

/** Explicit automation-profile allowlist for a spec, when one is declared. */
export function automationProfilesForSpec(
  spec: string,
): readonly AutomationProfileId[] | undefined {
  return SPEC_ELIGIBILITY[spec.split("\\").join("/")]?.automationProfiles;
}

/** Whether one concrete spec is meaningful and supported by the product target. */
export function isSpecTargetEligible(
  target: Readonly<E2ETarget>,
  spec: string,
): boolean {
  const normalized = spec.split("\\").join("/");
  const primaries = primarySuitesForSpec(normalized);
  if (primaries.length !== 1) return false;
  const primary = primaries[0];
  if (primary === undefined) return false;
  return (
    targetAllowsEligibility(
      target,
      PRIMARY_SUITES[primary] as PrimarySuiteDef,
    ) && targetAllowsEligibility(target, SPEC_ELIGIBILITY[normalized] ?? {})
  );
}

/** Whether one concrete spec can run through a particular automation profile. */
export function isSpecProfileEligible(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  spec: string,
): boolean {
  const normalized = spec.split("\\").join("/");
  if (!isSpecTargetEligible(target, normalized)) return false;
  if (!automationProfileTargets(automationProfile, target)) return false;
  const profileAllowlist = automationProfilesForSpec(normalized);
  return (
    (profileAllowlist === undefined ||
      profileAllowlist.includes(automationProfile.id)) &&
    requirementsForSpec(normalized).every((capability) =>
      supportsAutomationCapability(target, automationProfile, capability),
    )
  );
}

/** Worker lifecycle shape for one concrete registry-owned spec. */
export function executionForSpec(spec: string): PrimarySuiteDef["execution"] {
  const normalized = spec.split("\\").join("/");
  const primary = primarySuitesForSpec(normalized)[0];
  if (primary === undefined) {
    throw new Error(
      `E2E spec ${JSON.stringify(spec)} does not belong to a primary suite`,
    );
  }
  if ((ISOLATED_SPECS as readonly string[]).includes(normalized)) {
    return "isolated";
  }
  return PRIMARY_SUITES[primary].execution;
}

export type { WdioSpecEntry, WdioSuiteSpecs } from "./suitePatterns.ts";

function primarySuitePatterns(
  name: PrimarySuiteName,
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): WdioSuiteSpecs | undefined {
  if (
    !profileAllowsEligibility(
      target,
      automationProfile,
      PRIMARY_SUITES[name] as PrimarySuiteDef,
    )
  ) {
    return undefined;
  }
  const dir = PRIMARY_SUITES[name].dir;
  const excludedSpecs = new Set([
    ...EXPLICIT_ONLY_SPECS.filter((spec) => spec.startsWith(`${dir}/`)),
    ...QUARANTINE.filter((spec) => spec.startsWith(`${dir}/`)),
    ...Object.keys(SPEC_ELIGIBILITY).filter(
      (spec) =>
        spec.startsWith(`${dir}/`) &&
        !isSpecProfileEligible(target, automationProfile, spec),
    ),
  ]);
  const isolatedSpecs = ISOLATED_SPECS.filter(
    (spec) =>
      spec.startsWith(`${dir}/`) &&
      isSpecProfileEligible(target, automationProfile, spec),
  );
  return buildPrimarySuitePatterns({
    suiteGlob: primarySuiteGlob(name),
    execution: PRIMARY_SUITES[name].execution,
    excludedSpecs,
    isolatedSpecs,
    resolveSpec: e2eSpec,
  });
}

function creationSuitePatterns(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): WdioSuiteSpecs {
  const exclusions = Object.keys(SPEC_ELIGIBILITY)
    .filter(
      (spec) =>
        spec.startsWith(`${CREATION_SPECS_DIR}/`) &&
        (SPEC_ELIGIBILITY[spec]?.explicitOnly === true ||
          !isSpecProfileEligible(target, automationProfile, spec)),
    )
    .map((spec) => `!${e2eSpec(spec)}`);
  return [
    [e2eSpec(`${CREATION_SPECS_DIR}/${SPEC_GLOB_SUFFIX}`), ...exclusions],
  ];
}

/**
 * Build the WDIO `suites` map for a target. A primary suite is omitted when its
 * requirements are unavailable. Narrowly incompatible specs are excluded from
 * an otherwise shared suite with explicit negative patterns. `quarantine` may
 * be empty — WDIO reports an empty requested suite loudly, which is the intended
 * signal when nothing is quarantined.
 */
export function wdioSuitesForTarget(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Record<string, WdioSuiteSpecs> {
  const suites: Record<string, WdioSuiteSpecs> = {};

  for (const name of PRIMARY_SUITE_NAMES) {
    const patterns = primarySuitePatterns(name, target, automationProfile);
    if (patterns !== undefined) suites[name] = patterns;
  }

  const smoke = SMOKE_SPECS.filter((spec) =>
    isSpecProfileEligible(target, automationProfile, spec),
  ).map((relative) => e2eSpec(relative));
  suites.smoke = smoke.length === 0 ? [] : [smoke];

  const fullEntries = FULL_SUITE_MEMBERS.flatMap(
    (name) => primarySuitePatterns(name, target, automationProfile) ?? [],
  );
  const sharedGroups = fullEntries.filter((entry): entry is string[] =>
    Array.isArray(entry),
  );
  const isolatedEntries = fullEntries.filter(
    (entry): entry is string => typeof entry === "string",
  );
  const shared = sharedGroups.flat();
  suites.full =
    shared.length === 0 ? isolatedEntries : [shared, ...isolatedEntries];
  suites.creation = creationSuitePatterns(target, automationProfile);
  suites.quarantine = QUARANTINE.filter((spec) =>
    isSpecProfileEligible(target, automationProfile, spec),
  ).map((relative) => e2eSpec(relative));

  return suites;
}
