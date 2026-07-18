import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";

import type { E2ETarget } from "../harness/core/target.js";
import { visualProfileFor } from "../harness/editor/visualProfile.js";

export interface ExecutionViewport {
  readonly width: number;
  readonly height: number;
}

export interface ExecutionProfileInput {
  readonly target: Readonly<E2ETarget>;
  readonly deviceName: string;
  readonly osVersion: string;
  readonly viewport: ExecutionViewport;
  readonly devicePixelRatio: number;
  readonly locale: string;
  readonly theme: "light" | "dark";
  readonly execution: "local" | "remote";
}

export interface TargetExecutionProfileOptions {
  readonly deviceName: string;
  readonly osVersion: string;
  readonly execution: "local" | "remote";
}

export interface ExecutionProfile {
  readonly targetId: E2ETarget["id"];
  readonly deviceName: string;
  readonly osVersion: string;
  readonly viewport: ExecutionViewport;
  readonly devicePixelRatio: number;
  readonly locale: string;
  readonly theme: "light" | "dark";
  readonly execution: "local" | "remote";
  /** Filesystem-safe identity of every deterministic execution invariant. */
  readonly key: string;
  /** Baseline identity derived from the same verified pixel-affecting profile. */
  readonly visualBaselineKey: string;
}

export interface ExecutionContext {
  readonly profile: ExecutionProfile;
  readonly runId: string;
}

type RunEnvironment = Readonly<Record<string, string | undefined>>;

interface RunIdDependencies {
  readonly now?: () => Date;
  readonly randomId?: () => string;
}

const SAFE_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function nonEmpty(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`Execution profile ${field} must be non-empty`);
  }
  return trimmed;
}

function positive(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `Execution profile ${field} must be a positive finite number`,
    );
  }
  return value;
}

export function createExecutionProfile(
  input: ExecutionProfileInput,
): ExecutionProfile {
  const deterministic = {
    targetId: input.target.id,
    deviceName: nonEmpty(input.deviceName, "deviceName"),
    osVersion: nonEmpty(input.osVersion, "osVersion"),
    viewport: {
      width: positive(input.viewport.width, "viewport.width"),
      height: positive(input.viewport.height, "viewport.height"),
    },
    devicePixelRatio: positive(input.devicePixelRatio, "devicePixelRatio"),
    locale: nonEmpty(input.locale, "locale"),
    theme: input.theme,
    execution: input.execution,
  } as const;
  const digest = createHash("sha256")
    .update(JSON.stringify(deterministic))
    .digest("hex")
    .slice(0, 16);
  const key = `${input.target.id}-${digest}`;

  return Object.freeze({
    ...deterministic,
    viewport: Object.freeze(deterministic.viewport),
    key,
    visualBaselineKey: key,
  });
}

export function createTargetExecutionProfile(
  target: Readonly<E2ETarget>,
  options: TargetExecutionProfileOptions,
): ExecutionProfile {
  const visual = visualProfileFor(target);
  return createExecutionProfile({
    target,
    deviceName: options.deviceName,
    osVersion: options.osVersion,
    viewport: visual.viewport,
    devicePixelRatio: visual.devicePixelRatio,
    locale: visual.locale,
    theme: visual.theme,
    execution: options.execution,
  });
}

function enabled(value: string | undefined): boolean {
  if (value === undefined) return false;
  return !["", "0", "false", "no"].includes(value.trim().toLowerCase());
}

export function resolveRunId(
  environment: RunEnvironment = process.env,
  dependencies: RunIdDependencies = {},
): string {
  const explicit = environment.GLAZE_E2E_RUN_ID;
  if (explicit !== undefined) {
    if (!SAFE_RUN_ID.test(explicit)) {
      throw new Error(
        "GLAZE_E2E_RUN_ID must be filesystem-safe (1-128 alphanumeric/._- characters)",
      );
    }
    return explicit;
  }

  if (enabled(environment.CI) || enabled(environment.GLAZE_E2E_PARALLEL)) {
    throw new Error(
      "Automated or parallel E2E execution requires an explicit GLAZE_E2E_RUN_ID",
    );
  }

  const timestamp = (dependencies.now ?? (() => new Date()))()
    .toISOString()
    .toLowerCase()
    .replaceAll(/[-:.]/g, "");
  const entropy = (dependencies.randomId ?? randomUUID)();
  const generated = `local-${timestamp}-${entropy}`;
  if (!SAFE_RUN_ID.test(generated)) {
    throw new Error("Generated local E2E run id is not filesystem-safe");
  }
  return generated;
}

export function createExecutionContext(
  profile: ExecutionProfile,
  environment: RunEnvironment = process.env,
  dependencies: RunIdDependencies = {},
): ExecutionContext {
  return Object.freeze({
    profile,
    runId: resolveRunId(environment, dependencies),
  });
}

export function executionArtifactRoot(
  e2eRoot: string,
  execution: ExecutionContext,
): string {
  return resolve(e2eRoot, "artifacts", execution.profile.key, execution.runId);
}
