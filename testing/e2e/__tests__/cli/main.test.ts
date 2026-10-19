import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import type { ChildCommand, E2EOrchestrationPlan } from '../../cli/commands.ts';
import { runMain, type MainRuntime } from '../../cli/main.ts';
import type { E2ECliOptions } from '../../cli/options.ts';
import { SuitePromptCancelledError } from '../../cli/suitePrompt.ts';
import type {
  ProcessExecutor,
  ProcessResult,
  SignalSource,
} from '../../cli/processRunner.ts';

function command(label: string): ChildCommand {
  return {
    label,
    executable: process.execPath,
    args: [label],
    cwd: process.cwd(),
  };
}

class TestSignalSource extends EventEmitter implements SignalSource {}

class OrderedExecutor implements ProcessExecutor {
  readonly order: string[];

  constructor(
    private readonly results: Readonly<Record<string, ProcessResult>>,
    order: string[] = [],
  ) {
    this.order = order;
  }

  run(childCommand: ChildCommand): Promise<ProcessResult> {
    this.order.push(childCommand.label);
    const result = this.results[childCommand.label];
    if (result === undefined) {
      throw new Error(`Missing result for ${childCommand.label}`);
    }
    return Promise.resolve(result);
  }

  terminate(): void {}
}

const exited = (exitCode: number): ProcessResult => ({
  kind: 'exited',
  exitCode,
});

function runtime(
  plan: E2EOrchestrationPlan,
  executor: ProcessExecutor,
  overrides: Partial<MainRuntime> = {},
): {
  runtime: MainRuntime;
  output: string[];
  errors: string[];
  processState: { exitCode?: number };
} {
  const output: string[] = [];
  const errors: string[] = [];
  const processState: { exitCode?: number } = {};
  return {
    runtime: {
      compilePlan: () => plan,
      executor,
      signalSource: new TestSignalSource(),
      requireArtifact: () => '/artifact',
      stdout: { write: (text) => output.push(text) },
      stderr: { write: (text) => errors.push(text) },
      processState,
      ...overrides,
    },
    output,
    errors,
    processState,
  };
}

test('prints every planned profile and continues after an ordinary runner failure', async () => {
  const plan: E2EOrchestrationPlan = {
    runners: [command('embedded'), command('mac2')],
    profiles: [
      { profileId: 'macos-embedded', command: command('embedded') },
      { profileId: 'macos-mac2', command: command('mac2') },
      { profileId: 'web-chromium' },
    ],
  };
  const executor = new OrderedExecutor({
    embedded: exited(5),
    mac2: exited(0),
  });
  const context = runtime(plan, executor);

  const exitCode = await runMain('macos', ['--no-build'], context.runtime);

  assert.equal(exitCode, 1);
  assert.equal(context.processState.exitCode, 1);
  assert.deepEqual(executor.order, ['embedded', 'mac2']);
  assert.equal(
    context.output.join(''),
    [
      'E2E profile summary:',
      '- macos-embedded: failed',
      '- macos-mac2: passed',
      '- web-chromium: skipped-empty',
      '',
    ].join('\n'),
  );
  assert.deepEqual(context.errors, []);
});

test('a failed build marks every planned profile not started', async () => {
  const plan: E2EOrchestrationPlan = {
    build: command('build'),
    runners: [command('embedded')],
    profiles: [
      { profileId: 'macos-embedded', command: command('embedded') },
      { profileId: 'macos-mac2' },
    ],
  };
  const executor = new OrderedExecutor({ build: exited(12) });
  const context = runtime(plan, executor, {
    requireArtifact: () => {
      throw new Error('artifact validation must not run after build failure');
    },
  });

  assert.equal(await runMain('macos', [], context.runtime), 12);
  assert.deepEqual(executor.order, ['build']);
  assert.equal(
    context.output.join(''),
    [
      'E2E profile summary:',
      '- macos-embedded: not-started-build-failed',
      '- macos-mac2: not-started-build-failed',
      '',
    ].join('\n'),
  );
});

test('validates the artifact after a successful build and immediately for no-build', async () => {
  for (const [argv, withBuild] of [
    [[], true],
    [['--no-build'], false],
  ] as const) {
    const order: string[] = [];
    const plan: E2EOrchestrationPlan = {
      ...(withBuild ? { build: command('build') } : {}),
      runners: [command('web')],
      profiles: [{ profileId: 'web-chromium', command: command('web') }],
    };
    const executor = new OrderedExecutor(
      { build: exited(0), web: exited(0) },
      order,
    );
    const context = runtime(plan, executor, {
      requireArtifact: (target) => {
        order.push(`artifact:${target}`);
        return '/artifact';
      },
    });

    assert.equal(await runMain('web', argv, context.runtime), 0);
    assert.deepEqual(
      order,
      withBuild ? ['build', 'artifact:web', 'web'] : ['artifact:web', 'web'],
    );
  }
});

