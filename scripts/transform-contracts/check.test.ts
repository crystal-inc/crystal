import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import { checkTransformContractManifest } from './check.ts';
import type { TransformContractManifestEntry } from './manifest.ts';

const require = createRequire(join(process.cwd(), 'package.json'));
const tsxImport = pathToFileURL(require.resolve('tsx')).href;

interface CheckerResult {
  readonly status: number;
  readonly output: string;
}

interface CheckerFailure {
  readonly status?: number;
  readonly stdout?: string | Buffer;
  readonly stderr?: string | Buffer;
}

function runChecker(checkerPath: string, cwd: string): CheckerResult {
  try {
    return {
      status: 0,
      output: execFileSync(
        process.execPath,
        ['--import', tsxImport, checkerPath],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    };
  } catch (error) {
    const failure = error as CheckerFailure;
    return {
      status: failure.status ?? 1,
      output: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
    };
  }
}

function createTrackedRepository(paths: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'transform-contracts-'));
  execFileSync('git', ['init', '--quiet'], { cwd: root });

  for (const path of paths) {
    const absolutePath = join(root, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, `${path}\n`);
  }

  execFileSync('git', ['add', '--', ...paths], { cwd: root });
  return root;
}

test('accepts measured and owner-decided contracts backed by dedicated fixtures', () => {
  const paths = [
    'contracts/measured-input.json',
    'contracts/measured-output.json',
    'contracts/decided-input.json',
    'contracts/decided-output.json',
  ] as const;
  const repositoryRoot = createTrackedRepository(paths);
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SCALE-001',
      inputs: [{ kind: 'fixture', path: paths[0] }],
      outputs: [{ kind: 'fixture', path: paths[1] }],
    },
    {
      id: 'TRN-FLIP-003',
      provenance: 'owner-decided',
      decisionSource: 'owner-decision:TRN-FLIP-003',
      inputs: [{ kind: 'fixture', path: paths[2] }],
      outputs: [{ kind: 'fixture', path: paths[3] }],
    },
  ] satisfies readonly TransformContractManifestEntry[];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [],
  );
});

test('direct execution checks the exported manifest and fails with diagnostics', () => {
  const targetPath = 'contracts/derived.json';
  const repositoryRoot = createTrackedRepository([targetPath]);
  const checkerPath = join(repositoryRoot, 'check.ts');
  writeFileSync(
    checkerPath,
    readFileSync(
      join(process.cwd(), 'scripts/transform-contracts/check.ts'),
      'utf8',
    ),
  );
  writeFileSync(
    join(repositoryRoot, 'manifest.ts'),
    `export const transformContractManifest = [{ id: 'TRN-CARRY-001', provenance: 'derived', decisionSource: 'derivation', inputs: [{ kind: 'fixture', path: '${targetPath}' }], outputs: [{ kind: 'fixture', path: '${targetPath}' }] }] as const;\n`,
  );

  const result = runChecker(checkerPath, repositoryRoot);

  assert.equal(result.status, 1);
  assert.equal(
    result.output,
    'TRN-CARRY-001 [contracts/derived.json]: provenance "derived" is not allowed; expected "measured" or "owner-decided"\n',
  );
});

