import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import type { ChildCommand } from '../../cli/commands.ts';
import {
  createProcessExecutor,
  runE2EProcessPlan,
  type ProcessExecutor,
  type ProcessResult,
  type SignalSource,
  type SpawnChild,
  type SpawnFunction,
  type SpawnInvocationOptions,
} from '../../cli/processRunner.ts';

const fixturesRoot = fileURLToPath(
  new URL('../fixtures/process', import.meta.url),
);
const exitFixture = resolve(fixturesRoot, 'exit.js');
const signalFixture = resolve(fixturesRoot, 'waitForSignal.js');

function command(label: string, ...args: readonly string[]): ChildCommand {
  return {
    label,
    executable: process.execPath,
    args,
    cwd: fixturesRoot,
  };
}

class TestSignalSource extends EventEmitter implements SignalSource {
  emitSignal(signal: 'SIGINT' | 'SIGTERM'): void {
    this.emit(signal);
  }
}

class ControlledExecutor implements ProcessExecutor {
  readonly launched: string[] = [];
  readonly terminations: NodeJS.Signals[] = [];
  private active:
    | Readonly<{
        resolve: (result: ProcessResult) => void;
      }>
    | undefined;

  constructor(
    private readonly results: Readonly<Record<string, ProcessResult | 'wait'>>,
  ) {}

  run(childCommand: ChildCommand): Promise<ProcessResult> {
    this.launched.push(childCommand.label);
    const result = this.results[childCommand.label];
    if (result === undefined) {
      throw new Error(`No controlled result for ${childCommand.label}`);
    }
    if (result !== 'wait') return Promise.resolve(result);
    return new Promise((resolveResult) => {
      this.active = { resolve: resolveResult };
    });
  }

  terminate(signal: NodeJS.Signals): void {
    this.terminations.push(signal);
    this.active?.resolve({ kind: 'signaled', signal });
    this.active = undefined;
  }
}

const exited = (exitCode: number): ProcessResult => ({
  kind: 'exited',
  exitCode,
});

async function waitForFile(path: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (existsSync(path)) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 10));
  }
  throw new Error(`Timed out waiting for ${path}`);
}

