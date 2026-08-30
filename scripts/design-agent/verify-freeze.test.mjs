import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { FreezeMismatchError, verifyFreeze } from './verify-freeze.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const freezePath = join(
  repoRoot,
  'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json',
);
const exactFreeze = JSON.parse(readFileSync(freezePath, 'utf8'));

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

test(
  'accepts the exact frozen dossier, selected commits, graph, and validator suite in baseline mode',
  { timeout: 10 * 60_000 },
  () => {
    const result = verifyFreeze(repoRoot, freezePath, {
      requireCodeBaseline: true,
    });

    assert.deepEqual(result, {
      ok: true,
      nodeCount: 1313,
      edgeCount: 3253,
      validatorTestCount: 514,
      documentCount: 6,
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
      fixture.codeBaseline.serverCommit = '0'.repeat(40);
    },
    options: { requireCodeBaseline: true },
    label: /server commit/,
  },
  {
    name: 'codeBaseline.superprojectRecordedServerGitlink',
    mutate: (fixture) => {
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

test('inputs-only CLI prints exactly one successful JSON result', () => {
  const run = spawnSync(
    process.execPath,
    [
      join(repoRoot, 'scripts/design-agent/verify-freeze.mjs'),
      '--inputs-only',
      freezePath,
    ],
    { cwd: repoRoot, encoding: 'utf8' },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.deepEqual(JSON.parse(run.stdout), {
    ok: true,
    nodeCount: 1313,
    edgeCount: 3253,
    validatorTestCount: 514,
    documentCount: 6,
  });
  assert.equal(run.stdout.trim().split('\n').length, 1);
});