test('fails closed for malformed manifest rows and targets', async (context) => {
  const path = 'contracts/schema.json';
  const repositoryRoot = createTrackedRepository([path]);
  const validEntry = {
    id: 'TRN-SCHEMA-001',
    provenance: 'measured',
    decisionSource: 'measurement:TRN-SCHEMA-001',
    inputs: [{ kind: 'fixture', path }],
    outputs: [{ kind: 'fixture', path }],
  };
  const cases: readonly {
    readonly name: string;
    readonly manifest: unknown;
    readonly expected: string;
  }[] = [
    {
      name: 'non-array manifest',
      manifest: {},
      expected: '<unknown> [<manifest>]: manifest must be an array',
    },
    {
      name: 'non-object row',
      manifest: [null],
      expected: '<unknown> [<manifest>]: manifest entry must be an object',
    },
    {
      name: 'missing ID',
      manifest: [{ ...validEntry, id: undefined }],
      expected:
        '<unknown> [contracts/schema.json]: id must be a non-empty string',
    },
    {
      name: 'empty ID',
      manifest: [{ ...validEntry, id: '  ' }],
      expected:
        '<unknown> [contracts/schema.json]: id must be a non-empty string',
    },
    {
      name: 'empty inputs',
      manifest: [{ ...validEntry, inputs: [] }],
      expected:
        'TRN-SCHEMA-001 [contracts/schema.json]: inputs must be a non-empty array',
    },
    {
      name: 'non-array outputs',
      manifest: [{ ...validEntry, outputs: 'not-an-array' }],
      expected:
        'TRN-SCHEMA-001 [contracts/schema.json]: outputs must be a non-empty array',
    },
    {
      name: 'unknown target kind',
      manifest: [
        {
          ...validEntry,
          inputs: [{ kind: 'implementation', path }],
        },
      ],
      expected:
        'TRN-SCHEMA-001 [contracts/schema.json]: target kind "implementation" is not allowed',
    },
    {
      name: 'implementation-only target field',
      manifest: [
        {
          ...validEntry,
          inputs: [{ kind: 'fixture', path, implementation: 'helper' }],
        },
      ],
      expected:
        'TRN-SCHEMA-001 [contracts/schema.json]: unsupported fixture target field "implementation"',
    },
    {
      name: 'slice without bounds',
      manifest: [
        {
          ...validEntry,
          inputs: [{ kind: 'slice', path }],
        },
      ],
      expected:
        'TRN-SCHEMA-001 [contracts/schema.json]: slice bounds must be integer line numbers',
    },
  ];

  for (const item of cases) {
    await context.test(item.name, () => {
      assert.deepEqual(
        checkTransformContractManifest(item.manifest, { repositoryRoot }),
        [item.expected],
      );
    });
  }
});

test('rejects derived provenance with the contract ID and protected path', () => {
  const path = 'contracts/derived.json';
  const repositoryRoot = createTrackedRepository([path]);
  const manifest = [
    {
      id: 'TRN-CARRY-001',
      provenance: 'derived',
      decisionSource: 'derivation:TRN-CARRY-001',
      inputs: [{ kind: 'fixture', path }],
      outputs: [{ kind: 'fixture', path }],
    },
  ];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-CARRY-001 [contracts/derived.json]: provenance "derived" is not allowed; expected "measured" or "owner-decided"',
    ],
  );
});

test('rejects a missing decision source with the contract ID and protected path', () => {
  const path = 'contracts/missing-source.json';
  const repositoryRoot = createTrackedRepository([path]);
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      inputs: [{ kind: 'fixture', path }],
      outputs: [{ kind: 'fixture', path }],
    },
  ];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-SCALE-001 [contracts/missing-source.json]: decisionSource must be a non-empty string',
    ],
  );
});

test('rejects duplicate stable IDs with both protected paths', () => {
  const paths = ['contracts/first.json', 'contracts/second.json'] as const;
  const repositoryRoot = createTrackedRepository(paths);
  const manifest = paths.map((path) => ({
    id: 'TRN-SCALE-001',
    provenance: 'measured',
    decisionSource: `measurement:${path}`,
    inputs: [{ kind: 'fixture', path }],
    outputs: [{ kind: 'fixture', path }],
  }));

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-SCALE-001 [contracts/second.json]: duplicate stable ID; first declared at contracts/first.json',
    ],
  );
});

test('rejects an untracked target with the contract ID and target path', () => {
  const trackedPath = 'contracts/tracked-input.json';
  const untrackedPath = 'contracts/untracked-output.json';
  const repositoryRoot = createTrackedRepository([trackedPath]);
  writeFileSync(join(repositoryRoot, untrackedPath), 'untracked\n');
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SCALE-001',
      inputs: [{ kind: 'fixture', path: trackedPath }],
      outputs: [{ kind: 'fixture', path: untrackedPath }],
    },
  ] satisfies readonly TransformContractManifestEntry[];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-SCALE-001 [contracts/untracked-output.json]: target is not tracked by git',
    ],
  );
});

