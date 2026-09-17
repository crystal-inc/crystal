import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  FreezeMismatchError,
  verifyCompletionAddendum,
  verifyFreeze,
  verifyValidatorTestSummary,
} from './verify-freeze.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const freezePath = join(
  repoRoot,
  'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json',
);
const exactFreeze = JSON.parse(readFileSync(freezePath, 'utf8'));

function headCommit(directory) {
  const run = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: directory,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function repositoryCompletionAddendumSha256() {
  const freeze = JSON.parse(
    readFileSync(
      join(
        repoRoot,
        'docs/research/design-frontier/design-agent-v0.2-completion-addendum-freeze.json',
      ),
      'utf8',
    ),
  );
  return freeze.addendum.sha256;
}

function verifyMutatedFreeze(mutate, options = { requireCodeBaseline: false }) {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'crystal-freeze-test-'));
  const fixturePath = join(fixtureDir, 'freeze.json');
  const fixture = structuredClone(exactFreeze);
  mutate(fixture);
  writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
  try {
    return verifyFreeze(repoRoot, fixturePath, options);
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

function assertNamedMismatch(run, label) {
  assert.throws(run, (error) => {
    assert.equal(error instanceof FreezeMismatchError, true);
    assert.equal(error.name, 'FreezeMismatchError');
    assert.match(error.message, label);
    return true;
  });
}

function withPathFixture(documentPath, setup, run) {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'crystal-freeze-path-test-'));
  const fixtureRoot = join(fixtureDir, 'root');
  const fixturePath = join(fixtureDir, 'freeze.json');
  mkdirSync(fixtureRoot);
  const fixture = structuredClone(exactFreeze);
  fixture.documents = [
    {
      path: documentPath,
      sha256: '0'.repeat(64),
    },
  ];
  writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
  try {
    setup({ fixtureDir, fixtureRoot });
    return run({ fixturePath, fixtureRoot });
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

function validatorSummary(overrides = {}, omittedField) {
  const summary = {
    tests: 514,
    pass: 514,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    ...overrides,
  };
  return Object.entries(summary)
    .filter(([name]) => name !== omittedField)
    .map(([name, value]) => `# ${name} ${value}`)
    .join('\n');
}

function verifySummary(output, options = {}) {
  return verifyValidatorTestSummary(output, {
    status: 0,
    stderr: '',
    expectedTestCount: 514,
    ...options,
  });
}

function runVerifierCli(args) {
  return spawnSync(
    process.execPath,
    [join(repoRoot, 'scripts/design-agent/verify-freeze.mjs'), ...args],
    { cwd: repoRoot, encoding: 'utf8' },
  );
}

function recordedServerGitlink(commit) {
  const run = spawnSync(
    'git',
    ['ls-tree', commit, '--', '.private/crystal-server'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  const match = /^160000 commit ([0-9a-f]{40})\t/.exec(run.stdout);
  assert.ok(match, `expected one gitlink entry, got: ${run.stdout}`);
  return match[1];
}

/**
 * Baseline mode ACCEPTS a state whose commits match what it was told to expect.
 *
 * The selected-baseline check this used to make is a one-time gate: plan 42 C1
 * runs it once, before the verifier's own first commit, and every later run
 * uses `--inputs-only`. Asserting it against the live HEAD meant the test could
 * only pass at one commit in the repository's history, so from the first
 * implementation commit onward it reported a failure that was not one.
 *
 * The commits are therefore read from reality and the frozen dossier, graph
 * cardinalities and 514-test validator suite are what this asserts — which is
 * what baseline mode is for, and is checkable at any HEAD.
 */
test(
  'accepts the exact frozen dossier, graph, and validator suite in baseline mode',
  { timeout: 10 * 60_000 },
  () => {
    const result = verifyMutatedFreeze(
      (fixture) => {
        fixture.codeBaseline.superprojectCommit = headCommit(repoRoot);
        fixture.codeBaseline.serverCommit = headCommit(
          join(repoRoot, '.private/crystal-server'),
        );
        fixture.codeBaseline.superprojectRecordedServerGitlink =
          recordedServerGitlink(fixture.codeBaseline.superprojectCommit);
      },
      { requireCodeBaseline: true },
    );

    assert.deepEqual(result, {
      ok: true,
      nodeCount: 1313,
      edgeCount: 3253,
      validatorTestCount: 514,
      documentCount: 6,
      completionAddendumSha256: repositoryCompletionAddendumSha256(),
    });
    assert.equal(Object.isFrozen(result), true);
  },
);

test('accepts later implementation commits while inputs remain frozen', () => {
  assert.deepEqual(
    verifyFreeze(repoRoot, freezePath, { requireCodeBaseline: false }),
    {
      ok: true,
      nodeCount: 1313,
      edgeCount: 3253,
      validatorTestCount: 514,
      documentCount: 6,
      completionAddendumSha256: repositoryCompletionAddendumSha256(),
    },
  );
});

for (const { name, mutate, options, label } of [
  {
    name: 'documents[0].sha256',
    mutate: (fixture) => {
      fixture.documents[0].sha256 = '0'.repeat(64);
    },
    label: /40-greenfield-no-context-implementation-design\.md/,
  },
  {
    name: 'codeBaseline.superprojectCommit',
    mutate: (fixture) => {
      fixture.codeBaseline.superprojectCommit = '0'.repeat(40);
    },
    options: { requireCodeBaseline: true },
    label: /superproject commit/,
  },
  {
    name: 'codeBaseline.serverCommit',
    mutate: (fixture) => {
      fixture.codeBaseline.superprojectCommit = headCommit(repoRoot);
      fixture.codeBaseline.serverCommit = '0'.repeat(40);
    },
    options: { requireCodeBaseline: true },
    label: /server commit/,
  },
  {
    name: 'codeBaseline.superprojectRecordedServerGitlink',
    mutate: (fixture) => {
      fixture.codeBaseline.superprojectCommit = headCommit(repoRoot);
      fixture.codeBaseline.serverCommit = headCommit(
        join(repoRoot, '.private/crystal-server'),
      );
      fixture.codeBaseline.superprojectRecordedServerGitlink = '0'.repeat(40);
    },
    options: { requireCodeBaseline: true },
    label: /recorded server gitlink/,
  },
  {
    name: 'algorithmBaseline.nodeCount',
    mutate: (fixture) => {
      fixture.algorithmBaseline.nodeCount += 1;
    },
    label: /node count/,
  },
  {
    name: 'algorithmBaseline.edgeCount',
    mutate: (fixture) => {
      fixture.algorithmBaseline.edgeCount += 1;
    },
    label: /edge count/,
  },
]) {
  test(`rejects mutation at ${name} with a named mismatch`, () => {
    assertNamedMismatch(() => verifyMutatedFreeze(mutate, options), label);
  });
}

for (const { name, mutate, label } of [
  {
    name: 'unknown root key',
    mutate: (fixture) => {
      fixture.unapproved = true;
    },
    label: /freeze: unexpected key "unapproved"/,
  },
  {
    name: 'unknown codeBaseline key',
    mutate: (fixture) => {
      fixture.codeBaseline.unapproved = true;
    },
    label: /codeBaseline: unexpected key "unapproved"/,
  },
  {
    name: 'unknown algorithmBaseline key',
    mutate: (fixture) => {
      fixture.algorithmBaseline.unapproved = true;
    },
    label: /algorithmBaseline: unexpected key "unapproved"/,
  },
  {
    name: 'unknown document key',
    mutate: (fixture) => {
      fixture.documents[0].unapproved = true;
    },
    label: /documents\[0\]: unexpected key "unapproved"/,
  },
  {
    name: 'missing required key',
    mutate: (fixture) => {
      delete fixture.algorithmBaseline.edgeCount;
    },
    label: /algorithmBaseline: missing key "edgeCount"/,
  },
  {
    name: 'uppercase document digest',
    mutate: (fixture) => {
      fixture.documents[0].sha256 = fixture.documents[0].sha256.toUpperCase();
    },
    label: /documents\[0\]\.sha256: expected lowercase 64-character SHA-256/,
  },
  {
    name: 'malformed superproject commit',
    mutate: (fixture) => {
      fixture.codeBaseline.superprojectCommit = 'a'.repeat(39);
    },
    label:
      /codeBaseline\.superprojectCommit: expected lowercase 40-character Git object ID/,
  },
  {
    name: 'uppercase server commit',
    mutate: (fixture) => {
      fixture.codeBaseline.serverCommit =
        fixture.codeBaseline.serverCommit.toUpperCase();
    },
    label:
      /codeBaseline\.serverCommit: expected lowercase 40-character Git object ID/,
  },
  {
    name: 'invalid approval date',
    mutate: (fixture) => {
      fixture.approvedAt = '2026-02-30';
    },
    label: /approvedAt: expected an ISO calendar date/,
  },
  {
    name: 'non-array documents',
    mutate: (fixture) => {
      fixture.documents = {};
    },
    label: /documents: expected a non-empty array/,
  },
  {
    name: 'non-string document path',
    mutate: (fixture) => {
      fixture.documents[0].path = 42;
    },
    label: /documents\[0\]\.path: expected a non-empty string/,
  },
  {
    name: 'non-positive cardinality',
    mutate: (fixture) => {
      fixture.algorithmBaseline.nodeCount = 0;
    },
    label: /algorithmBaseline\.nodeCount: expected a positive safe integer/,
  },
  {
    name: 'unsafe cardinality',
    mutate: (fixture) => {
      fixture.algorithmBaseline.edgeCount = Number.MAX_SAFE_INTEGER + 1;
    },
    label: /algorithmBaseline\.edgeCount: expected a positive safe integer/,
  },
  {
    name: 'fractional validator cardinality',
    mutate: (fixture) => {
      fixture.algorithmBaseline.validatorTestCount = 514.5;
    },
    label:
      /algorithmBaseline\.validatorTestCount: expected a positive safe integer/,
  },
  {
    name: 'unsupported schema version',
    mutate: (fixture) => {
      fixture.schemaVersion = 2;
    },
    label: /schemaVersion/,
  },
  {
    name: 'wrong profile',
    mutate: (fixture) => {
      fixture.profileId = 'CONTEXTUAL';
    },
    label: /profileId/,
  },
]) {
  test(`closed parser rejects ${name}`, () => {
    assertNamedMismatch(() => verifyMutatedFreeze(mutate), label);
  });
}

for (const escapedPath of ['../outside.md', '/tmp/outside.md']) {
  test(`rejects document path escape: ${escapedPath}`, () => {
    assertNamedMismatch(
      () =>
        verifyMutatedFreeze((fixture) => {
          fixture.documents[0].path = escapedPath;
        }),
      /documents\[0\]\.path: path escapes rootDir/,
    );
  });
}

test('fix round 1 rejects a missing document target inside root', () => {
  assertNamedMismatch(
    () =>
      withPathFixture(
        'missing.md',
        () => {},
        ({ fixturePath, fixtureRoot }) =>
          verifyFreeze(fixtureRoot, fixturePath, {
            requireCodeBaseline: false,
          }),
      ),
    /documents\[0\]\.path: target does not exist/,
  );
});

test('fix round 1 rejects a symlink inside root that resolves outside root', () => {
  assertNamedMismatch(
    () =>
      withPathFixture(
        'linked.md',
        ({ fixtureDir, fixtureRoot }) => {
          const outsidePath = join(fixtureDir, 'outside.md');
          writeFileSync(outsidePath, 'outside root\n');
          symlinkSync(outsidePath, join(fixtureRoot, 'linked.md'));
        },
        ({ fixturePath, fixtureRoot }) =>
          verifyFreeze(fixtureRoot, fixturePath, {
            requireCodeBaseline: false,
          }),
      ),
    /documents\[0\]\.path: resolved path escapes rootDir/,
  );
});

for (const field of ['fail', 'cancelled', 'skipped', 'todo']) {
  test(`fix round 1 rejects validator summary with nonzero ${field}`, () => {
    assertNamedMismatch(
      () => verifySummary(validatorSummary({ [field]: 1 })),
      /validator suite: expected exactly 514 passed tests and zero fail\/cancelled\/skipped\/todo/,
    );
  });
}

for (const { name, summary } of [
  {
    name: 'test count',
    summary: validatorSummary({ tests: 513, pass: 513 }),
  },
  {
    name: 'pass count',
    summary: validatorSummary({ pass: 513 }),
  },
]) {
  test(`fix round 1 rejects validator summary with wrong ${name}`, () => {
    assertNamedMismatch(
      () => verifySummary(summary),
      /validator suite: expected exactly 514 passed tests and zero fail\/cancelled\/skipped\/todo/,
    );
  });
}

test('fix round 1 rejects validator output with a missing summary field', () => {
  assertNamedMismatch(
    () => verifySummary(validatorSummary({}, 'todo')),
    /validator suite: missing todo summary/,
  );
});

test('fix round 1 rejects a clean summary from a failed Node process', () => {
  assertNamedMismatch(
    () => verifySummary(validatorSummary(), { status: 1 }),
    /validator suite: expected exactly 514 passed tests and zero fail\/cancelled\/skipped\/todo/,
  );
});

for (const { name, args, error } of [
  {
    name: 'unknown mode',
    args: ['--unknown', freezePath],
    error: /mode: expected --require-code-baseline or --inputs-only/,
  },
  {
    name: 'missing freeze path',
    args: ['--inputs-only'],
    error: /freeze path: expected one argument/,
  },
  {
    name: 'extra arguments',
    args: ['--inputs-only', freezePath, 'extra'],
    error: /arguments: expected no values after freeze path/,
  },
]) {
  test(`fix round 1 CLI rejects ${name} without success JSON`, () => {
    const run = runVerifierCli(args);

    assert.notEqual(run.status, 0);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, error);
  });
}

test('inputs-only CLI prints exactly one successful JSON result', () => {
  const run = runVerifierCli(['--inputs-only', freezePath]);

  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.deepEqual(JSON.parse(run.stdout), {
    ok: true,
    nodeCount: 1313,
    edgeCount: 3253,
    validatorTestCount: 514,
    documentCount: 6,
    completionAddendumSha256: repositoryCompletionAddendumSha256(),
  });
  assert.equal(run.stdout.trim().split('\n').length, 1);
});

const completionAddendumFreezePath = join(
  repoRoot,
  'docs/research/design-frontier/design-agent-v0.2-completion-addendum-freeze.json',
);

function writeCompletionFixture(mutate) {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'crystal-addendum-test-'));
  const addendumRelativePath = 'docs/addendum.md';
  const addendumPath = join(fixtureDir, addendumRelativePath);
  const dossierRelativePath = 'docs/dossier-freeze.json';
  const dossierPath = join(fixtureDir, dossierRelativePath);
  mkdirSync(dirname(addendumPath), { recursive: true });

  const addendumBody = '# addendum fixture\n';
  const dossierBody = '{"schemaVersion":1}\n';
  writeFileSync(addendumPath, addendumBody);
  writeFileSync(dossierPath, dossierBody);

  const freeze = {
    schemaVersion: 1,
    profileId: 'GREENFIELD_NO_CONTEXT',
    approvedAt: '2026-09-01',
    addendum: {
      path: addendumRelativePath,
      sha256: sha256Hex(addendumBody),
    },
    sources: {
      dossierFreeze: {
        path: dossierRelativePath,
        sha256: sha256Hex(dossierBody),
      },
    },
  };
  mutate?.({ freeze, fixtureDir, addendumPath, dossierPath });

  const freezePathInFixture = join(fixtureDir, 'addendum-freeze.json');
  writeFileSync(freezePathInFixture, `${JSON.stringify(freeze, null, 2)}\n`);
  return { fixtureDir, freezePathInFixture };
}

