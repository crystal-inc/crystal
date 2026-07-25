import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import type { Options } from "@wdio/types";
import type { VisualServiceOptions } from "@wdio/visual-service";

import {
  executionArtifactRoot,
  type ExecutionContext,
} from "./executionProfile.ts";
import {
  visualAdapterKey,
  type VisualAdapterKey,
} from "../harness/core/runtime/adapters.ts";
import { createFailureArtifactHooks } from "../reporting/failureArtifacts/hooks.ts";
import { type E2ETarget } from "../harness/core/runtime/target.ts";
import type { AutomationProfile } from "../harness/core/runtime/automationProfile.ts";
import { supportsAutomationCapability } from "../harness/core/runtime/adapters.ts";
import {
  beginTestFile,
  endTestFile,
} from "../harness/core/runtime/testFile.ts";
import { isVisualBaselineUpdate } from "./visualBaseline.ts";
import { wdioSuitesForTarget } from "./suites.ts";

export const e2eRoot = fileURLToPath(new URL("..", import.meta.url));
export const repoRoot = resolve(e2eRoot, "..");

/**
 * Opt-in native screen recording for retried/failing native attempts. Selected
 * by a CLI flag (the `:video` script variant appends it), NOT an env var — same
 * argv-flag channel as `--update-visual-baseline`, so "which run records video"
 * stays a script/config choice.
 */
const NATIVE_VIDEO_FLAG = "--native-video";

function isNativeVideoCapture(): boolean {
  return process.argv.includes(NATIVE_VIDEO_FLAG);
}

export function artifactPath(
  execution: ExecutionContext,
  ...segments: string[]
): string {
  return resolve(executionArtifactRoot(e2eRoot, execution), ...segments);
}

export function createWdioConfig(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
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
  const targetSuites = wdioSuitesForTarget(target, automationProfile);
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
    screenshotPath: artifactPath(execution, "visual"),
    formatImageName: "{tag}",
    autoSaveBaseline: isVisualBaselineUpdate(),
  } satisfies VisualServiceOptions;
  const visualServices = {
    "web-wdio-visual": [["visual", visualServiceOptions]],
    "macos-png": [],
  } satisfies Record<
    VisualAdapterKey,
    NonNullable<Options.Testrunner["services"]>
  >;

  return {
    runner: "local",
    framework: "mocha",
    // TODO(e2e): Boot the app once per WDIO worker and replace per-test web
    // navigation/native relaunch with one shared, test-build-only in-memory
    // reset. It must clear the document, selection, undo/redo, viewport, active
    // tool, and any in-flight interaction while every `it(...)` remains isolated
    // and independently runnable.
    maxInstances: 1,
    // The default (no `--suite`) run stays the cheap editor gate. Every other
    // suite is reachable through `suites` below — WDIO's `--suite` REPLACES this
    // glob, so suites need not be listed here to be discoverable. See suites.ts.
    specs: targetSuites.editor ?? [],
    // The explicit suite taxonomy (smoke / app / editor / renderer / performance
    // / macos-shell / full / future / quarantine), capability-scoped to target.
    suites: targetSuites,
    waitforTimeout: 10_000,
    // Per-test timeout floor. WDIO's Mocha default is 10s — SHORTER than the
    // harness's own longest single waits (performance.ts `READINESS_TIMEOUT_MS`
    // = 30s cold-build readiness; `SCALE_MATERIALIZATION_BUDGET_MS["100k"]` =
    // 10s), so a legitimate wait would abort the test before its own timeout.
    // 60s sits above every harness wait. The native configs REPLACE this with
    // their own higher floor (macOS 60s, iOS/Android 120s for device latency).
    mochaOpts: { timeout: 60_000 },
    reporters: ["spec"],
    outputDir: executionArtifactRoot(e2eRoot, execution),
    services: supportsAutomationCapability(
      target,
      automationProfile,
      "visualComparison",
    )
      ? visualServices[visualAdapterKey(target, automationProfile)]
      : [],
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