test('real child commands execute sequentially after an ordinary failure', async () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'crystal-e2e-runner-'));
  const ledger = resolve(directory, 'run');

  try {
    const plan = {
      profiles: [
        {
          profileId: 'macos-embedded' as const,
          command: command(
            'embedded',
            exitFixture,
            ledger,
            'embedded',
            '7',
            '30',
          ),
        },
        {
          profileId: 'macos-mac2' as const,
          command: command('mac2', exitFixture, ledger, 'mac2', '0'),
        },
      ],
    };

    const result = await runE2EProcessPlan(plan, {
      executor: createProcessExecutor(),
      signalSource: new TestSignalSource(),
    });

    assert.deepEqual(
      result.profiles.map(({ status }) => status),
      ['failed', 'passed'],
    );
    assert.equal(result.exitCode, 1);
    assert.equal(
      readFileSync(ledger, 'utf8'),
      'embedded:started\nembedded:finished\nmac2:started\nmac2:finished\n',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('empty partitions are reported and never launched', async () => {
  const executor = new ControlledExecutor({ mac2: exited(0) });
  const result = await runE2EProcessPlan(
    {
      profiles: [
        { profileId: 'macos-embedded' },
        {
          profileId: 'macos-mac2',
          command: command('mac2'),
        },
      ],
    },
    { executor, signalSource: new TestSignalSource() },
  );

  assert.deepEqual(executor.launched, ['mac2']);
  assert.deepEqual(result.profiles, [
    { profileId: 'macos-embedded', status: 'skipped-empty' },
    {
      profileId: 'macos-mac2',
      status: 'passed',
      process: exited(0),
    },
  ]);
});

test('build failure launches no profiles and preserves explicit build-failure statuses', async () => {
  const executor = new ControlledExecutor({ build: exited(9) });
  const result = await runE2EProcessPlan(
    {
      build: command('build'),
      profiles: [
        {
          profileId: 'macos-embedded',
          command: command('embedded'),
        },
        { profileId: 'macos-mac2' },
      ],
    },
    { executor, signalSource: new TestSignalSource() },
  );

  assert.deepEqual(executor.launched, ['build']);
  assert.equal(result.exitCode, 9);
  assert.deepEqual(result.profiles, [
    {
      profileId: 'macos-embedded',
      status: 'not-started-build-failed',
    },
    {
      profileId: 'macos-mac2',
      status: 'not-started-build-failed',
    },
  ]);
});

test('artifact validation errors remove both signal listeners before propagating', async () => {
  const signals = new TestSignalSource();

  await assert.rejects(
    runE2EProcessPlan(
      {
        profiles: [{ profileId: 'web-chromium' }],
      },
      {
        executor: new ControlledExecutor({}),
        signalSource: signals,
        afterBuild: () => {
          throw new Error('artifact unavailable');
        },
      },
    ),
    /artifact unavailable/,
  );
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});

for (const [signal, exitCode] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  test(`${signal} terminates the active child, stops later profiles, and removes listeners`, async () => {
    const executor = new ControlledExecutor({ embedded: 'wait' });
    const signals = new TestSignalSource();
    const pending = runE2EProcessPlan(
      {
        profiles: [
          {
            profileId: 'macos-embedded',
            command: command('embedded'),
          },
          {
            profileId: 'macos-mac2',
            command: command('mac2'),
          },
        ],
      },
      { executor, signalSource: signals },
    );

    signals.emitSignal(signal);
    const result = await pending;

    assert.deepEqual(executor.terminations, [signal]);
    assert.deepEqual(executor.launched, ['embedded']);
    assert.equal(result.exitCode, exitCode);
    assert.equal(result.interruptedBy, signal);
    assert.deepEqual(result.profiles, [
      {
        profileId: 'macos-embedded',
        status: 'interrupted',
        process: { kind: 'signaled', signal },
      },
      {
        profileId: 'macos-mac2',
        status: 'interrupted',
      },
    ]);
    assert.equal(signals.listenerCount('SIGINT'), 0);
    assert.equal(signals.listenerCount('SIGTERM'), 0);
  });
}

test('repeated signals are all forwarded while exit semantics retain the first signal', async () => {
  const launched: string[] = [];
  const terminations: NodeJS.Signals[] = [];
  let resolveActive: ((result: ProcessResult) => void) | undefined;
  let fallback: NodeJS.Timeout | undefined;
  const executor: ProcessExecutor = {
    run(childCommand) {
      launched.push(childCommand.label);
      return new Promise((resolveResult) => {
        resolveActive = resolveResult;
        fallback = setTimeout(() => {
          resolveActive = undefined;
          resolveResult(exited(0));
        }, 25);
      });
    },
    terminate(signal) {
      terminations.push(signal);
      if (signal !== 'SIGTERM' || resolveActive === undefined) return;
      if (fallback !== undefined) clearTimeout(fallback);
      const resolveResult = resolveActive;
      resolveActive = undefined;
      resolveResult({ kind: 'signaled', signal });
    },
  };
  const signals = new TestSignalSource();
  const pending = runE2EProcessPlan(
    {
      profiles: [
        {
          profileId: 'macos-embedded',
          command: command('embedded'),
        },
        {
          profileId: 'macos-mac2',
          command: command('mac2'),
        },
      ],
    },
    { executor, signalSource: signals },
  );

  signals.emitSignal('SIGINT');
  signals.emitSignal('SIGINT');
  signals.emitSignal('SIGTERM');
  const result = await pending;

  assert.deepEqual(terminations, ['SIGINT', 'SIGINT', 'SIGTERM']);
  assert.deepEqual(launched, ['embedded']);
  assert.equal(result.interruptedBy, 'SIGINT');
  assert.equal(result.exitCode, 130);
  assert.deepEqual(result.profiles, [
    {
      profileId: 'macos-embedded',
      status: 'interrupted',
      process: { kind: 'signaled', signal: 'SIGTERM' },
    },
    {
      profileId: 'macos-mac2',
      status: 'interrupted',
    },
  ]);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
});

test('production spawning uses argv, inherited streams, and an explicitly disabled shell', async () => {
  const invocations: {
    executable?: string;
    args?: readonly string[];
    options?: SpawnInvocationOptions;
  }[] = [];

  class ImmediateChild extends EventEmitter implements SpawnChild {
    kill(): boolean {
      return true;
    }
  }

  const spawn: SpawnFunction = (executable, args, options) => {
    invocations.push({ executable, args, options });
    const child = new ImmediateChild();
    queueMicrotask(() => child.emit('exit', 0, null));
    return child;
  };
  const executor = createProcessExecutor(spawn);
  const childCommand: ChildCommand = {
    ...command('safe', exitFixture, 'argument with spaces', '&&', ';'),
    env: { CRYSTAL_E2E_TEST_PLAN: 'exact' },
  };

  assert.deepEqual(await executor.run(childCommand), exited(0));
  assert.equal(invocations.length, 1);
  assert.equal(invocations[0]?.executable, process.execPath);
  assert.deepEqual(invocations[0]?.args, [
    exitFixture,
    'argument with spaces',
    '&&',
    ';',
  ]);
  assert.equal(invocations[0]?.options?.cwd, fixturesRoot);
  assert.equal(invocations[0]?.options?.stdio, 'inherit');
  assert.equal(invocations[0]?.options?.shell, false);
  assert.equal(invocations[0]?.options?.env?.CRYSTAL_E2E_TEST_PLAN, 'exact');
  assert.equal(invocations[0]?.options?.env?.PATH, process.env.PATH);
});

test('signal readiness survives repeated immediate production termination', async () => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const directory = mkdtempSync(resolve(tmpdir(), 'crystal-e2e-signal-'));
    const ledger = resolve(directory, 'signal');
    const executor = createProcessExecutor();
    const pending = executor.run(
      command('waiting child', signalFixture, ledger),
    );
    let childResult: ProcessResult | undefined;

    try {
      await waitForFile(ledger);
      executor.terminate('SIGTERM');
      childResult = await pending;
      assert.deepEqual(childResult, {
        kind: 'signaled',
        signal: 'SIGTERM',
      });
      assert.equal(readFileSync(ledger, 'utf8'), 'ready\nSIGTERM\n');
    } finally {
      if (childResult === undefined) {
        executor.terminate('SIGKILL');
        await pending.catch(() => undefined);
      }
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

test('paired browser prerequisite finishes before native build and profile launch', async () => {
  const executor = new ControlledExecutor({
    paired: exited(0),
    native: exited(0),
    embedded: exited(0),
  });
  const result = await runE2EProcessPlan(
    {
      prerequisiteBuilds: [command('paired')],
      build: command('native'),
      profiles: [{ profileId: 'macos-embedded', command: command('embedded') }],
    },
    { executor, signalSource: new TestSignalSource() },
  );
  assert.equal(result.exitCode, 0);
  assert.deepEqual(executor.launched, ['paired', 'native', 'embedded']);
});
test('failed paired browser build never launches native build or a profile', async () => {
  const executor = new ControlledExecutor({ paired: exited(7) });
  const result = await runE2EProcessPlan(
    {
      prerequisiteBuilds: [command('paired')],
      build: command('native'),
      profiles: [{ profileId: 'macos-embedded', command: command('embedded') }],
    },
    { executor, signalSource: new TestSignalSource() },
  );
  assert.equal(result.exitCode, 7);
  assert.deepEqual(executor.launched, ['paired']);
  assert.equal(result.profiles[0]?.status, 'not-started-build-failed');
});