test('parse and artifact errors are clear, non-zero, and do not launch children', async () => {
  const executor = new OrderedExecutor({});
  const plan: E2EOrchestrationPlan = {
    runners: [],
    profiles: [{ profileId: 'web-chromium' }],
  };
  const parseContext = runtime(plan, executor);

  assert.equal(await runMain('web', ['--unknown'], parseContext.runtime), 1);
  assert.match(parseContext.errors.join(''), /unknown option/i);
  assert.match(parseContext.errors.join(''), /Usage: pnpm e2e:web/);

  const artifactContext = runtime(plan, executor, {
    requireArtifact: () => {
      throw new Error('canonical artifact is missing');
    },
  });
  assert.equal(
    await runMain('web', ['--no-build'], artifactContext.runtime),
    1,
  );
  assert.match(
    artifactContext.errors.join(''),
    /canonical artifact is missing/,
  );
  assert.deepEqual(executor.order, []);
});

for (const target of ['web', 'macos'] as const) {
  test(`${target} help is generated without compiling or launching a plan`, async () => {
    const executor = new OrderedExecutor({});
    const plan: E2EOrchestrationPlan = {
      runners: [],
      profiles: [
        {
          profileId: target === 'web' ? 'web-chromium' : 'macos-embedded',
        },
      ],
    };
    const context = runtime(plan, executor, {
      compilePlan: () => {
        throw new Error('help must not compile a plan');
      },
    });

    assert.equal(await runMain(target, ['--help'], context.runtime), 0);
    assert.equal(context.processState.exitCode, 0);
    assert.match(context.output.join(''), /USAGE/i);
    assert.match(context.output.join(''), /--suite\s+\[/i);
    assert.doesNotMatch(context.output.join(''), /--suite\s+</i);
    assert.doesNotMatch(context.output.join(''), /--suite=/);
    if (target === 'web') {
      assert.doesNotMatch(context.output.join(''), /--profile/);
    } else {
      assert.match(context.output.join(''), /--profile/);
    }
    assert.deepEqual(context.errors, []);
    assert.deepEqual(executor.order, []);
  });
}

test('a bare suite compiles exactly the suites returned by the injected picker', async () => {
  const executor = new OrderedExecutor({});
  const compiled: E2ECliOptions[] = [];
  const plan: E2EOrchestrationPlan = {
    runners: [],
    profiles: [{ profileId: 'web-chromium' }],
  };
  const context = runtime(plan, executor, {
    compilePlan: (options) => {
      compiled.push(options);
      return plan;
    },
    selectSuites: async () => ['editor', 'creation'],
  });

  assert.equal(
    await runMain('web', ['--suite', '--no-build'], context.runtime),
    0,
  );
  assert.deepEqual(compiled, [
    {
      target: 'web',
      selection: { kind: 'suites', names: ['editor', 'creation'] },
      build: false,
      profile: { mode: 'auto' },
    },
  ]);
});

test('cancelling the suite picker exits with the conventional interrupt code', async () => {
  const executor = new OrderedExecutor({});
  const plan: E2EOrchestrationPlan = {
    runners: [],
    profiles: [{ profileId: 'web-chromium' }],
  };
  const context = runtime(plan, executor, {
    compilePlan: () => {
      throw new Error('a cancelled selection must not compile a plan');
    },
    selectSuites: async () => {
      throw new SuitePromptCancelledError();
    },
  });

  assert.equal(await runMain('web', ['--suite'], context.runtime), 130);
  assert.equal(context.processState.exitCode, 130);
  assert.match(context.errors.join(''), /cancelled/i);
  assert.deepEqual(executor.order, []);
});

test('native Teams no-build validates the native and paired browser artifacts before launching', async () => {
  const native = {
    ...command('embedded'),
    env: { CRYSTAL_E2E_TEAMS_BROWSER: 'true' },
  };
  const plan: E2EOrchestrationPlan = {
    runners: [native],
    profiles: [{ profileId: 'macos-embedded', command: native }],
  };
  const order: string[] = [];
  const executor = new OrderedExecutor({ embedded: exited(0) }, order);
  const setup = runtime(plan, executor, {
    requireArtifact: () => {
      order.push('native-artifact');
      return '/native';
    },
    requirePairedArtifact: () => {
      order.push('browser-artifact');
      return '/web';
    },
  });
  assert.equal(
    await runMain('macos', ['--suite', 'teams', '--no-build'], setup.runtime),
    0,
  );
  assert.deepEqual(order, ['native-artifact', 'browser-artifact', 'embedded']);
});
