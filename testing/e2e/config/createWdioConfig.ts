import type { Options } from '@wdio/types';
import type { VisualServiceOptions } from '@wdio/visual-service';

import {
  executionArtifactRoot,
  type ExecutionContext,
} from './executionProfile.ts';
import { artifactPath, e2eRoot, repoRoot } from './paths.ts';
import {
  visualAdapterKey,
  type VisualAdapterKey,
} from '../harness/core/runtime/adapters.ts';
import { createFailureArtifactHooks } from '../reporting/failureArtifacts/hooks.ts';
import { type E2ETarget } from '../harness/core/runtime/target.ts';
import type { AutomationProfile } from '../harness/core/runtime/automationProfile.ts';
import { supportsAutomationCapability } from '../harness/core/runtime/adapters.ts';
import {
  beginTestFile,
  endTestFile,
} from '../harness/core/runtime/testFile.ts';
import { createTargetExecutionPlan } from './executionPlan.ts';
import type { ProfileScope } from './profileScope.ts';
import { isVisualBaselineUpdate } from './visualBaseline.ts';
import {
  QUARANTINE,
  SUITE_NAMES,
  UnavailableSuiteError,
  isSpecProfileEligible,
  resolveSpecSelection,
  type SuiteName,
  type WdioSuiteSpecs,
} from './suites.ts';
import {
  filterWdioSuiteSelection,
  parseExplicitWdioSpecSelection,
} from './wdioSelection.ts';
import { parseWdioSpecPlan, WDIO_SPEC_PLAN_ENV } from './wdioSpecPlan.ts';
import { initializeApplicationViewport } from '../harness/core/viewport.ts';
import { FontFixtureService } from '../services/fontFixture/FontFixtureServer.ts';

export { artifactPath, e2eRoot, repoRoot } from './paths.ts';

/**
 * Opt-in native screen recording for retried/failing native attempts. Selected
 * by a CLI flag (the `:video` script variant appends it), NOT an env var — same
 * argv-flag channel as `--update-visual-baseline`, so "which run records video"
 * stays a script/config choice.
 */
const NATIVE_VIDEO_FLAG = '--native-video';

function isNativeVideoCapture(): boolean {
  return process.argv.includes(NATIVE_VIDEO_FLAG);
}

function concreteSpecsForSuite(
  name: SuiteName,
  target: Readonly<E2ETarget>,
): readonly string[] {
  try {
    return filterWdioSuiteSelection(
      name,
      resolveSpecSelection({ kind: 'suites', names: [name] }, target),
      QUARANTINE,
    );
  } catch (error) {
    if (error instanceof UnavailableSuiteError) return [];
    throw error;
  }
}

function planSpecsForProfile(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  concreteSpecs: readonly string[],
  profileScope: ProfileScope,
  explicitSelection: boolean = false,
): WdioSuiteSpecs {
  const eligibleSpecs =
    profileScope === 'eligible' && !explicitSelection
      ? concreteSpecs.filter((spec) =>
          isSpecProfileEligible(target, automationProfile, spec),
        )
      : concreteSpecs;
  const plan = createTargetExecutionPlan({
    target,
    concreteSpecs: eligibleSpecs,
    profileSelection:
      profileScope === 'owned'
        ? { mode: 'auto' }
        : { mode: 'forced', profile: automationProfile },
  });
  const partition = plan.partitions.find(
    (candidate) => candidate.profile.id === automationProfile.id,
  );
  if (partition === undefined) {
    throw new Error(
      `Execution plan for target ${JSON.stringify(target.id)} has no partition for automation profile ${JSON.stringify(automationProfile.id)}`,
    );
  }
  if (
    explicitSelection &&
    partition.concreteSpecs.length !== concreteSpecs.length
  ) {
    const unownedSpec = concreteSpecs.find(
      (spec) => !partition.concreteSpecs.includes(spec),
    );
    throw new Error(
      `Explicit WDIO spec ${JSON.stringify(unownedSpec)} is not owned by automation profile ${JSON.stringify(automationProfile.id)} for target ${JSON.stringify(target.id)}`,
    );
  }
  return partition.specs;
}

function planSuitesForProfile(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  profileScope: ProfileScope,
): Record<SuiteName, WdioSuiteSpecs> {
  return Object.fromEntries(
    SUITE_NAMES.map((name) => [
      name,
      planSpecsForProfile(
        target,
        automationProfile,
        concreteSpecsForSuite(name, target),
        profileScope,
      ),
    ]),
  ) as Record<SuiteName, WdioSuiteSpecs>;
}

/**
 * The per-test ceiling, shared by every target.
 *
 * This is a HANG budget, not a performance target: a test that needs longer
 * than this is assumed stuck, and raising it can never turn a passing test into
 * a failing one. It lives here as one constant because the alternative — a
 * per-spec `this.timeout(...)` wherever a scenario outgrew the ceiling — spread
 * the same decision across five places and silently disagreed with itself.
 *
 * Sized from measurement, not taste. The slowest maintained scenario runs ~84s
 * on Chromium and ~122s on Mac2, where every accessibility round-trip costs
 * ~170ms; 240s leaves roughly 2x headroom over the slower of the two. WDIO's
 * own Mocha default (10s) is below the harness's longest single waits
 * (`READINESS_TIMEOUT_MS` = 30s cold-build readiness), so it can never be used.
 *
 * Individual harness waits keep their own much shorter `waitforTimeout`, so a
 * genuinely stuck wait still reports in seconds with a specific message — this
 * ceiling is only the backstop behind them.
 */
