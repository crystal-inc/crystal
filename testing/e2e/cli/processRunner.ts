import { constants } from 'node:os';
import { spawn } from 'node:child_process';

import type { ChildCommand, E2EOrchestrationPlan } from './commands.ts';
import type { AutomationProfileId } from '../harness/core/runtime/automationProfile.ts';

export type ProcessResult =
  | Readonly<{ kind: 'exited'; exitCode: number }>
  | Readonly<{ kind: 'signaled'; signal: NodeJS.Signals }>;

export interface ProcessExecutor {
  run(command: ChildCommand): Promise<ProcessResult>;
  terminate(signal: NodeJS.Signals): void;
}

export type ProfileRunStatus =
  | 'passed'
  | 'failed'
  | 'skipped-empty'
  | 'not-started-build-failed'
  | 'interrupted';

export interface ProfileRunResult {
  readonly profileId: AutomationProfileId;
  readonly status: ProfileRunStatus;
  readonly process?: ProcessResult;
}

export interface E2EProcessRunResult {
  readonly build?: ProcessResult;
  readonly profiles: readonly ProfileRunResult[];
  readonly exitCode: number;
  readonly interruptedBy?: NodeJS.Signals;
}

export interface SignalSource {
  on(signal: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
  off(signal: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
}

export interface SpawnInvocationOptions {
  readonly cwd: string;
  readonly stdio: 'inherit';
  readonly shell: false;
  readonly env: NodeJS.ProcessEnv;
}

export interface SpawnChild {
  once(event: 'error', listener: (error: Error) => void): this;
  once(
    event: 'exit',
    listener: (exitCode: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface SpawnFunction {
  (
    executable: string,
    args: readonly string[],
    options: SpawnInvocationOptions,
  ): SpawnChild;
}

class SpawnProcessExecutor implements ProcessExecutor {
  private activeChild: SpawnChild | undefined;

  constructor(private readonly spawnChild: SpawnFunction) {}

  run(command: ChildCommand): Promise<ProcessResult> {
    if (this.activeChild !== undefined) {
      return Promise.reject(new Error('A child process is already active'));
    }

    const child = this.spawnChild(command.executable, command.args, {
      cwd: command.cwd,
      stdio: 'inherit',
      shell: false,
      env: { ...process.env, ...command.env },
    });
    this.activeChild = child;

    return new Promise((resolveResult, rejectResult) => {
      let settled = false;
      const settle = (callback: () => void): void => {
        if (settled) return;
        settled = true;
        this.activeChild = undefined;
        callback();
      };

      child.once('error', (error) => {
        settle(() => rejectResult(error));
      });
      child.once('exit', (exitCode, signal) => {
        settle(() => {
          if (signal !== null) {
            resolveResult({ kind: 'signaled', signal });
            return;
          }
          if (exitCode === null) {
            rejectResult(
              new Error(
                `Child process ${JSON.stringify(command.label)} exited without a code or signal`,
              ),
            );
            return;
          }
          resolveResult({ kind: 'exited', exitCode });
        });
      });
    });
  }

  terminate(signal: NodeJS.Signals): void {
    this.activeChild?.kill(signal);
  }
}

export function createProcessExecutor(
  spawnChild: SpawnFunction = spawn,
): ProcessExecutor {
  return new SpawnProcessExecutor(spawnChild);
}

function signalExitCode(signal: NodeJS.Signals): number {
  const signalNumber = constants.signals[signal];
  return signalNumber === undefined ? 1 : 128 + signalNumber;
}

function processFailed(result: ProcessResult): boolean {
  switch (result.kind) {
    case 'exited':
      return result.exitCode !== 0;
    case 'signaled':
      return true;
  }
}

function ordinaryFailureExitCode(result: ProcessResult): number {
  switch (result.kind) {
    case 'exited':
      return result.exitCode;
    case 'signaled':
      return signalExitCode(result.signal);
  }
}

export interface RunE2EProcessPlanOptions {
  readonly executor: ProcessExecutor;
  readonly signalSource?: SignalSource;
  readonly afterBuild?: () => void;
}

export async function runE2EProcessPlan(
  plan: Pick<E2EOrchestrationPlan, 'build' | 'prerequisiteBuilds' | 'profiles'>,
  {
    executor,
    signalSource = process,
    afterBuild = () => undefined,
  }: RunE2EProcessPlanOptions,
): Promise<E2EProcessRunResult> {
  let interruptedBy: NodeJS.Signals | undefined;
  const interrupt = (signal: 'SIGINT' | 'SIGTERM') => (): void => {
    interruptedBy ??= signal;
    executor.terminate(signal);
  };
  const onSigint = interrupt('SIGINT');
  const onSigterm = interrupt('SIGTERM');
  signalSource.on('SIGINT', onSigint);
  signalSource.on('SIGTERM', onSigterm);

  try {
    let build: ProcessResult | undefined;
    for (const buildCommand of [
      ...(plan.prerequisiteBuilds ?? []),
      ...(plan.build ? [plan.build] : []),
    ]) {
      build = await executor.run(buildCommand);
      if (interruptedBy !== undefined || build.kind === 'signaled') {
        const signal =
          interruptedBy ??
          (build.kind === 'signaled' ? build.signal : undefined);
        if (signal === undefined) {
          throw new Error('Interrupted build has no terminating signal');
        }
        return {
          build,
          profiles: plan.profiles.map(({ profileId }) => ({
            profileId,
            status: 'interrupted',
          })),
          exitCode: signalExitCode(signal),
          interruptedBy: signal,
        };
      }
      if (processFailed(build)) {
        return {
          build,
          profiles: plan.profiles.map(({ profileId }) => ({
            profileId,
            status: 'not-started-build-failed',
          })),
          exitCode: ordinaryFailureExitCode(build),
        };
      }
    }

    afterBuild();

    const profiles: ProfileRunResult[] = [];
    let anyRunnerFailed = false;
    for (const profile of plan.profiles) {
      if (interruptedBy !== undefined) {
        profiles.push({
          profileId: profile.profileId,
          status: 'interrupted',
        });
        continue;
      }
      if (profile.command === undefined) {
        profiles.push({
          profileId: profile.profileId,
          status: 'skipped-empty',
        });
        continue;
      }

      const result = await executor.run(profile.command);
      if (interruptedBy !== undefined || result.kind === 'signaled') {
        const signal =
          interruptedBy ??
          (result.kind === 'signaled' ? result.signal : undefined);
        if (signal === undefined) {
          throw new Error('Interrupted runner has no terminating signal');
        }
        interruptedBy = signal;
        profiles.push({
          profileId: profile.profileId,
          status: 'interrupted',
          process: result,
        });
        continue;
      }

      const failed = processFailed(result);
      anyRunnerFailed ||= failed;
      profiles.push({
        profileId: profile.profileId,
        status: failed ? 'failed' : 'passed',
        process: result,
      });
    }

    const processSignal = profiles.find(
      ({ process: result }) => result?.kind === 'signaled',
    )?.process;
    const finalSignal =
      interruptedBy ??
      (processSignal?.kind === 'signaled' ? processSignal.signal : undefined);
    return {
      ...(build === undefined ? {} : { build }),
      profiles,
      exitCode:
        finalSignal === undefined
          ? anyRunnerFailed
            ? 1
            : 0
          : signalExitCode(finalSignal),
      ...(finalSignal === undefined ? {} : { interruptedBy: finalSignal }),
    };
  } finally {
    signalSource.off('SIGINT', onSigint);
    signalSource.off('SIGTERM', onSigterm);
  }
}
