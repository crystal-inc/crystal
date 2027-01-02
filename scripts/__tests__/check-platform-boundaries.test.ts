import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const checkerPath = join(testDirectory, '..', 'check-platform-boundaries.ts');
const fixturesDirectory = join(
  testDirectory,
  'fixtures',
  'check-platform-boundaries',
);
const require = createRequire(import.meta.url);
const tsxImport = pathToFileURL(require.resolve('tsx')).href;

interface CheckerResult {
  status: number;
  output: string;
}

interface CheckerFailure {
  status?: number;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
}

function runChecker(cwd: string, checker = checkerPath): CheckerResult {
  try {
    return {
      status: 0,
      output: execFileSync(process.execPath, ['--import', tsxImport, checker], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    };
  } catch (error) {
    const failure = error as CheckerFailure;
    return {
      status: failure.status ?? 1,
      output: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
    };
  }
}

function runFixture(name: string): CheckerResult {
  return runChecker(join(fixturesDirectory, name));
}

test('accepts native Tauri ownership and ordinary suffix-like filenames', () => {
  const result = runFixture('valid');

  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

test('rejects Tauri imports and dependencies outside apps/native', () => {
  const result = runFixture('tauri-leaks');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'apps/web/package.json:4 Tauri dependency "@tauri-apps/api" is only allowed in apps/native',
    'packages/client/product/src/leak.ts:1 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
  ]);
});

test('rejects package source imports from deployable apps', () => {
  const result = runFixture('app-imports');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/shared/src/bare.ts:1 Package source must not import deployable app "web"',
    'packages/shared/src/relative.ts:1 Package source must not import deployable app "../../../apps/web/src/entry"',
  ]);
});

test('detects multiline static and fixed-template dynamic import forms', () => {
  const result = runFixture('import-syntax');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/dynamic-template.ts:2 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
    'packages/client/product/src/multiline-export.ts:3 Package source must not import deployable app "../../../../apps/web/src/entry"',
    'packages/client/product/src/multiline-import.ts:3 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
    'packages/client/product/src/require-template.ts:2 Tauri import "@tauri-apps/plugin-dialog" is only allowed in apps/native',
  ]);
});

test('rejects runtime platform detector tokens regardless of filename', () => {
  const result = runFixture('platform-policy');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/detect.ts:1 Runtime platform detector "isTauri" is not allowed',
    'packages/client/product/src/detect.ts:2 Runtime platform detector "__TAURI__" is not allowed',
    'packages/client/product/src/detect.ts:3 Runtime platform detector "__TAURI_INTERNALS__" is not allowed',
  ]);
});

test('rejects manifests in organizational grouping directories and ignores generated outputs', () => {
  const result = runFixture('grouping-and-ignored');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/package.json:1 Organizational grouping directory packages/client must not contain package.json',
  ]);
});

test('does not treat comments or string text as platform detectors', () => {
  const result = runFixture('safe-text');

  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

test('detects platform detectors in template expressions but not template text', () => {
  const result = runFixture('template-detectors');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/template.ts:1 Runtime platform detector "isTauri" is not allowed',
    'packages/client/product/src/template.ts:2 Runtime platform detector "__TAURI__" is not allowed',
  ]);
});

test('detects tokens after nested braces in template expressions', () => {
  const result = runFixture('template-braces');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/template.ts:1 Runtime platform detector "isTauri" is not allowed',
  ]);
});

test('keeps detector offsets correct after astral Unicode in masked strings', () => {
  const result = runFixture('unicode-detector');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/unicode.ts:1 Runtime platform detector "isTauri" is not allowed',
  ]);
});

test('does not treat regex literals after control-flow keywords as executable detector tokens', () => {
  const result = runFixture('regex-context');

  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

test('keeps template expression depth intact across keyword-prefixed regex literals', () => {
  const result = runFixture('template-regex-context');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/template.ts:1 Runtime platform detector "isTauri" is not allowed',
  ]);
});

test('keeps template expression depth intact across condition-following regex literals', () => {
  const result = runFixture('template-control-regex');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/template.ts:1 Runtime platform detector "isTauri" is not allowed',
  ]);
});

test('masks regex literals after supported expression-prefix keywords', () => {
  const result = runFixture('regex-keywords');

  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

test('keeps identifier-before-slash expressions as division', () => {
  const result = runFixture('division-context');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/division.ts:1 Runtime platform detector "isTauri" is not allowed',
  ]);
});

