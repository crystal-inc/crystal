import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  compileE2ECommandPlan,
  compileE2EOrchestrationPlan,
  requireE2EArtifact,
  requireNpmExecPath,
  type ChildCommand,
  type E2ECommandPlan,
} from '../../cli/commands.ts';
import { resolveRunId } from '../../config/executionProfile.ts';
import { e2eRoot, repoRoot } from '../../config/createWdioConfig.ts';
import {
  NATIVE_E2E_APP_BUNDLE_PATH,
  NATIVE_E2E_PROFILE,
} from '../../config/nativeE2EArtifact.ts';
import { webAppArtifactPath } from '../../harness/core/runtime/target.ts';
import { parseE2ECliOptions } from '../../cli/options.ts';

const NPM_EXEC_PATH = '/tools/corepack/pnpm.cjs';
const WDIO_CLI = resolve(e2eRoot, 'node_modules/@wdio/cli/bin/wdio.js');

function artifactStat(kind: 'file' | 'directory') {
  return {
    isFile: () => kind === 'file',
    isDirectory: () => kind === 'directory',
  };
}

function fileSystemError(code: 'ENOENT' | 'ENOTDIR') {
  return Object.assign(new Error(`filesystem ${code}`), { code });
}

async function compile(target: 'web' | 'macos', args: readonly string[] = []) {
  return compileE2ECommandPlan(await parseE2ECliOptions(target, args), {
    env: { npm_execpath: NPM_EXEC_PATH, CRYSTAL_E2E_RUN_ID: 'command-test' },
  });
}

function withoutInternalEnvironment(command: ChildCommand): ChildCommand {
  const { env: _env, ...publicCommand } = command;
  return publicCommand;
}

function publicCommandSurface(plan: E2ECommandPlan): E2ECommandPlan {
  return {
    ...(plan.build === undefined ? {} : { build: plan.build }),
    runners: plan.runners.map(withoutInternalEnvironment),
  };
}

function expectedBuild(target: 'web' | 'macos', teams = false): ChildCommand {
  return {
    label: `Build ${target} E2E artifact`,
    executable: process.execPath,
    args: [
      NPM_EXEC_PATH,
      'run',
      target === 'web' ? 'e2e:build:web' : 'e2e:build:macos',
    ],
    cwd: repoRoot,
    // Both builds talk to the E2E API server; see the dedicated test below.
    env: {
      VITE_API_URL: 'http://localhost:3021',
      VITE_HOSTED_WORKSPACE_CATALOG: 'true',
      VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
      ...(teams && target === 'macos'
        ? { VITE_PUBLIC_APP_URL: 'http://localhost:4173' }
        : {}),
    },
  };
}

function expectedRunner(
  profile: 'web-chromium' | 'macos-embedded' | 'macos-mac2',
  config: 'web.ts' | 'macosEmbedded.ts' | 'macos.ts',
  selectionArgs: readonly string[],
  scope: 'owned' | 'eligible',
): ChildCommand {
  return {
    label: `Run ${profile}`,
    executable: process.execPath,
    args: [
      WDIO_CLI,
      'run',
      `config/targets/${config}`,
      ...selectionArgs,
      '--crystal-profile-scope',
      scope,
    ],
    cwd: e2eRoot,
  };
}

test('web default compiles one build and one full-suite WDIO runner', async () => {
  assert.deepEqual(publicCommandSurface(await compile('web')), {
    build: expectedBuild('web', true),
    runners: [expectedRunner('web-chromium', 'web.ts', [], 'owned')],
  });
});

test('WDIO runners use the Node-native fetch transport', async () => {
  const plan = await compile('web');

  assert.equal(plan.runners[0]?.env?.WDIO_USE_NATIVE_FETCH, '1');
});

