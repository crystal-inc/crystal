import assert from 'node:assert/strict';
import test from 'node:test';

import {
  E2ECliError,
  e2eCliUsage,
  parseE2ECliOptions,
} from '../../cli/options.ts';

const WEB_USAGE =
  'pnpm e2e:web [--suite [name] | --spec <path>] [--grep <pattern>] [--no-build] [--update-visual-baseline]';
const MACOS_USAGE =
  'pnpm e2e:macos [--suite [name] | --spec <path>] [--grep <pattern>] [--no-build] [--update-visual-baseline] [--profile <embedded|mac2>]';

test('defaults to the full suite, a build, and automatic profile selection', async () => {
  assert.deepEqual(await parseE2ECliOptions('web', []), {
    target: 'web',
    selection: { kind: 'suites', names: ['full'] },
    build: true,
    profile: { mode: 'auto' },
  });
});

test('ignores one leading pnpm forwarding separator', async () => {
  assert.deepEqual(await parseE2ECliOptions('web', ['--']), {
    target: 'web',
    selection: { kind: 'suites', names: ['full'] },
    build: true,
    profile: { mode: 'auto' },
  });
});

test('selects one canonical suite through Commander', async () => {
  assert.deepEqual(await parseE2ECliOptions('web', ['--suite', 'creation']), {
    target: 'web',
    selection: { kind: 'suites', names: ['creation'] },
    build: true,
    profile: { mode: 'auto' },
  });
});

test('a bare suite option resolves an injected multi-suite selection', async () => {
  const selectedTargets: string[] = [];

  assert.deepEqual(
    await parseE2ECliOptions('web', ['--suite', '--grep', 'keyboard'], {
      selectSuites: async (target) => {
        selectedTargets.push(target);
        return ['editor', 'creation'];
      },
    }),
    {
      target: 'web',
      selection: { kind: 'suites', names: ['editor', 'creation'] },
      grep: 'keyboard',
      build: true,
      profile: { mode: 'auto' },
    },
  );
  assert.deepEqual(selectedTargets, ['web']);
});

test('a bare suite requires at least one interactive result', async () => {
  await assert.rejects(
    parseE2ECliOptions('web', ['--suite'], {
      selectSuites: async () => [],
    }),
    /at least one suite/i,
  );
});

test('selects a lexically safe spec path without requiring filesystem access', async () => {
  assert.deepEqual(
    await parseE2ECliOptions('web', [
      '--spec',
      'specs/editor/not-created-yet.e2e.ts',
    ]),
    {
      target: 'web',
      selection: {
        kind: 'spec',
        path: 'specs/editor/not-created-yet.e2e.ts',
      },
      build: true,
      profile: { mode: 'auto' },
    },
  );
});

test('accepts grep with default, suite, and spec selections', async () => {
  assert.equal(
    (await parseE2ECliOptions('web', ['--grep', 'creates a rectangle'])).grep,
    'creates a rectangle',
  );
  assert.deepEqual(
    (
      await parseE2ECliOptions('web', [
        '--suite',
        'creation',
        '--grep',
        'ellipse',
      ])
    ).selection,
    { kind: 'suites', names: ['creation'] },
  );
  assert.deepEqual(
    await parseE2ECliOptions('web', [
      '--spec',
      'specs/editor/selection.e2e.ts',
      '--grep',
      'keyboard',
    ]),
    {
      target: 'web',
      selection: {
        kind: 'spec',
        path: 'specs/editor/selection.e2e.ts',
      },
      grep: 'keyboard',
      build: true,
      profile: { mode: 'auto' },
    },
  );
});

test('--no-build disables the build', async () => {
  assert.equal((await parseE2ECliOptions('web', ['--no-build'])).build, false);
});

test('accepts visual baseline updates through automatic profile selection', async () => {
  assert.equal(
    (
      await parseE2ECliOptions('web', [
        '--spec',
        'specs/renderer/candidate-render.exact-png.e2e.ts',
        '--update-visual-baseline',
      ])
    ).updateVisualBaseline,
    true,
  );
});

test('maps macOS profile names to canonical automation profile IDs', async () => {
  assert.deepEqual(
    await parseE2ECliOptions('macos', ['--profile', 'embedded']),
    {
      target: 'macos',
      selection: { kind: 'suites', names: ['full'] },
      build: true,
      profile: { mode: 'forced', id: 'macos-embedded' },
    },
  );
  assert.deepEqual(await parseE2ECliOptions('macos', ['--profile', 'mac2']), {
    target: 'macos',
    selection: { kind: 'suites', names: ['full'] },
    build: true,
    profile: { mode: 'forced', id: 'macos-mac2' },
  });
});

test('publishes the exact target-specific command shapes', () => {
  assert.equal(e2eCliUsage('web'), WEB_USAGE);
  assert.equal(e2eCliUsage('macos'), MACOS_USAGE);
  assert.doesNotMatch(WEB_USAGE, /crystal-profile-scope/);
  assert.doesNotMatch(MACOS_USAGE, /crystal-profile-scope/);
});

