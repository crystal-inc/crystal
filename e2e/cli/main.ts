import { pathToFileURL } from "node:url";

import {
  compileE2EOrchestrationPlan,
  requireE2EArtifact,
  type E2EOrchestrationPlan,
} from "./commands.ts";
import { parseE2ECliOptions, type E2ECliOptions } from "./options.ts";
import {
  createProcessExecutor,
  runE2EProcessPlan,
  type ProcessExecutor,
  type SignalSource,
} from "./processRunner.ts";

interface TextWriter {
  write(text: string): unknown;
}

interface ProcessState {
  exitCode?: string | number | null;
}

export interface MainRuntime {
  readonly compilePlan?: (options: E2ECliOptions) => E2EOrchestrationPlan;
  readonly executor?: ProcessExecutor;
  readonly signalSource?: SignalSource;
  readonly requireArtifact?: typeof requireE2EArtifact;
  readonly stdout?: TextWriter;
  readonly stderr?: TextWriter;
  readonly processState?: ProcessState;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function printSummary(
  result: Awaited<ReturnType<typeof runE2EProcessPlan>>,
  stdout: TextWriter,
): void {
  stdout.write(
    [
      "E2E profile summary:",
      ...result.profiles.map(
        ({ profileId, status }) => `- ${profileId}: ${status}`,
      ),
      "",
    ].join("\n"),
  );
}

export async function runMain(
  target: E2ECliOptions["target"],
  argv: readonly string[],
  {
    compilePlan = compileE2EOrchestrationPlan,
    executor = createProcessExecutor(),
    signalSource = process,
    requireArtifact = requireE2EArtifact,
    stdout = process.stdout,
    stderr = process.stderr,
    processState = process,
  }: MainRuntime = {},
): Promise<number> {
  try {
    const options = parseE2ECliOptions(target, argv);
    const plan = compilePlan(options);
    const result = await runE2EProcessPlan(plan, {
      executor,
      signalSource,
      afterBuild: () => {
        requireArtifact(options.target);
      },
    });
    printSummary(result, stdout);
    processState.exitCode = result.exitCode;
    return result.exitCode;
  } catch (error) {
    stderr.write(`${errorMessage(error)}\n`);
    processState.exitCode = 1;
    return 1;
  }
}

function isExecutableEntrypoint(): boolean {
  const entrypoint = process.argv[1];
  return (
    entrypoint !== undefined &&
    import.meta.url === pathToFileURL(entrypoint).href
  );
}

if (isExecutableEntrypoint()) {
  const target = process.argv[2];
  if (target !== "web" && target !== "macos") {
    process.stderr.write(
      [
        `Unknown E2E target ${JSON.stringify(target)}`,
        "",
        "Usage: tsx cli/main.ts <web|macos> [options]",
        "",
      ].join("\n"),
    );
    process.exitCode = 1;
  } else {
    await runMain(target, process.argv.slice(3));
  }
}
