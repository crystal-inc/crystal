import { parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { ExecutionContext } from "../../../config/executionProfile.ts";
import { visualAdapterKey } from "../../core/runtime/adapters.ts";
import type { E2ETarget } from "../../core/runtime/target.ts";
import type { AutomationProfile } from "../../core/runtime/automationProfile.ts";

const SAFE_VISUAL_TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const E2E_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

export function assertVisualTag(tag: string): void {
  if (!SAFE_VISUAL_TAG.test(tag)) {
    throw new Error(
      `Canvas visual tag must be safe lowercase kebab-case; received ${JSON.stringify(tag)}`,
    );
  }
}

export function visualBaselineDirectory(
  specFile: string,
  execution: ExecutionContext,
): string {
  const parsed = parse(resolve(specFile));
  if (parsed.ext !== ".ts" || !parsed.name.endsWith(".e2e")) {
    throw new Error(
      `Visual baseline owner must be an E2E spec file; received ${JSON.stringify(specFile)}`,
    );
  }
  const visualBaselineKey = execution.profile.visualBaselineKey;
  if (visualBaselineKey === null) {
    throw new Error(
      `Execution profile ${JSON.stringify(execution.profile.automationProfileId)} has no visual baseline identity`,
    );
  }
  return resolve(parsed.dir, `${parsed.name}.snapshots`, visualBaselineKey);
}

export function macOsVisualBaselinePath(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  tag: string,
  specFile: string,
): string {
  if (visualAdapterKey(target, automationProfile) !== "macos-png") {
    throw new Error(
      `Native Mac2 baseline requires the macOS target; received ${target.id}`,
    );
  }
  if (execution.profile.targetId !== target.id) {
    throw new Error("Visual execution profile does not belong to its target");
  }
  assertVisualTag(tag);
  return resolve(visualBaselineDirectory(specFile, execution), `${tag}.png`);
}

export interface MacOsVisualArtifactPaths {
  readonly actual: string;
  readonly expected: string;
  readonly diff: string;
}

export function macOsVisualArtifactPaths(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  tag: string,
): MacOsVisualArtifactPaths {
  if (visualAdapterKey(target, automationProfile) !== "macos-png") {
    throw new Error(
      `Native Mac2 visual artifacts require the macOS target; received ${target.id}`,
    );
  }
  if (execution.profile.targetId !== target.id) {
    throw new Error("Visual execution profile does not belong to its target");
  }
  assertVisualTag(tag);
  const root = resolve(
    E2E_ROOT,
    "artifacts",
    execution.profile.key,
    execution.runId,
    "visual",
  );
  return Object.freeze({
    actual: resolve(root, "actual", `${tag}.png`),
    expected: resolve(root, "expected", `${tag}.png`),
    diff: resolve(root, "diff", `${tag}.png`),
  });
}
