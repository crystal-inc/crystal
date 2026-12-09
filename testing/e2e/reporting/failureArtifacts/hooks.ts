import type { Frameworks } from '@wdio/types';

import type { ExecutionContext } from '../../config/executionProfile.ts';
import { clearActionTrace } from '../../harness/core/input/actionTrace.ts';
import type { E2ETarget } from '../../harness/core/runtime/target.ts';
import type { AutomationProfile } from '../../harness/core/runtime/automationProfile.ts';
import {
  capturesFailureVideo,
  collectFailureArtifacts,
  globalArtifactDriver,
  recordUnexpectedCollectionError,
  type FailureArtifactOptions,
} from './collector.ts';
import {
  artifactIdentity,
  type ArtifactTest,
  type FailureArtifactIdentity,
} from './identity.ts';
import { clearArtifactErrors, clearLifecycleReport } from './state.ts';

interface FailureArtifactHooks {
  beforeTest(test: unknown, context: unknown): void;
  afterTest(
    test: unknown,
    context: { readonly test: ArtifactTest },
    result: Frameworks.TestResult,
  ): Promise<void>;
}

export function createFailureArtifactHooks(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  execution: ExecutionContext,
  options: FailureArtifactOptions = {},
): FailureArtifactHooks {
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      `Execution profile ${JSON.stringify(execution.profile.key)} belongs to ${JSON.stringify(execution.profile.targetId)}, not ${JSON.stringify(target.id)}`,
    );
  }
  const wantsNativeVideo =
    options.captureNativeVideo === true &&
    capturesFailureVideo(target, automationProfile);
  return {
    beforeTest(): void {
      clearActionTrace();
      clearArtifactErrors();
      clearLifecycleReport();
      // Arm recording at the start of the attempt. A start failure must never
      // replace the product test result, so this remains best-effort.
      if (wantsNativeVideo) {
        const driver =
          options.driver ?? globalArtifactDriver(target, automationProfile);
        void driver.beginScreenRecording?.().catch(() => undefined);
      }
    },
    async afterTest(_test, context, result): Promise<void> {
      if (result.passed) return;
      const attempt = result.retries.attempts + 1;
      const durationMs = Number.isFinite(result.duration) ? result.duration : 0;
      let identity: FailureArtifactIdentity;
      try {
        identity = artifactIdentity(context);
      } catch {
        return;
      }
      try {
        await collectFailureArtifacts(
          target,
          automationProfile,
          execution,
          identity,
          attempt,
          durationMs,
          options,
        );
      } catch (error: unknown) {
        await recordUnexpectedCollectionError(
          execution,
          identity,
          attempt,
          options,
          error,
        );
      }
    },
  };
}
