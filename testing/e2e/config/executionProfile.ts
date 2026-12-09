import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import type { E2ETarget } from '../harness/core/runtime/target.ts';
import {
  assertAutomationProfileTargets,
  type AutomationProfile,
  type AutomationProfileId,
} from '../harness/core/runtime/automationProfile.ts';
import {
  supportsAutomationCapability,
  visualAdapterKey,
} from '../harness/core/runtime/adapters.ts';

export interface ExecutionViewport {
  readonly width: number;
  readonly height: number;
}

export interface TargetExecutionDefaults {
  readonly viewport: ExecutionViewport;
  readonly devicePixelRatio: number;
  readonly locale: string;
  readonly theme: 'light' | 'dark';
}

/**
 * Platform/session defaults shared by every E2E domain. These describe the
 * target environment, not editor or canvas behavior; editor visual profiles
 * consume them rather than making general configuration depend on the editor.
 */
export const TARGET_EXECUTION_DEFAULTS = Object.freeze({
  'web-chromium-wasm': Object.freeze({
    viewport: Object.freeze({ width: 1200, height: 720 }),
    devicePixelRatio: 1,
    locale: 'en-US',
    theme: 'light',
  }),
  'macos-metal': Object.freeze({
    viewport: Object.freeze({ width: 1280, height: 832 }),
    devicePixelRatio: 2,
    locale: 'en-US',
    theme: 'light',
  }),
  'ios-simulator': Object.freeze({
    // Verified from iPad Pro 11-inch (M5): 1668x2420 physical at 2x.
    viewport: Object.freeze({ width: 834, height: 1210 }),
    devicePixelRatio: 2,
    locale: 'en-US',
    theme: 'light',
  }),
  'android-emulator': Object.freeze({
    // Placeholder until the Android product host and emulator are selected.
    viewport: Object.freeze({ width: 412, height: 915 }),
    devicePixelRatio: 2.625,
    locale: 'en-US',
    theme: 'light',
  }),
} satisfies Readonly<Record<E2ETarget['id'], TargetExecutionDefaults>>);

export function executionDefaultsFor(
  target: Readonly<E2ETarget>,
): TargetExecutionDefaults {
  return TARGET_EXECUTION_DEFAULTS[target.id];
}

export interface ExecutionProfileInput {
  readonly target: Readonly<E2ETarget>;
  readonly automationProfile: Readonly<AutomationProfile>;
  readonly deviceName: string;
  readonly osVersion: string;
  readonly viewport: ExecutionViewport;
  readonly devicePixelRatio: number;
  readonly locale: string;
  readonly theme: 'light' | 'dark';
  readonly execution: 'local' | 'remote';
}

export interface TargetExecutionProfileOptions {
  readonly deviceName: string;
  readonly osVersion: string;
  readonly execution: 'local' | 'remote';
}

export interface ExecutionProfile {
  readonly targetId: E2ETarget['id'];
  readonly automationProfileId: AutomationProfileId;
  readonly deviceName: string;
  readonly osVersion: string;
  readonly viewport: ExecutionViewport;
  readonly devicePixelRatio: number;
  readonly locale: string;
  readonly theme: 'light' | 'dark';
  readonly execution: 'local' | 'remote';
  /** Filesystem-safe identity of every deterministic execution invariant. */
  readonly key: string;
  /** Pixel-affecting identity, or null when this profile has no visual adapter. */
  readonly visualBaselineKey: string | null;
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
  assertAutomationProfileTargets(input.automationProfile, input.target);
  const deterministic = {
    targetId: input.target.id,
    automationProfileId: input.automationProfile.id,
    deviceName: nonEmpty(input.deviceName, 'deviceName'),
    osVersion: nonEmpty(input.osVersion, 'osVersion'),
    viewport: {
      width: positive(input.viewport.width, 'viewport.width'),
      height: positive(input.viewport.height, 'viewport.height'),
    },
    devicePixelRatio: positive(input.devicePixelRatio, 'devicePixelRatio'),
    locale: nonEmpty(input.locale, 'locale'),
    theme: input.theme,
    execution: input.execution,
  } as const;
  const digest = createHash('sha256')
    .update(JSON.stringify(deterministic))
    .digest('hex')
    .slice(0, 16);
  const key = `${input.target.id}-${input.automationProfile.id}-${digest}`;
  const visualAdapter = supportsAutomationCapability(
    input.target,
    input.automationProfile,
    'visualComparison',
  )
    ? visualAdapterKey(input.target, input.automationProfile)
    : null;
  const visualBaselineKey =
    visualAdapter === null
      ? null
      : `${input.target.id}-${visualAdapter}-${createHash('sha256')
          .update(
            JSON.stringify({
              targetId: deterministic.targetId,
              visualAdapter,
              deviceName: deterministic.deviceName,
              osVersion: deterministic.osVersion,
              viewport: deterministic.viewport,
              devicePixelRatio: deterministic.devicePixelRatio,
              locale: deterministic.locale,
              theme: deterministic.theme,
            }),
          )
          .digest('hex')
          .slice(0, 16)}`;

  return Object.freeze({
    ...deterministic,
    viewport: Object.freeze(deterministic.viewport),
    key,
    visualBaselineKey,
  });
}

export function createTargetExecutionProfile(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: TargetExecutionProfileOptions,
): ExecutionProfile {
  const defaults = executionDefaultsFor(target);
  return createExecutionProfile({
    target,
    automationProfile,
    deviceName: options.deviceName,
    osVersion: options.osVersion,
    viewport: defaults.viewport,
    devicePixelRatio: defaults.devicePixelRatio,
    locale: defaults.locale,
    theme: defaults.theme,
    execution: options.execution,
  });
}

function enabled(value: string | undefined): boolean {
  if (value === undefined) return false;
  return !['', '0', 'false', 'no'].includes(value.trim().toLowerCase());
}

export function resolveRunId(
  environment: RunEnvironment = process.env,
  dependencies: RunIdDependencies = {},
): string {
  const explicit = environment.CRYSTAL_E2E_RUN_ID;
  if (explicit !== undefined) {
    if (!SAFE_RUN_ID.test(explicit)) {
      throw new Error(
        'CRYSTAL_E2E_RUN_ID must be filesystem-safe (1-128 alphanumeric/._- characters)',
      );
    }
    return explicit;
  }

  if (enabled(environment.CI) || enabled(environment.CRYSTAL_E2E_PARALLEL)) {
    throw new Error(
      'Automated or parallel E2E execution requires an explicit CRYSTAL_E2E_RUN_ID',
    );
  }

  const timestamp = (dependencies.now ?? (() => new Date()))()
    .toISOString()
    .toLowerCase()
    .replaceAll(/[-:.]/g, '');
  const entropy = (dependencies.randomId ?? randomUUID)();
  const generated = `local-${timestamp}-${entropy}`;
  if (!SAFE_RUN_ID.test(generated)) {
    throw new Error('Generated local E2E run id is not filesystem-safe');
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
  return resolve(e2eRoot, 'artifacts', execution.profile.key, execution.runId);
}