test('all local runner processes inherit one run id for coherent artifact paths', async () => {
  const plan = compileE2ECommandPlan(await parseE2ECliOptions('macos', []), {
    env: { npm_execpath: NPM_EXEC_PATH },
  });
  assert.equal(plan.runners.length, 2);
  const runId = plan.runners[0]?.env?.CRYSTAL_E2E_RUN_ID;
  assert.ok(runId);
  assert.match(runId, /^local-[a-z0-9-]+$/);
  for (const runner of plan.runners) {
    assert.equal(resolveRunId(runner.env), runId);
    assert.equal(resolveRunId(runner.env), runId);
  }
});

test('an explicit run id survives orchestration on every desktop profile', async () => {
  const options = await parseE2ECliOptions('macos', []);
  const plan = compileE2EOrchestrationPlan(options, {
    env: { CRYSTAL_E2E_RUN_ID: 'desktop-42', npm_execpath: NPM_EXEC_PATH },
  });
  assert.equal(plan.runners.length, 2);
  for (const runner of plan.runners) {
    assert.equal(resolveRunId(runner.env), 'desktop-42');
  }
});

test('macOS creation compiles one build and one runner per owned domain', async () => {
  assert.deepEqual(
    publicCommandSurface(await compile('macos', ['--suite', 'creation'])),
    {
      build: expectedBuild('macos'),
      runners: [
        expectedRunner('macos-embedded', 'macosEmbedded.ts', [], 'owned'),
        expectedRunner('macos-mac2', 'macos.ts', [], 'owned'),
      ],
    },
  );
});

test('smoke compiles one runner on web and only Embedded on macOS', async () => {
  assert.deepEqual(
    publicCommandSurface(await compile('web', ['--suite', 'smoke'])),
    {
      build: expectedBuild('web'),
      runners: [expectedRunner('web-chromium', 'web.ts', [], 'owned')],
    },
  );
  assert.deepEqual(
    publicCommandSurface(await compile('macos', ['--suite', 'smoke'])),
    {
      build: expectedBuild('macos'),
      runners: [
        expectedRunner('macos-embedded', 'macosEmbedded.ts', [], 'owned'),
      ],
    },
  );
});

test('orchestration metadata retains every ordered non-empty profile partition', async () => {
  const options = await parseE2ECliOptions('macos', ['--suite', 'creation']);
  const plan = compileE2EOrchestrationPlan(options, {
    env: { npm_execpath: NPM_EXEC_PATH },
  });

  assert.deepEqual(
    plan.profiles.map(({ profileId, command }) => ({
      profileId,
      ...(command === undefined
        ? {}
        : { command: withoutInternalEnvironment(command) }),
    })),
    [
      {
        profileId: 'macos-embedded',
        command: expectedRunner(
          'macos-embedded',
          'macosEmbedded.ts',
          [],
          'owned',
        ),
      },
      {
        profileId: 'macos-mac2',
        command: expectedRunner('macos-mac2', 'macos.ts', [], 'owned'),
      },
    ],
  );
  assert.deepEqual(
    plan.runners,
    plan.profiles.flatMap(({ command }) =>
      command === undefined ? [] : [command],
    ),
  );
});

test('macOS full launches the Embedded and Mac2 owned partitions', async () => {
  const plan = await compile('macos');

  assert.deepEqual(plan.build, expectedBuild('macos', true));
  assert.deepEqual(
    plan.prerequisiteBuilds?.map((command) => command.args),
    [[NPM_EXEC_PATH, 'run', 'e2e:build:web']],
  );
  assert.deepEqual(plan.runners.map(withoutInternalEnvironment), [
    expectedRunner('macos-embedded', 'macosEmbedded.ts', [], 'owned'),
    expectedRunner('macos-mac2', 'macos.ts', [], 'owned'),
  ]);
});

test('a forced Mac2 selection compiles exactly one eligible-scope runner', async () => {
  assert.deepEqual(
    publicCommandSurface(
      await compile('macos', [
        '--profile',
        'mac2',
        '--spec',
        'specs/editor/components/instance-property-overrides/instance-property-overrides.propagation.e2e.ts',
      ]),
    ),
    {
      build: expectedBuild('macos'),
      runners: [expectedRunner('macos-mac2', 'macos.ts', [], 'eligible')],
    },
  );
});

