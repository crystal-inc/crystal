import { resolve } from 'node:path';

import {
  AUTOMATION_PROFILES,
  type AutomationProfileId,
} from '../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  requireWebAppArtifact,
  WEB_TARGET,
} from '../harness/core/runtime/target.ts';
import { e2eRoot, repoRoot } from '../config/createWdioConfig.ts';
import {
  assertPackagedNativeBundle,
  type NativeE2EArtifactValidationOptions,
} from '../config/nativeE2EArtifact.ts';
import { resolveRunId } from '../config/executionProfile.ts';
import { resolveWebE2EServer } from '../config/webServer.ts';
import { resolveE2EApiServer } from '../config/apiServer.ts';
import { createTargetExecutionPlan } from '../config/executionPlan.ts';
import {
  isSpecProfileEligible,
  resolveSpecSelection,
} from '../config/suites.ts';
import {
  serializeWdioSpecPlan,
  WDIO_SPEC_PLAN_ENV,
} from '../config/wdioSpecPlan.ts';
import type { E2ECliOptions } from './options.ts';

export interface ChildCommand {
  readonly label: string;
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface E2ECommandPlan {
  readonly prerequisiteBuilds?: readonly ChildCommand[];
  readonly build?: ChildCommand;
  readonly runners: readonly ChildCommand[];
}

export interface PlannedProfileCommand {
  readonly profileId: AutomationProfileId;
  readonly command?: ChildCommand;
}

/**
 * Serializable orchestration metadata derived from the same execution
 * partitions as `runners`. The Task 8 command-plan contract remains unchanged;
 * callers that need empty-partition reporting opt into this richer view.
 */
export interface E2EOrchestrationPlan extends E2ECommandPlan {
  readonly profiles: readonly PlannedProfileCommand[];
}

type CommandEnvironment = Readonly<Record<string, string | undefined>>;

export interface CommandPlanRuntime {
  readonly env?: CommandEnvironment;
  readonly execPath?: string;
}

export type E2EArtifactValidationOptions = NativeE2EArtifactValidationOptions;

const RUNNER_CONFIG = {
  'web-chromium': 'config/targets/web.ts',
  'macos-embedded': 'config/targets/macosEmbedded.ts',
  'macos-mac2': 'config/targets/macos.ts',
} as const satisfies Partial<Record<AutomationProfileId, string>>;

type RunnableAutomationProfileId = keyof typeof RUNNER_CONFIG;

function isRunnableAutomationProfileId(
  id: AutomationProfileId,
): id is RunnableAutomationProfileId {
  return id in RUNNER_CONFIG;
}

export function requireNpmExecPath(env: CommandEnvironment): string {
  const npmExecPath = env.npm_execpath;
  if (npmExecPath === undefined || npmExecPath.trim().length === 0) {
    throw new Error(
      'Cannot build the E2E artifact because npm_execpath is missing. Start this command through pnpm so its package-manager entry point is available.',
    );
  }
  return npmExecPath;
}

function packageManagerInvocation(
  script: string,
  env: CommandEnvironment,
  execPath: string,
): Pick<ChildCommand, 'executable' | 'args'> {
  const entryPoint = requireNpmExecPath(env);
  // pnpm may provide a Node script or its standalone native executable.
  return /\.[cm]?js$/i.test(entryPoint)
    ? { executable: execPath, args: [entryPoint, 'run', script] }
    : { executable: entryPoint, args: ['run', script] };
}

/**
 * Validate the reusable artifact selected by a public E2E command. This same
 * function is called whether the caller built first or requested --no-build.
 */
export function requireE2EArtifact(
  target: E2ECliOptions['target'],
  options: E2EArtifactValidationOptions = {},
): string {
  if (target === 'web') {
    return requireWebAppArtifact(options);
  }
  return assertPackagedNativeBundle(options);
}

function runnerForwardedArgs(options: E2ECliOptions): readonly string[] {
  return [
    ...(options.grep === undefined ? [] : ['--mochaOpts.grep', options.grep]),
    ...(options.updateVisualBaseline === true
      ? ['--update-visual-baseline']
      : []),
  ];
}

export function compileE2EOrchestrationPlan(
  options: E2ECliOptions,
  { env = process.env, execPath = process.execPath }: CommandPlanRuntime = {},
): E2EOrchestrationPlan {
  const target = options.target === 'web' ? WEB_TARGET : MACOS_TARGET;
  const concreteSpecs = resolveSpecSelection(options.selection, target);
  const forcedProfile =
    options.profile.mode === 'forced'
      ? AUTOMATION_PROFILES[options.profile.id]
      : undefined;
  const plannedSpecs =
    forcedProfile !== undefined && options.selection.kind === 'suites'
      ? concreteSpecs.filter((spec) =>
          isSpecProfileEligible(target, forcedProfile, spec),
        )
      : concreteSpecs;
  const executionPlan = createTargetExecutionPlan({
    target,
    concreteSpecs: plannedSpecs,
    profileSelection:
      options.profile.mode === 'auto'
        ? options.profile
        : {
            mode: 'forced',
            profile: AUTOMATION_PROFILES[options.profile.id],
          },
  });
  // Resolve once before process fan-out so launchers and workers share log paths.
  const runId = resolveRunId(env);
  const runnerArgs = runnerForwardedArgs(options);
  const scope = options.profile.mode === 'auto' ? 'owned' : 'eligible';
  const wdioCli = resolve(e2eRoot, 'node_modules/@wdio/cli/bin/wdio.js');

  const profiles = executionPlan.partitions.map(
    ({
      profile,
      concreteSpecs: partitionSpecs,
      specs,
    }): PlannedProfileCommand => {
      if (partitionSpecs.length === 0) {
        return { profileId: profile.id };
      }
      if (!isRunnableAutomationProfileId(profile.id)) {
        throw new Error(
          `No E2E runner configuration is registered for automation profile ${JSON.stringify(profile.id)}`,
        );
      }
      return {
        profileId: profile.id,
        command: {
          label: `Run ${profile.id}`,
          executable: execPath,
          args: [
            wdioCli,
            'run',
            RUNNER_CONFIG[profile.id],
            ...runnerArgs,
            '--crystal-profile-scope',
            scope,
          ],
          cwd: e2eRoot,
          env: {
            WDIO_USE_NATIVE_FETCH: '1',
            CRYSTAL_E2E_RUN_ID: runId,
            ...(options.target === 'macos' &&
            plannedSpecs.some((spec) => spec.startsWith('specs/teams/'))
              ? { CRYSTAL_E2E_TEAMS_BROWSER: 'true' }
              : {}),
            [WDIO_SPEC_PLAN_ENV]: serializeWdioSpecPlan({
              target,
              automationProfile: profile,
              specs,
            }),
          },
        },
      };
    },
  );
  const runners = profiles.flatMap(({ command }) =>
    command === undefined ? [] : [command],
  );

  const build = options.build
    ? {
        label: `Build ${options.target} E2E artifact`,
        ...packageManagerInvocation(
          options.target === 'web' ? 'e2e:build:web' : 'e2e:build:macos',
          env,
          execPath,
        ),
        cwd: repoRoot,
        // Vite bakes VITE_API_URL into the bundle, so each artifact must know the E2E API
        // origin at build time. The web page signs in against that server from its own origin;
        // the packaged macOS app has no dev-server proxy, so its tauri://localhost webview calls
        // the same server directly and carries the session as a bearer token.
        env: {
          VITE_API_URL: resolveE2EApiServer(env).origin,
          ...(plannedSpecs.some((spec) => spec.startsWith('specs/teams/'))
            ? {
                VITE_HOSTED_WORKSPACE_CATALOG: 'true',
                VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
                ...(options.target === 'macos'
                  ? { VITE_PUBLIC_APP_URL: resolveWebE2EServer(env).baseUrl }
                  : {}),
              }
            : {}),
          ...(options.target === 'web' &&
          plannedSpecs.includes('specs/editor/agent/agent-turn.e2e.ts')
            ? { VITE_LOCAL_DOCUMENT_CONNECTION: 'true' }
            : {}),
        },
      }
    : undefined;

  return {
    ...(build === undefined ? {} : { build }),
    ...(options.build &&
    options.target === 'macos' &&
    plannedSpecs.some((spec) => spec.startsWith('specs/teams/'))
      ? {
          prerequisiteBuilds: [
            {
              label: 'Build paired Teams browser artifact',
              ...packageManagerInvocation('e2e:build:web', env, execPath),
              cwd: repoRoot,
              env: {
                VITE_API_URL: resolveE2EApiServer(env).origin,
                VITE_HOSTED_WORKSPACE_CATALOG: 'true',
                VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
              },
            },
          ],
        }
      : {}),
    runners,
    profiles,
  };
}

export function compileE2ECommandPlan(
  options: E2ECliOptions,
  runtime: CommandPlanRuntime = {},
): E2ECommandPlan {
  const { build, runners, prerequisiteBuilds } = compileE2EOrchestrationPlan(
    options,
    runtime,
  );
  return {
    ...(build === undefined ? {} : { build }),
    ...(prerequisiteBuilds ? { prerequisiteBuilds } : {}),
    runners,
  };
}