test('decodes escaped module specifiers before enforcing boundaries', () => {
  const result = runFixture('escaped-specifiers');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/app.ts:1 Package source must not import deployable app "web"',
    'packages/client/product/src/codepoint.ts:1 Tauri import "@tauri-apps/plugin-fs" is only allowed in apps/native',
    'packages/client/product/src/continuation.ts:1 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
    'packages/client/product/src/export-app.ts:1 Package source must not import deployable app "web"',
    'packages/client/product/src/hex.ts:1 Tauri import "@tauri-apps/api" is only allowed in apps/native',
    'packages/client/product/src/simple.ts:1 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
    'packages/client/product/src/unicode.ts:1 Tauri import "@tauri-apps/plugin-dialog" is only allowed in apps/native',
  ]);
});

test('reports malformed package manifests once at line one', () => {
  const result = runFixture('malformed-manifest');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'apps/web/package.json:1 Malformed package.json',
    'packages/shared/src/leak.ts:1 Package source must not import deployable app "../../../apps/web/src/entry"',
  ]);
});

test('runs the checker when invoked by the documented relative path', () => {
  const root = mkdtempSync(join(tmpdir(), 'platform-boundaries-relative-cli-'));
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'packages', 'client', 'product', 'src'), {
    recursive: true,
  });
  copyFileSync(
    checkerPath,
    join(root, 'scripts', 'check-platform-boundaries.ts'),
  );
  writeFileSync(
    join(root, 'packages', 'client', 'product', 'src', 'leak.ts'),
    "import '@tauri-apps/api/core';\n",
  );

  const result = runChecker(root, 'scripts/check-platform-boundaries.ts');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/leak.ts:1 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
  ]);
});

test('rejects source symlinks instead of silently skipping them', () => {
  const root = mkdtempSync(join(tmpdir(), 'platform-boundaries-symlink-'));
  const sourceDirectory = join(root, 'packages', 'client', 'product', 'src');
  mkdirSync(sourceDirectory, { recursive: true });
  writeFileSync(join(root, 'outside.ts'), "import '@tauri-apps/api/core';\n");
  symlinkSync(join(root, 'outside.ts'), join(sourceDirectory, 'leak.ts'));

  const result = runChecker(root);

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/leak.ts:1 Symbolic links are not allowed in scanned roots',
  ]);
});

test('allows validated workspace links declared in the link manifest', () => {
  const root = mkdtempSync(
    join(tmpdir(), 'platform-boundaries-approved-workspace-links-'),
  );
  const toolsTarget = join(
    root,
    '.private',
    'private-tools',
    'packages',
    'tools',
  );
  const serverTarget = join(
    root,
    '.private',
    'crystal-server',
    'apps',
    'server',
  );
  mkdirSync(toolsTarget, { recursive: true });
  mkdirSync(serverTarget, { recursive: true });
  mkdirSync(join(root, 'packages'), { recursive: true });
  mkdirSync(join(root, 'apps'), { recursive: true });
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(
    join(root, 'scripts', 'links.manifest.sh'),
    [
      'LINKS=(',
      '  # private workspace links (validated by their resolved targets)',
      '  "packages/tools|../.private/private-tools/packages/tools"',
      '  "apps/server|../.private/crystal-server/apps/server"',
      ')',
      '',
    ].join('\n'),
  );
  symlinkSync(
    '../.private/private-tools/packages/tools',
    join(root, 'packages', 'tools'),
  );
  symlinkSync(
    '../.private/crystal-server/apps/server',
    join(root, 'apps', 'server'),
  );

  const result = runChecker(root);

  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

test('rejects unapproved and repointed top-level workspace links', () => {
  const root = mkdtempSync(
    join(tmpdir(), 'platform-boundaries-invalid-workspace-links-'),
  );
  mkdirSync(join(root, 'packages'), { recursive: true });
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'outside.ts'), 'export {};\n');
  writeFileSync(
    join(root, 'scripts', 'links.manifest.sh'),
    [
      'LINKS=(',
      '  "packages/tools|../.private/private-tools/packages/tools"',
      ')',
      '',
    ].join('\n'),
  );
  symlinkSync('../outside.ts', join(root, 'packages', 'tools'));
  symlinkSync('../outside.ts', join(root, 'packages', 'other'));

  const result = runChecker(root);

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/other:1 Symbolic links are not allowed in scanned roots',
    'packages/tools:1 Symbolic links are not allowed in scanned roots',
  ]);
});

function nativeBootstrapFixture(source: string, register = true) {
  const root = mkdtempSync(join(tmpdir(), 'platform-native-bootstrap-'));
  const nativeSource = join(root, 'apps/native/src-tauri/src');
  mkdirSync(nativeSource, { recursive: true });
  writeFileSync(join(nativeSource, 'gesture.js'), source);
  if (register)
    writeFileSync(
      join(nativeSource, 'lib.rs'),
      'builder.append_invoke_initialization_script(include_str!("gesture.js"));',
    );
  return root;
}