test('spec and grep selections become safe WDIO argv entries', async () => {
  const plan = await compile('web', [
    '--spec',
    'specs/editor/creation/create-frame.e2e.ts',
    '--grep',
    'selects with keyboard',
  ]);

  assert.deepEqual(plan.runners.map(withoutInternalEnvironment), [
    expectedRunner(
      'web-chromium',
      'web.ts',
      ['--mochaOpts.grep', 'selects with keyboard'],
      'owned',
    ),
  ]);
});

test('--no-build omits only the build command', async () => {
  const env = {
    npm_execpath: NPM_EXEC_PATH,
    CRYSTAL_E2E_RUN_ID: 'same-execution',
  };
  const ordinary = compileE2ECommandPlan(
    await parseE2ECliOptions('macos', ['--suite', 'creation']),
    { env },
  );
  const withoutBuild = compileE2ECommandPlan(
    await parseE2ECliOptions('macos', ['--suite', 'creation', '--no-build']),
    { env },
  );

  assert.equal(withoutBuild.build, undefined);
  assert.deepEqual(withoutBuild.runners, ordinary.runners);
});

test('visual baseline updates are forwarded to the automatically owned runner', async () => {
  const plan = await compile('web', [
    '--spec',
    'specs/renderer/candidate-render.exact-png.e2e.ts',
    '--update-visual-baseline',
  ]);

  assert.deepEqual(plan.runners[0]?.args.slice(-3), [
    '--update-visual-baseline',
    '--crystal-profile-scope',
    'owned',
  ]);
});

test('both builds bake the E2E API origin', async () => {
  for (const target of ['web', 'macos'] as const) {
    const editorOnly = await compile(target, [
      '--spec',
      'specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
      '--grep',
      'F9|F10',
    ]);
    assert.deepEqual(editorOnly.build?.env, {
      VITE_API_URL: 'http://localhost:3021',
      VITE_HOSTED_WORKSPACE_CATALOG: 'true',
      VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
    });
  }

  const web = await compile('web');
  assert.deepEqual(web.build?.env, {
    VITE_API_URL: 'http://localhost:3021',
    VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
    VITE_HOSTED_WORKSPACE_CATALOG: 'true',
  });

  const movedPort = compileE2ECommandPlan(await parseE2ECliOptions('web', []), {
    env: { npm_execpath: NPM_EXEC_PATH, CRYSTAL_E2E_API_PORT: '3055' },
  });
  assert.deepEqual(movedPort.build?.env, {
    VITE_API_URL: 'http://localhost:3055',
    VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
    VITE_HOSTED_WORKSPACE_CATALOG: 'true',
  });

  // The packaged app has no dev-server proxy: its webview at tauri://localhost calls the API
  // directly, so the origin has to be baked in exactly as it is for the web page.
  const macos = await compile('macos');
  assert.deepEqual(macos.build?.env, {
    VITE_API_URL: 'http://localhost:3021',
    VITE_PUBLIC_APP_URL: 'http://localhost:4173',
    VITE_HOSTED_WORKSPACE_CATALOG: 'true',
    VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
  });
});

test('agent web spec builds with authoritative document sync', async () => {
  const plan = await compile('web', [
    '--spec',
    'specs/editor/agent/agent-turn.e2e.ts',
  ]);
  assert.deepEqual(plan.build?.env, {
    VITE_API_URL: 'http://localhost:3021',
    VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
    VITE_HOSTED_WORKSPACE_CATALOG: 'true',
  });
});

