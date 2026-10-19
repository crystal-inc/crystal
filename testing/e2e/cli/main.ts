import { pathToFileURL } from 'node:url';

import {
  compileE2EOrchestrationPlan,
  requireE2EArtifact,
  type E2EOrchestrationPlan,
} from './commands.ts';
import { renderE2EHelp } from './definition.ts';
import {
  parseE2ECliOptions,
  type E2ECliOptions,
  type SuiteSelector,
} from './options.ts';
import {
  selectSuitesInteractively,
  SuitePromptCancelledError,
} from './suitePrompt.ts';
import {
  createProcessExecutor,
  runE2EProcessPlan,
  type ProcessExecutor,
  type SignalSource,
} from './processRunner.ts';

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
  readonly requirePairedArtifact?: () => string;
  readonly stdout?: TextWriter;
  readonly stderr?: TextWriter;
  readonly processState?: ProcessState;
  readonly selectSuites?: SuiteSelector;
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
      'E2E profile summary:',
      ...result.profiles.map(
        ({ profileId, status }) => `- ${profileId}: ${status}`,
      ),
      '',
    ].join('\n'),
  );
}

export async function runMain(
  target: E2ECliOptions['target'],
  argv: readonly string[],
  {
    compilePlan = compileE2EOrchestrationPlan,
    executor = createProcessExecutor(),
    signalSource = process,
    requireArtifact = requireE2EArtifact,
    requirePairedArtifact = () => requireE2EArtifact('web'),
    stdout = process.stdout,
    stderr = process.stderr,
    processState = process,
    selectSuites = selectSuitesInteractively,
  }: MainRuntime = {},
): Promise<number> {
  try {
    if (argv.includes('--help') || argv.includes('-h')) {
      stdout.write(renderE2EHelp(target));
      processState.exitCode = 0;
      return 0;
    }
    const options = await parseE2ECliOptions(target, argv, {
      ...(selectSuites === undefined ? {} : { selectSuites }),
    });
    const plan = compilePlan(options);
    const result = await runE2EProcessPlan(plan, {
      executor,
      signalSource,
      afterBuild: () => {
        requireArtifact(options.target);
        if (
          options.target === 'macos' &&
          plan.runners.some(
            (runner) => runner.env?.CRYSTAL_E2E_TEAMS_BROWSER === 'true',
          )
        )
          requirePairedArtifact();
      },
    });
    printSummary(result, stdout);
    processState.exitCode = result.exitCode;
    return result.exitCode;
  } catch (error) {
    stderr.write(`${errorMessage(error)}\n`);
    const exitCode = error instanceof SuitePromptCancelledError ? 130 : 1;
    processState.exitCode = exitCode;
    return exitCode;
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
  if (target !== 'web' && target !== 'macos') {
    process.stderr.write(
      [
        `Unknown E2E target ${JSON.stringify(target)}`,
        '',
        'Usage: tsx cli/main.ts <web|macos> [options]',
        '',
      ].join('\n'),
    );
    process.exitCode = 1;
  } else {
    await runMain(target, process.argv.slice(3));
  }
}