export const E2E_TEST_TIMEOUT_MS = 240_000;

/** Mocha options every target runs with. */
export const E2E_MOCHA_OPTS = {
  timeout: E2E_TEST_TIMEOUT_MS,
  // Report tests a failing `before`/`beforeEach` hook skipped as skipped, as
  // before WebdriverIO 10; the hook failure itself still fails the run.
  failHookAffectedTests: false,
} as const;

export function createWdioConfig(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  profileScope: ProfileScope = 'eligible',
  argv: readonly string[] = process.argv,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Options.Testrunner {
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      `Execution profile ${JSON.stringify(execution.profile.key)} does not belong to target ${JSON.stringify(target.id)}`,
    );
  }
  if (execution.profile.automationProfileId !== automationProfile.id) {
    throw new Error(
      `Execution profile ${JSON.stringify(execution.profile.key)} does not belong to automation profile ${JSON.stringify(automationProfile.id)}`,
    );
  }
  const serializedSpecPlan = environment[WDIO_SPEC_PLAN_ENV];
  const publicSelectionArgument = argv.find(
    (argument) =>
      argument === '--suite' ||
      argument.startsWith('--suite=') ||
      argument === '--spec' ||
      argument.startsWith('--spec='),
  );
  if (
    serializedSpecPlan !== undefined &&
    publicSelectionArgument !== undefined
  ) {
    throw new Error(
      `The internal WDIO spec plan cannot be combined with public ${JSON.stringify(publicSelectionArgument)} selection`,
    );
  }
  const internalSpecs =
    serializedSpecPlan === undefined
      ? undefined
      : parseWdioSpecPlan(serializedSpecPlan, {
          target,
          automationProfile,
        });
  const explicitSpecPath =
    internalSpecs === undefined
      ? parseExplicitWdioSpecSelection(argv)
      : undefined;
  const explicitConcreteSpecs =
    explicitSpecPath === undefined
      ? undefined
      : resolveSpecSelection({ kind: 'spec', path: explicitSpecPath }, target);
  const targetSuites = planSuitesForProfile(
    target,
    automationProfile,
    profileScope,
  );
  const artifactHooks = createFailureArtifactHooks(
    target,
    automationProfile,
    execution,
    {
      webdriverLogPath: process.env.WDIO_LOG_PATH,
      // Opt-in native screen recording for retried/failing macOS attempts; the
      // per-attempt manifest is written unconditionally by the collector.
      captureNativeVideo: isNativeVideoCapture(),
    },
  );
  const visualServiceOptions = {
    screenshotPath: artifactPath(execution, 'visual'),
    formatImageName: '{tag}',
    autoSaveBaseline: isVisualBaselineUpdate(),
  } satisfies VisualServiceOptions;
  const visualServices = {
    'web-wdio-visual': [['visual', visualServiceOptions]],
    'macos-png': [],
  } satisfies Record<
    VisualAdapterKey,
    NonNullable<Options.Testrunner['services']>
  >;

  return {
    runner: 'local',
    // Undici calculates the byte length of WebDriver JSON bodies itself. Keeping
    // WebdriverIO's eager header breaks requests when another package installed
    // a newer Undici global dispatcher (the local ChromeDriver session fails
    // with UND_ERR_INVALID_ARG before any spec starts).
    transformRequest: (requestOptions) => {
      if (requestOptions.headers instanceof Headers)
        requestOptions.headers.delete('Content-Length');
      return requestOptions;
    },
    framework: 'mocha',
    // Resettable specs share one app boot in this worker and use the visible
    // test-build reset between independently reported `it(...)` cases.
    maxInstances: 1,
    // The default (no `--suite`) run stays the editor gate. Every other suite is
    // reachable through `suites` below — WDIO's `--suite` REPLACES `specs`.
    specs:
      internalSpecs ??
      (explicitConcreteSpecs === undefined
        ? targetSuites.editor
        : planSpecsForProfile(
            target,
            automationProfile,
            explicitConcreteSpecs,
            profileScope,
            true,
          )),
    // Concrete resettable/isolated entries for this profile's execution-plan
    // partition. Empty owned partitions stay empty so orchestration can skip
    // launching a profile instead of widening the run back to a broad glob.
    suites: targetSuites,
    waitforTimeout: 10_000,
    // WebdriverIO 10 throws when `$` matches more than one element; the harness
    // keeps the first-match lookup it was written against.
    strictSelectors: false,
    mochaOpts: E2E_MOCHA_OPTS,
    reporters: [['spec', { realtimeReporting: true }]],
    outputDir: executionArtifactRoot(e2eRoot, execution),
    services: [
      [FontFixtureService, {}],
      ...(supportsAutomationCapability(
        target,
        automationProfile,
        'visualComparison',
      )
        ? visualServices[visualAdapterKey(target, automationProfile)]
        : []),
    ],
    async before(): Promise<void> {
      await initializeApplicationViewport(target);
    },
    beforeTest(test, context): void {
      beginTestFile(test);
      artifactHooks.beforeTest(test, context);
    },
    async afterTest(test, context, result): Promise<void> {
      try {
        await artifactHooks.afterTest(test, context, result);
      } finally {
        endTestFile();
      }
    },
  };
}