async function assertCliError(
  target: 'web' | 'macos',
  argv: readonly string[],
  detail: RegExp,
  options?: Parameters<typeof parseE2ECliOptions>[2],
): Promise<void> {
  await assert.rejects(
    parseE2ECliOptions(target, argv, options),
    (error: unknown) => {
      assert.ok(error instanceof E2ECliError);
      assert.equal(error.target, target);
      assert.equal(error.usage, target === 'web' ? WEB_USAGE : MACOS_USAGE);
      assert.match(error.message, detail);
      assert.match(
        error.message,
        new RegExp(error.usage.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      );
      return true;
    },
  );
}

test('web rejects profile selection', async () => {
  await assertCliError(
    'web',
    ['--profile', 'embedded'],
    /unknown option.*--profile/i,
  );
});

test('suite and spec selections conflict before interaction', async () => {
  let promptCount = 0;
  await assertCliError(
    'web',
    ['--suite', '--spec', 'specs/editor/selection.e2e.ts'],
    /--suite.*cannot be used with.*--spec|--spec.*cannot be used with.*--suite/i,
    {
      selectSuites: async () => {
        promptCount += 1;
        return ['editor'];
      },
    },
  );
  await assertCliError(
    'web',
    ['--spec', 'specs/editor/selection.e2e.ts', '--suite'],
    /--suite.*cannot be used with.*--spec|--spec.*cannot be used with.*--suite/i,
    {
      selectSuites: async () => {
        promptCount += 1;
        return ['editor'];
      },
    },
  );
  assert.equal(promptCount, 0);
});

test('rejects every repeated single-use option', async () => {
  const cases: readonly (readonly [readonly string[], RegExp])[] = [
    [['--suite', 'full', '--suite', 'smoke'], /--suite.*only once/i],
    [
      [
        '--spec',
        'specs/editor/selection.e2e.ts',
        '--spec',
        'specs/app/input-smoke.e2e.ts',
      ],
      /--spec.*only once/i,
    ],
    [['--grep', 'first', '--grep', 'second'], /--grep.*only once/i],
    [['--no-build', '--no-build'], /--no-build.*only once/i],
    [['--profile', 'embedded', '--profile', 'mac2'], /--profile.*only once/i],
  ];

  for (const [argv, detail] of cases) {
    await assertCliError(
      argv.includes('--profile') ? 'macos' : 'web',
      argv,
      detail,
    );
  }
});

test('rejects non-suite options whose separate values are missing', async () => {
  const cases: readonly (readonly [readonly string[], RegExp])[] = [
    [['--spec'], /--spec.*argument missing/i],
    [['--grep'], /--grep.*argument missing/i],
    [['--profile'], /--profile.*argument missing/i],
  ];

  for (const [argv, detail] of cases) {
    await assertCliError(
      argv.includes('--profile') ? 'macos' : 'web',
      argv,
      detail,
    );
  }
});

test('rejects an empty or whitespace-only grep pattern', async () => {
  await assertCliError('web', ['--grep', ''], /--grep.*blank/i);
  await assertCliError('web', ['--grep', ' \t '], /--grep.*blank/i);
});

test('rejects unknown flags before starting the suite picker', async () => {
  let promptCount = 0;
  await assertCliError(
    'web',
    ['--suite', '--sutie', 'creation'],
    /unknown option.*--sutie/i,
    {
      selectSuites: async () => {
        promptCount += 1;
        return ['creation'];
      },
    },
  );
  assert.equal(promptCount, 0);
});

test('rejects unknown flags, joined forms, and internal flags', async () => {
  for (const flag of [
    '--wat',
    '--suite=full',
    '--spec=specs/editor/selection.e2e.ts',
    '--grep=keyboard',
    '--profile=mac2',
    '--no-build=false',
    '--crystal-profile-scope',
  ]) {
    await assertCliError('web', [flag], /unknown option/i);
  }
});

test('Commander choice errors list valid suites without fuzzy suggestions', async () => {
  await assertCliError(
    'web',
    ['--suite', 'creatoin'],
    /suite.*invalid.*creation/i,
  );
  await assert.rejects(
    parseE2ECliOptions('web', ['--suite', 'creatoin']),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /did you mean/i);
      return true;
    },
  );
});

test('rejects unsafe explicit spec paths', async () => {
  for (const path of [
    '/tmp/specs/editor/selection.e2e.ts',
    '../specs/editor/selection.e2e.ts',
    'specs/../package.json',
    'specs/editor/../../package.json',
    'specs\\editor\\selection.e2e.ts',
    'specs//editor/selection.e2e.ts',
    'specs/./editor/selection.e2e.ts',
    'specs/editor/\0selection.e2e.ts',
  ]) {
    await assertCliError('web', ['--spec', path], /unsafe|must be under/i);
  }
});

test('rejects invalid and legacy profile values', async () => {
  for (const profile of ['automatic', 'native', 'macos-embedded']) {
    await assertCliError(
      'macos',
      ['--profile', profile],
      /profile.*invalid.*embedded.*mac2/i,
    );
  }
});

test('allows a separator only once and only in the leading position', async () => {
  await assertCliError('web', ['--', '--'], /separator.*only once|leading/i);
  await assertCliError('web', ['--suite', 'full', '--'], /separator.*leading/i);
});

test('rejects positional arguments instead of silently ignoring them', async () => {
  await assertCliError('web', ['full'], /too many arguments/i);
  await assertCliError(
    'web',
    ['--suite', 'full', 'trailing'],
    /too many arguments/i,
  );
});