test('builds invoke pnpm.cjs through Node and require npm_execpath', async () => {
  assert.equal(
    requireNpmExecPath({ npm_execpath: NPM_EXEC_PATH }),
    NPM_EXEC_PATH,
  );
  const options = await parseE2ECliOptions('web', []);
  assert.throws(
    () =>
      compileE2ECommandPlan(options, {
        env: {},
      }),
    /npm_execpath.*pnpm/i,
  );
});

test('standalone pnpm builds run as executables for both artifacts', async () => {
  const npmExecPath = '/tools/pnpm';
  for (const target of ['web', 'macos'] as const) {
    const plan = compileE2ECommandPlan(await parseE2ECliOptions(target, []), {
      env: { npm_execpath: npmExecPath, CRYSTAL_E2E_RUN_ID: 'standalone-pnpm' },
    });
    assert.equal(plan.build?.executable, npmExecPath);
    assert.deepEqual(plan.build?.args, ['run', `e2e:build:${target}`]);
    for (const prerequisite of plan.prerequisiteBuilds ?? []) {
      assert.equal(prerequisite.executable, npmExecPath);
      assert.deepEqual(prerequisite.args, ['run', 'e2e:build:web']);
    }
  }
});

test('artifact validation requires the reusable web artifact to be a regular file', () => {
  const path = webAppArtifactPath();

  assert.throws(
    () =>
      requireE2EArtifact('web', {
        stat: () => artifactStat('directory'),
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(path.replaceAll('.', '\\.')));
      assert.match(error.message, /regular file/);
      assert.match(error.message, /pnpm e2e:build:web/);
      return true;
    },
  );
  assert.equal(
    requireE2EArtifact('web', {
      stat: (candidate) => {
        assert.equal(candidate, path);
        return artifactStat('file');
      },
    }),
    path,
  );
});

test('artifact validation requires the worktree E2E app to be a directory bundle', () => {
  const path = NATIVE_E2E_APP_BUNDLE_PATH;

  assert.throws(
    () =>
      requireE2EArtifact('macos', {
        stat: () => artifactStat('file'),
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(path.replaceAll('.', '\\.')));
      assert.match(error.message, /directory bundle/);
      assert.match(error.message, /pnpm e2e:build:macos/);
      return true;
    },
  );
  assert.equal(
    requireE2EArtifact('macos', {
      stat: (candidate) => {
        assert.equal(candidate, path);
        return artifactStat('directory');
      },
      readFile: () =>
        `<plist><dict><key>CFBundleIdentifier</key><string>${NATIVE_E2E_PROFILE.identifier}</string></dict></plist>`,
    }),
    path,
  );
});

test('artifact validation gives exact actionable errors for both missing path forms', () => {
  for (const [target, code, path, build] of [
    ['web', 'ENOENT', webAppArtifactPath(), 'pnpm e2e:build:web'],
    ['macos', 'ENOTDIR', NATIVE_E2E_APP_BUNDLE_PATH, 'pnpm e2e:build:macos'],
  ] as const) {
    assert.throws(
      () =>
        requireE2EArtifact(target, {
          stat: () => {
            throw fileSystemError(code);
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, new RegExp(path.replaceAll('.', '\\.')));
        assert.match(error.message, /not found/);
        assert.ok(error.message.includes(build));
        return true;
      },
    );
  }
});

test('all native profile children share one validated execution run ID', async () => {
  const options = await parseE2ECliOptions('macos', ['--suite', 'creation']);
  const plan = compileE2EOrchestrationPlan(options, {
    env: { npm_execpath: NPM_EXEC_PATH, CRYSTAL_E2E_RUN_ID: 'teams-owned-run' },
  });
  assert.deepEqual(
    plan.runners.map((command) => command.env?.CRYSTAL_E2E_RUN_ID),
    ['teams-owned-run', 'teams-owned-run'],
  );
  assert.throws(
    () =>
      compileE2EOrchestrationPlan(options, {
        env: { npm_execpath: NPM_EXEC_PATH, CRYSTAL_E2E_RUN_ID: '../unsafe' },
      }),
    /filesystem-safe/,
  );
});