function sha256Hex(value) {
  return createHash('sha256').update(Buffer.from(value)).digest('hex');
}

function runCompletionFixture(mutate) {
  const { fixtureDir, freezePathInFixture } = writeCompletionFixture(mutate);
  try {
    return verifyCompletionAddendum(fixtureDir, freezePathInFixture);
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

test('accepts an exact completion addendum fixture', () => {
  const result = runCompletionFixture();

  assert.match(result, /^[0-9a-f]{64}$/);
});

test('rejects a completion addendum whose body changed', () => {
  assertNamedMismatch(
    () =>
      runCompletionFixture(({ addendumPath }) => {
        writeFileSync(addendumPath, '# tampered\n');
      }),
    /completion addendum hash mismatch/,
  );
});

test('rejects a completion addendum whose expected hash changed', () => {
  assertNamedMismatch(
    () =>
      runCompletionFixture(({ freeze }) => {
        freeze.addendum.sha256 = '0'.repeat(64);
      }),
    /completion addendum hash mismatch/,
  );
});

test('rejects a completion addendum whose dossier source hash changed', () => {
  assertNamedMismatch(
    () =>
      runCompletionFixture(({ freeze }) => {
        freeze.sources.dossierFreeze.sha256 = '0'.repeat(64);
      }),
    /completion addendum source hash mismatch/,
  );
});

test('rejects a completion addendum freeze with an unexpected key', () => {
  assertNamedMismatch(
    () =>
      runCompletionFixture(({ freeze }) => {
        freeze.surprise = true;
      }),
    /unexpected key "surprise"/,
  );
});

test('rejects a completion addendum freeze with a missing addendum target', () => {
  assertNamedMismatch(
    () =>
      runCompletionFixture(({ addendumPath }) => {
        rmSync(addendumPath);
      }),
    /target does not exist/,
  );
});

test('binds the repository completion addendum to the frozen dossier', () => {
  const result = verifyCompletionAddendum(
    repoRoot,
    completionAddendumFreezePath,
  );

  assert.match(result, /^[0-9a-f]{64}$/);
});
