import { resolve } from "node:path";

import {
  AUTOMATION_PROFILES,
  type AutomationProfileId,
} from "../harness/core/runtime/automationProfile.ts";
import {
  type ArtifactValidationOptions,
  MACOS_TARGET,
  requirePackagedApp,
  requireWebAppArtifact,
  WEB_TARGET,
} from "../harness/core/runtime/target.ts";
import { e2eRoot, repoRoot } from "../config/createWdioConfig.ts";
import { createTargetExecutionPlan } from "../config/executionPlan.ts";
import { resolveSpecSelection } from "../config/suites.ts";
import type { E2ECliOptions } from "./options.ts";

export interface ChildCommand {
  readonly label: string;
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

export interface E2ECommandPlan {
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

export type E2EArtifactValidationOptions = ArtifactValidationOptions;

const RUNNER_CONFIG = {
  "web-chromium": "config/targets/web.ts",
  "macos-embedded": "config/targets/macosEmbedded.ts",
  "macos-mac2": "config/targets/macos.ts",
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
      "Cannot build the E2E artifact because npm_execpath is missing. Start this command through pnpm so its pnpm.cjs entry point can be invoked through Node.",
    );
  }
  return npmExecPath;
}

/**
 * Validate the reusable artifact selected by a public E2E command. This same
 * function is called whether the caller built first or requested --no-build.
 */
export function requireE2EArtifact(
  target: E2ECliOptions["target"],
  options: E2EArtifactValidationOptions = {},
): string {
  if (target === "web") {
    return requireWebAppArtifact(options);
  }
  return requirePackagedApp(MACOS_TARGET, {
    mode: "debug",
    ...options,
  });
}

function selectionArgs(
  options: E2ECliOptions,
  concreteSpecs: readonly string[],
): readonly string[] {
  let selection: readonly string[];
  if (options.selection.kind === "suite") {
    selection = ["--suite", options.selection.name];
  } else {
    const selectedSpec = concreteSpecs[0];
    if (selectedSpec === undefined) {
      throw new Error(
        `Explicit E2E spec ${JSON.stringify(options.selection.path)} resolved to no concrete spec`,
      );
    }
    selection = ["--spec", selectedSpec];
  }
  return options.grep === undefined
    ? selection
    : [...selection, "--mochaOpts.grep", options.grep];
}

export function compileE2EOrchestrationPlan(
  options: E2ECliOptions,
  { env = process.env, execPath = process.execPath }: CommandPlanRuntime = {},
): E2EOrchestrationPlan {
  const target = options.target === "web" ? WEB_TARGET : MACOS_TARGET;
  const concreteSpecs = resolveSpecSelection(options.selection, target);
  const executionPlan = createTargetExecutionPlan({
    target,
    concreteSpecs,
    profileSelection:
      options.profile.mode === "auto"
        ? options.profile
        : {
            mode: "forced",
            profile: AUTOMATION_PROFILES[options.profile.id],
          },
  });
  const selectedArgs = selectionArgs(options, concreteSpecs);
  const scope = options.profile.mode === "auto" ? "owned" : "eligible";
  const wdioCli = resolve(e2eRoot, "node_modules/@wdio/cli/bin/wdio.js");

  const profiles = executionPlan.partitions.map(
    ({ profile, concreteSpecs: partitionSpecs }): PlannedProfileCommand => {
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
            "run",
            RUNNER_CONFIG[profile.id],
            ...selectedArgs,
            "--glaze-profile-scope",
            scope,
          ],
          cwd: e2eRoot,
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
        executable: execPath,
        args: [
          requireNpmExecPath(env),
          "run",
          options.target === "web" ? "e2e:build:web" : "e2e:build:macos",
        ],
        cwd: repoRoot,
      }
    : undefined;

  return {
    ...(build === undefined ? {} : { build }),
    runners,
    profiles,
  };
}

export function compileE2ECommandPlan(
  options: E2ECliOptions,
  runtime: CommandPlanRuntime = {},
): E2ECommandPlan {
  const { build, runners } = compileE2EOrchestrationPlan(options, runtime);
  return {
    ...(build === undefined ? {} : { build }),
    runners,
  };
}