test('accepts the actual direct native bootstrap invocation without weakening drag behavior', () => {
  const script = readFileSync(
    join(
      testDirectory,
      '../../apps/native/src-tauri/src/platform/macos/windowDrag.js',
    ),
    'utf8',
  );
  const result = runChecker(nativeBootstrapFixture(script));
  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

for (const [name, source] of [
  ['presence condition', 'if (window.__TAURI_INTERNALS__) run();'],
  ['bridge alias', 'const bridge = window.__TAURI_INTERNALS__;'],
  ['invoke alias', 'const invoke = window.__TAURI_INTERNALS__.invoke;'],
  ['optional bridge', "window.__TAURI_INTERNALS__?.invoke('call');"],
  ['optional invoke', "window.__TAURI_INTERNALS__.invoke?.('call');"],
  [
    'invocation condition',
    "if (window.__TAURI_INTERNALS__.invoke('call')) run();",
  ],
  [
    'invocation short circuit',
    "window.__TAURI_INTERNALS__.invoke('call') && run();",
  ],
  [
    'invocation ternary',
    "window.__TAURI_INTERNALS__.invoke('call') ? run() : stop();",
  ],
  ['short circuit probe', 'window.__TAURI_INTERNALS__ && run();'],
  [
    'probe after allowed call',
    "void window.__TAURI_INTERNALS__.invoke('call'); if(window.__TAURI_INTERNALS__) run();",
  ],
  ['isTauri', 'if (isTauri()) run();'],
  ['legacy probe', 'if (window.__TAURI__) run();'],
] as const) {
  test(`rejects native bootstrap ${name}`, () => {
    const result = runChecker(nativeBootstrapFixture(source));
    assert.equal(result.status, 1);
    assert.match(result.output, /Runtime platform detector/);
  });
}

test('rejects direct invocation outside a Rust-registered Native bootstrap', () => {
  const result = runChecker(
    nativeBootstrapFixture(
      "void window.__TAURI_INTERNALS__.invoke('call');",
      false,
    ),
  );
  assert.equal(result.status, 1);
  assert.match(result.output, /Runtime platform detector/);
});

for (const directory of ['apps/web/src', 'packages/shared/src'] as const) {
  test(`rejects direct invocation in ${directory}`, () => {
    const root = nativeBootstrapFixture(
      "void window.__TAURI_INTERNALS__.invoke('call');",
    );
    mkdirSync(join(root, directory), { recursive: true });
    writeFileSync(
      join(root, directory, 'bridge.js'),
      "void window.__TAURI_INTERNALS__.invoke('call');",
    );
    const result = runChecker(root);
    assert.equal(result.status, 1);
    assert.match(
      result.output,
      new RegExp(directory + '/bridge.js:1 Runtime platform detector'),
    );
  });
}

function nativeFileFixture(path: string, source: string) {
  const root = mkdtempSync(join(tmpdir(), 'platform-boundaries-'));
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), source);
  return root;
}

const INVOKE_MODULE = 'apps/native/src/host/invokeCommand.ts';

test('accepts the bridge call of the actual native invoke module, and only there', () => {
  const source = readFileSync(
    join(testDirectory, '../..', INVOKE_MODULE),
    'utf8',
  );
  assert.match(source, /__TAURI_INTERNALS__/);
  assert.equal(runChecker(nativeFileFixture(INVOKE_MODULE, source)).status, 0);
  for (const path of [
    'apps/native/src/host/other.ts',
    'apps/web/src/invokeCommand.ts',
  ]) {
    const result = runChecker(nativeFileFixture(path, source));
    assert.equal(result.status, 1, path);
    assert.match(result.output, /Runtime platform detector/);
  }
});

for (const [name, source] of [
  ['presence condition', 'if (window.__TAURI_INTERNALS__) run();'],
  ['optional bridge', "window.__TAURI_INTERNALS__?.invoke('call');"],
  ['optional window', "window?.__TAURI_INTERNALS__.invoke('call');"],
  ['bridge alias', 'const { __TAURI_INTERNALS__: bridge } = window;'],
  ['comparison', 'const known = window.__TAURI_INTERNALS__ !== undefined;'],
] as const) {
  test(`rejects native invoke module ${name}`, () => {
    const result = runChecker(nativeFileFixture(INVOKE_MODULE, source));
    assert.equal(result.status, 1);
    assert.match(result.output, /Runtime platform detector/);
  });
}

test('lets native tests stand in for the shell, but not ask for the platform', () => {
  const path = 'apps/native/__tests__/host/bridge.test.ts';
  const stub = "vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });";
  assert.equal(runChecker(nativeFileFixture(path, stub)).status, 0);
  const probe = runChecker(nativeFileFixture(path, 'if (isTauri()) run();'));
  assert.equal(probe.status, 1);
  assert.match(probe.output, /Runtime platform detector "isTauri"/);
});