test('rejects a target path that escapes the repository', () => {
  const trackedPath = 'contracts/tracked-input.json';
  const repositoryRoot = createTrackedRepository([trackedPath]);
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SCALE-001',
      inputs: [{ kind: 'fixture', path: trackedPath }],
      outputs: [{ kind: 'fixture', path: '../outside.json' }],
    },
  ] satisfies readonly TransformContractManifestEntry[];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    ['TRN-SCALE-001 [../outside.json]: target is not tracked by git'],
  );
});

test('rejects a tracked symlink that resolves outside the repository', () => {
  const repositoryRoot = createTrackedRepository(['contracts/input.json']);
  const outsidePath = `${repositoryRoot}-outside.json`;
  const linkPath = 'contracts/output.json';
  writeFileSync(outsidePath, 'outside\n');
  symlinkSync(outsidePath, join(repositoryRoot, linkPath));
  execFileSync('git', ['add', '--', linkPath], { cwd: repositoryRoot });
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SCALE-001',
      inputs: [{ kind: 'fixture', path: 'contracts/input.json' }],
      outputs: [{ kind: 'fixture', path: linkPath }],
    },
  ] satisfies readonly TransformContractManifestEntry[];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-SCALE-001 [contracts/output.json]: target must be a regular file inside repository',
    ],
  );
});

test('rejects implementation structure outside the exact manifest schema', () => {
  const path = 'contracts/implementation-only.json';
  const repositoryRoot = createTrackedRepository([path]);
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SCALE-001',
      inputs: [{ kind: 'fixture', path }],
      outputs: [{ kind: 'fixture', path }],
      implementation: { helper: 'resizeScope' },
    },
  ];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-SCALE-001 [contracts/implementation-only.json]: unsupported entry field "implementation"',
    ],
  );
});

test('accepts a tracked file slice with an explicit in-bounds line range', () => {
  const path = 'contracts/slice.txt';
  const repositoryRoot = createTrackedRepository([path]);
  writeFileSync(join(repositoryRoot, path), 'one\ntwo\nthree\n');
  const manifest = [
    {
      id: 'TRN-SCALE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SCALE-001',
      inputs: [{ kind: 'slice', path, startLine: 2, endLine: 3 }],
      outputs: [{ kind: 'fixture', path }],
    },
  ] satisfies readonly TransformContractManifestEntry[];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [],
  );
});

test('rejects slice ranges outside the tracked file', () => {
  const paths = [
    'contracts/zero-start.txt',
    'contracts/reversed.txt',
    'contracts/past-end.txt',
  ] as const;
  const repositoryRoot = createTrackedRepository(paths);
  for (const path of paths) {
    writeFileSync(join(repositoryRoot, path), 'one\ntwo\nthree\n');
  }
  const manifest = [
    {
      id: 'TRN-SLICE-001',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SLICE-001',
      inputs: [{ kind: 'slice', path: paths[0], startLine: 0, endLine: 1 }],
      outputs: [{ kind: 'fixture', path: paths[0] }],
    },
    {
      id: 'TRN-SLICE-002',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SLICE-002',
      inputs: [{ kind: 'slice', path: paths[1], startLine: 2, endLine: 1 }],
      outputs: [{ kind: 'fixture', path: paths[1] }],
    },
    {
      id: 'TRN-SLICE-003',
      provenance: 'measured',
      decisionSource: 'measurement:TRN-SLICE-003',
      inputs: [{ kind: 'slice', path: paths[2], startLine: 2, endLine: 4 }],
      outputs: [{ kind: 'fixture', path: paths[2] }],
    },
  ] satisfies readonly TransformContractManifestEntry[];

  assert.deepEqual(
    checkTransformContractManifest(manifest, { repositoryRoot }),
    [
      'TRN-SLICE-001 [contracts/zero-start.txt]: slice range 0-1 is invalid for a 3-line file',
      'TRN-SLICE-002 [contracts/reversed.txt]: slice range 2-1 is invalid for a 3-line file',
      'TRN-SLICE-003 [contracts/past-end.txt]: slice range 2-4 is invalid for a 3-line file',
    ],
  );
});
