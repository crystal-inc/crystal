import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { verifyFreeze } from './verify-freeze.mjs';
import {
  RuntimeAuthorizationAddendumError,
  loadVerifiedRuntimeAuthorizationAddendum,
  validateRuntimeAuthorizationAddendumSource,
  verifyRuntimeAuthorizationAddendum,
} from './verify-runtime-authorization-addendum.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const addendumPath = join(
  repoRoot,
  'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json',
);
const addendumFreezePath = join(
  repoRoot,
  'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json',
);
const dossierFreezePath = join(
  repoRoot,
  'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json',
);
const exactAddendum = JSON.parse(readFileSync(addendumPath, 'utf8'));
const exactAddendumFreeze = JSON.parse(
  readFileSync(addendumFreezePath, 'utf8'),
);

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalProfileDefinitionSha256(profileDefinition) {
  return sha256(JSON.stringify(profileDefinition));
}

function assertErrorCode(run, expectedCode) {
  assert.throws(run, (error) => {
    assert.equal(error instanceof RuntimeAuthorizationAddendumError, true);
    assert.equal(error.name, 'RuntimeAuthorizationAddendumError');
    assert.equal(error.code, expectedCode);
    return true;
  });
}

function validateMutatedAddendum(mutate, { rehashProfile = true } = {}) {
  const fixture = structuredClone(exactAddendum);
  mutate(fixture);
  if (rehashProfile) {
    fixture.profileDefinitionSha256 = canonicalProfileDefinitionSha256(
      fixture.profileDefinition,
    );
  }
  return validateRuntimeAuthorizationAddendumSource(repoRoot, fixture);
}

function verifyMutatedFreeze(mutate) {
  const fixtureDir = mkdtempSync(join(repoRoot, '.authorization-freeze-test-'));
  const fixturePath = join(fixtureDir, 'freeze.json');
  const fixture = structuredClone(exactAddendumFreeze);
  mutate(fixture);
  writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
  try {
    return verifyRuntimeAuthorizationAddendum(
      repoRoot,
      addendumPath,
      fixturePath,
    );
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

function runVerifierCli(args) {
  return spawnSync(
    process.execPath,
    [
      join(
        repoRoot,
        'scripts/design-agent/verify-runtime-authorization-addendum.mjs',
      ),
      ...args,
    ],
    { cwd: repoRoot, encoding: 'utf8' },
  );
}

function collectStructure(value, path = [], result = undefined) {
  const inventory = result ?? { arrays: [], leaves: [], records: [] };
  if (Array.isArray(value)) {
    inventory.arrays.push(path);
    value.forEach((member, index) =>
      collectStructure(member, [...path, index], inventory),
    );
  } else if (value !== null && typeof value === 'object') {
    inventory.records.push(path);
    for (const [key, member] of Object.entries(value)) {
      collectStructure(member, [...path, key], inventory);
    }
  } else {
    inventory.leaves.push(path);
  }
  return inventory;
}

function valueAtPath(root, path) {
  return path.reduce((value, key) => value[key], root);
}

function assertAnyAddendumError(run, label) {
  assert.throws(run, (error) => {
    assert.equal(
      error instanceof RuntimeAuthorizationAddendumError,
      true,
      label,
    );
    return true;
  });
}

function mutatedPrimitive(value) {
  if (typeof value === 'string') return `${value}__MUTATED`;
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'number') return value + 1;
  throw new TypeError(`unsupported primitive ${String(value)}`);
}

test('accepts the exact authorization addendum without extending the six-document freeze', () => {
  assert.deepEqual(
    verifyRuntimeAuthorizationAddendum(
      repoRoot,
      addendumPath,
      addendumFreezePath,
    ),
    {
      ok: true,
      algorithmVersion: '2.0.0',
      profileId: 'GREENFIELD_NO_CONTEXT',
      authorizationSchemaVersion: 'runtime-authorization-v1',
      waitNodeCount: 4,
      profileAdapterCount: 5,
      runtimeIngressCount: 1,
      terminalAuthorityNodeId: 'alg2_m_terminal',
    },
  );

  assert.equal(
    verifyFreeze(repoRoot, dossierFreezePath, {
      requireCodeBaseline: false,
    }).documentCount,
    6,
  );
});

test('returns an immutable verification result', () => {
  const result = verifyRuntimeAuthorizationAddendum(
    repoRoot,
    addendumPath,
    addendumFreezePath,
  );

  assert.equal(Object.isFrozen(result), true);
});

test('returns the exact verified addendum and freeze from one read', () => {
  const bundle = loadVerifiedRuntimeAuthorizationAddendum(
    repoRoot,
    addendumPath,
    addendumFreezePath,
  );

  assert.deepEqual(bundle.addendum, exactAddendum);
  assert.deepEqual(bundle.freeze, exactAddendumFreeze);
  assert.deepEqual(
    bundle.dossierFreeze,
    JSON.parse(readFileSync(dossierFreezePath, 'utf8')),
  );
  assert.deepEqual(
    bundle.manifest,
    JSON.parse(
      readFileSync(
        join(
          repoRoot,
          'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json',
        ),
        'utf8',
      ),
    ),
  );
  assert.deepEqual(
    bundle.scene,
    JSON.parse(
      readFileSync(
        join(
          repoRoot,
          'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw',
        ),
        'utf8',
      ),
    ),
  );
  assert.equal(Object.isFrozen(bundle), true);
  assert.equal(Object.isFrozen(bundle.addendum), true);
  assert.equal(Object.isFrozen(bundle.freeze), true);
  assert.equal(Object.isFrozen(bundle.dossierFreeze), true);
  assert.equal(Object.isFrozen(bundle.manifest), true);
  assert.equal(Object.isFrozen(bundle.scene), true);
  assert.equal(Object.isFrozen(bundle.addendum.waitContracts[0]), true);
});

test('exports a stable named verifier error', () => {
  const error = new RuntimeAuthorizationAddendumError('EXAMPLE', 'detail');

  assert.equal(error.name, 'RuntimeAuthorizationAddendumError');
  assert.equal(error.code, 'EXAMPLE');
  assert.equal(error.message, 'EXAMPLE: detail');
});

test('the canonical addendum and freeze are formatted JSON files', () => {
  for (const path of [addendumPath, addendumFreezePath]) {
    const bytes = readFileSync(path, 'utf8');
    assert.doesNotThrow(() => JSON.parse(bytes));
    assert.equal(bytes.endsWith('\n'), true);
    assert.equal(bytes.includes('\t'), false);
  }
});

test('accepts the exact source through the object-level closed-schema validator', () => {
  const result = validateRuntimeAuthorizationAddendumSource(
    repoRoot,
    structuredClone(exactAddendum),
  );

  assert.equal(result.profileId, 'GREENFIELD_NO_CONTEXT');
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.waitContracts), true);
  assert.equal(Object.isFrozen(result.waitContracts[0]), true);
  assert.equal(Object.isFrozen(result.profileAdapters[0]), true);
  assert.throws(() => {
    result.waitContracts[0].nodeId = 'tampered';
  }, TypeError);
});

for (const { name, mutate, code } of [
  {
    name: 'unknown top-level key',
    mutate: (fixture) => {
      fixture.unapproved = true;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_KEYS_MISMATCH',
  },
  {
    name: 'missing top-level key',
    mutate: (fixture) => {
      delete fixture.runtimeIngressBindings;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_KEYS_MISMATCH',
  },
  {
    name: 'reordered top-level key',
    mutate: (fixture) => {
      const schemaVersion = fixture.schemaVersion;
      delete fixture.schemaVersion;
      fixture.schemaVersion = schemaVersion;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_KEY_ORDER_MISMATCH',
  },
  {
    name: 'unknown nested key',
    mutate: (fixture) => {
      fixture.waitContracts[0].origins[0].unapproved = true;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_KEYS_MISMATCH',
  },
  {
    name: 'reordered nested keys',
    mutate: (fixture) => {
      const { commandKind } = fixture.waitContracts[0].interruptControls[0];
      delete fixture.waitContracts[0].interruptControls[0].commandKind;
      fixture.waitContracts[0].interruptControls[0].commandKind = commandKind;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_KEY_ORDER_MISMATCH',
  },
  {
    name: 'null member in an exact profile array',
    mutate: (fixture) => {
      fixture.profileDefinition.retainedGreenfieldIds[1] = null;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_DENSITY_MISMATCH',
  },
  {
    name: 'actual sparse hole in an exact profile array',
    mutate: (fixture) => {
      delete fixture.profileDefinition.retainedGreenfieldIds[1];
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_DENSITY_MISMATCH',
  },
  {
    name: 'extra array property',
    mutate: (fixture) => {
      fixture.profileDefinition.requestEvidenceIds.unapproved = true;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_DENSITY_MISMATCH',
  },
  {
    name: 'wrong addendum schema version',
    mutate: (fixture) => {
      fixture.schemaVersion = 2;
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
  },
  {
    name: 'wrong algorithm version',
    mutate: (fixture) => {
      fixture.algorithmVersion = '2.0.1';
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
  },
  {
    name: 'wrong profile id',
    mutate: (fixture) => {
      fixture.profileId = 'PROJECT_CONTEXT';
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
  },
  {
    name: 'wrong authorization schema version',
    mutate: (fixture) => {
      fixture.authorizationSchemaVersion = 'runtime-authorization-v2';
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
  },
  {
    name: 'wrong result-kind order',
    mutate: (fixture) => {
      fixture.resultAuthorization.resultKindOrder.reverse();
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_CONTENT_MISMATCH',
  },
  {
    name: 'combined FOLLOW and WAIT authorization',
    mutate: (fixture) => {
      fixture.resultAuthorization.authorizationKinds[1].allowedResultKinds.push(
        'FOLLOW',
      );
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
  },
  {
    name: 'wrong profile retained-node inventory',
    mutate: (fixture) => {
      fixture.profileDefinition.retainedGreenfieldIds[0] = 'alg2_m_start';
    },
    code: 'PROFILE_DEFINITION_MISMATCH',
  },
  {
    name: 'duplicate profile adapter edge',
    mutate: (fixture) => {
      fixture.profileDefinition.profileSettlementAdapterEdgeIds[1] =
        fixture.profileDefinition.profileSettlementAdapterEdgeIds[0];
    },
    code: 'PROFILE_DEFINITION_MISMATCH',
  },
  {
    name: 'second terminal authority',
    mutate: (fixture) => {
      fixture.terminalAuthority.nodeId = 'alg2_m_start';
    },
    code: 'TERMINAL_AUTHORITY_VIOLATION',
  },
  {
    name: 'fifth wait node',
    mutate: (fixture) => {
      fixture.waitContracts.push(structuredClone(fixture.waitContracts[0]));
      fixture.waitContracts[4].contractId = 'UNAPPROVED_WAIT';
      fixture.waitContracts[4].nodeId = 'alg2_m_start';
    },
    code: 'RUNTIME_AUTHORIZATION_WAIT_INVENTORY_MISMATCH',
  },
  {
    name: 'Task 6 delivery node promoted to WAIT',
    mutate: (fixture) => {
      fixture.waitContracts[0].nodeId = 'alg2_rb_paused_delivery';
    },
    code: 'RUNTIME_AUTHORIZATION_WAIT_INVENTORY_MISMATCH',
  },
  {
    name: 'context gate made a checkpoint origin',
    mutate: (fixture) => {
      fixture.waitContracts[1].origins[0].ingressId = 'alg2_e_context_awaiting';
    },
    code: 'WAIT_ORIGIN_NOT_FOUND',
  },
  {
    name: 'candidate selection accepts bare RESUME',
    mutate: (fixture) => {
      fixture.waitContracts[2].wakeCases[0].commandKind = 'RESUME';
    },
    code: 'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  },
  {
    name: 'candidate pause accepts SELECT_CANDIDATE',
    mutate: (fixture) => {
      fixture.waitContracts[2].wakeCases[1].commandKind = 'SELECT_CANDIDATE';
    },
    code: 'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  },
  {
    name: 'wake route is retargeted',
    mutate: (fixture) => {
      fixture.waitContracts[0].wakeCases[0].routeBindings[0].targetNodeId =
        'alg2_m_terminal';
    },
    code: 'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  },
  {
    name: 'reconnect emits a checkpoint',
    mutate: (fixture) => {
      fixture.waitContracts[0].waitPreservingControls[0].emitsCheckpoint = true;
    },
    code: 'WAKE_ROUTE_MISSING_OR_AMBIGUOUS',
  },
  {
    name: 'numeric deadline policy',
    mutate: (fixture) => {
      fixture.waitContracts[0].deadlinePolicy.checkpointMaySetDeadline = 750;
    },
    code: 'WAIT_DEADLINE_POLICY_MISMATCH',
  },
  {
    name: 'deadline reset allowed',
    mutate: (fixture) => {
      fixture.waitContracts[1].deadlinePolicy.checkpointMayResetDeadline = true;
    },
    code: 'WAIT_DEADLINE_POLICY_MISMATCH',
  },
  {
    name: 'C join schema drift',
    mutate: (fixture) => {
      fixture.waitContracts[3].oracleSchemaVersion = 'task7-contracts-v8';
    },
    code: 'WAIT_CONTRACT_MISSING',
  },
  {
    name: 'runtime ingress becomes physical',
    mutate: (fixture) => {
      fixture.runtimeIngressBindings[0].physicalEdge = true;
    },
    code: 'RUNTIME_INGRESS_BINDING_MISMATCH',
  },
  {
    name: 'runtime ingress retargeted',
    mutate: (fixture) => {
      fixture.runtimeIngressBindings[0].targetNodeId = 'alg2_m_resumable_a';
    },
    code: 'RUNTIME_INGRESS_BINDING_MISMATCH',
  },
  {
    name: 'profile adapter route retargeted',
    mutate: (fixture) => {
      fixture.profileAdapters[0].adapterTargetNodeId = 'alg2_m_terminal';
    },
    code: 'PROFILE_ADAPTER_ROUTE_MISMATCH',
  },
  {
    name: 'physical adapter route is not suppressed',
    mutate: (fixture) => {
      fixture.profileAdapters[4].physicalRouteSuppressed = false;
    },
    code: 'PROFILE_ADAPTER_ROUTE_MISMATCH',
  },
  {
    name: 'read-only delivery sink removed',
    mutate: (fixture) => {
      fixture.steplessInventories.readOnlyDeliverySinkNodeIds = [];
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_CONTENT_MISMATCH',
  },
  {
    name: 'terminal delivery audit omitted',
    mutate: (fixture) => {
      fixture.steplessInventories.terminalDeliverySinkNodeIds = [];
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_ARRAY_CONTENT_MISMATCH',
  },
  {
    name: 'client checkpoint writer enabled',
    mutate: (fixture) => {
      fixture.mStageCheckpointContract.clientMayWrite = true;
    },
    code: 'WAIT_CHECKPOINT_NOT_PERSISTED',
  },
  {
    name: 'checkpoint persistence no longer atomic',
    mutate: (fixture) => {
      fixture.mStageCheckpointContract.atomicServerTransactionMembers.pop();
    },
    code: 'WAIT_CHECKPOINT_NOT_PERSISTED',
  },
]) {
  test(`rejects semantic mutation: ${name}`, () => {
    assertErrorCode(() => validateMutatedAddendum(mutate), code);
  });
}

test('rejects a stale profile-definition digest before semantic acceptance', () => {
  assertErrorCode(
    () =>
      validateMutatedAddendum(
        (fixture) => {
          fixture.profileDefinition.retainedGreenfieldIds[0] = 'alg2_m_start';
        },
        { rehashProfile: false },
      ),
    'RUNTIME_AUTHORIZATION_PROFILE_DEFINITION_HASH_MISMATCH',
  );
});

test('rejects add/remove/reorder attacks for every closed source record', () => {
  const { records } = collectStructure(exactAddendum);

  for (const path of records) {
    const canonicalRecord = valueAtPath(exactAddendum, path);
    const firstKey = Object.keys(canonicalRecord)[0];
    const label = path.length === 0 ? 'addendum' : path.join('.');

    assertAnyAddendumError(
      () =>
        validateMutatedAddendum((fixture) => {
          valueAtPath(fixture, path).__UNAPPROVED_KEY__ = true;
        }),
      `${label}: unknown key`,
    );
    assertAnyAddendumError(
      () =>
        validateMutatedAddendum((fixture) => {
          delete valueAtPath(fixture, path)[firstKey];
        }),
      `${label}: missing key`,
    );
    assertAnyAddendumError(
      () =>
        validateMutatedAddendum((fixture) => {
          const record = valueAtPath(fixture, path);
          const firstValue = record[firstKey];
          delete record[firstKey];
          record[firstKey] = firstValue;
        }),
      `${label}: reordered key`,
    );
  }
});

test('rejects density, duplicate, and order attacks for every source array', () => {
  const { arrays } = collectStructure(exactAddendum);

  for (const path of arrays) {
    const canonicalArray = valueAtPath(exactAddendum, path);
    const label = path.join('.');

    assertAnyAddendumError(
      () =>
        validateMutatedAddendum((fixture) => {
          valueAtPath(fixture, path).push(null);
        }),
      `${label}: null member`,
    );
    if (canonicalArray.length === 0) {
      assertAnyAddendumError(
        () =>
          validateMutatedAddendum((fixture) => {
            valueAtPath(fixture, path).push('FOLLOW');
          }),
        `${label}: unauthorized dense member`,
      );
      continue;
    }
    assertAnyAddendumError(
      () =>
        validateMutatedAddendum((fixture) => {
          delete valueAtPath(fixture, path)[0];
        }),
      `${label}: sparse hole`,
    );
    assertAnyAddendumError(
      () =>
        validateMutatedAddendum((fixture) => {
          const array = valueAtPath(fixture, path);
          array.push(structuredClone(array[0]));
        }),
      `${label}: duplicate member`,
    );
    if (canonicalArray.length > 1) {
      assertAnyAddendumError(
        () =>
          validateMutatedAddendum((fixture) => {
            const array = valueAtPath(fixture, path);
            [array[0], array[1]] = [array[1], array[0]];
          }),
        `${label}: reordered members`,
      );
    }
  }
});

test('rejects mutation of every frozen source scalar', () => {
  const { leaves } = collectStructure(exactAddendum);

  for (const path of leaves) {
    const label = path.join('.');
    const rehashProfile = label !== 'profileDefinitionSha256';
    assertAnyAddendumError(
      () =>
        validateMutatedAddendum(
          (fixture) => {
            const parent = valueAtPath(fixture, path.slice(0, -1));
            const key = path.at(-1);
            parent[key] = mutatedPrimitive(parent[key]);
          },
          { rehashProfile },
        ),
      `${label}: mutated scalar`,
    );
  }
});

for (const { name, mutate, code } of [
  {
    name: 'wrong addendum digest',
    mutate: (freeze) => {
      freeze.addendum.sha256 = '0'.repeat(64);
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_HASH_MISMATCH',
  },
  {
    name: 'wrong dossier-freeze digest',
    mutate: (freeze) => {
      freeze.sources.dossierFreeze.sha256 = '0'.repeat(64);
    },
    code: 'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
  },
  {
    name: 'wrong graph-manifest digest',
    mutate: (freeze) => {
      freeze.sources.graphManifest.sha256 = '0'.repeat(64);
    },
    code: 'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
  },
  {
    name: 'wrong frozen profile-definition digest',
    mutate: (freeze) => {
      freeze.profileDefinitionSha256 = '0'.repeat(64);
    },
    code: 'RUNTIME_AUTHORIZATION_PROFILE_DEFINITION_HASH_MISMATCH',
  },
  {
    name: 'generated profile used as freeze input',
    mutate: (freeze) => {
      freeze.sources.generatedProfile = {
        path: 'docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json',
        sha256: '0'.repeat(64),
      };
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_KEYS_MISMATCH',
  },
  {
    name: 'source path escape',
    mutate: (freeze) => {
      freeze.sources.graphManifest.path =
        '../algorithm-v0.2-graph-manifest.json';
    },
    code: 'RUNTIME_AUTHORIZATION_ADDENDUM_VALUE_MISMATCH',
  },
]) {
  test(`rejects freeze attack: ${name}`, () => {
    assertErrorCode(() => verifyMutatedFreeze(mutate), code);
  });
}

test('rejects a symbolic-link addendum argument', () => {
  const fixtureDir = mkdtempSync(
    join(repoRoot, '.authorization-symlink-test-'),
  );
  const symlinkPath = join(fixtureDir, 'addendum.json');
  symlinkSync(addendumPath, symlinkPath);
  try {
    assertErrorCode(
      () =>
        verifyRuntimeAuthorizationAddendum(
          repoRoot,
          symlinkPath,
          addendumFreezePath,
        ),
      'RUNTIME_AUTHORIZATION_ADDENDUM_REFERENCE_MISMATCH',
    );
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test('rejects graph-scene bytes that differ from the dossier binding', () => {
  const fixtureRoot = mkdtempSync(
    join(repoRoot, '.authorization-scene-hash-test-'),
  );
  const frontierDir = join(fixtureRoot, 'docs/research/design-frontier');
  mkdirSync(frontierDir, { recursive: true });
  const fixtureDossierPath = join(
    frontierDir,
    'design-agent-v0.2-greenfield-no-context-freeze.json',
  );
  const fixtureManifestPath = join(
    frontierDir,
    'algorithm-v0.2-graph-manifest.json',
  );
  const fixtureScenePath = join(
    frontierDir,
    'frontier-design-agent-executable-algorithm-v0.2.excalidraw',
  );
  copyFileSync(dossierFreezePath, fixtureDossierPath);
  copyFileSync(
    join(
      repoRoot,
      'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json',
    ),
    fixtureManifestPath,
  );
  copyFileSync(
    join(
      repoRoot,
      'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw',
    ),
    fixtureScenePath,
  );
  const mutatedScene = JSON.parse(readFileSync(fixtureScenePath, 'utf8'));
  mutatedScene.unapproved = true;
  writeFileSync(fixtureScenePath, JSON.stringify(mutatedScene));

  try {
    assertErrorCode(
      () =>
        validateRuntimeAuthorizationAddendumSource(
          fixtureRoot,
          structuredClone(exactAddendum),
        ),
      'RUNTIME_AUTHORIZATION_SOURCE_HASH_MISMATCH',
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('CLI prints one success JSON line and no stderr', () => {
  const run = runVerifierCli([
    'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json',
    'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json',
  ]);

  assert.equal(run.status, 0);
  assert.equal(run.stderr, '');
  assert.deepEqual(JSON.parse(run.stdout), {
    ok: true,
    algorithmVersion: '2.0.0',
    profileId: 'GREENFIELD_NO_CONTEXT',
    authorizationSchemaVersion: 'runtime-authorization-v1',
    waitNodeCount: 4,
    profileAdapterCount: 5,
    runtimeIngressCount: 1,
    terminalAuthorityNodeId: 'alg2_m_terminal',
  });
  assert.equal(run.stdout.split('\n').length, 2);
});

for (const args of [[], ['only-one'], ['one', 'two', 'three']]) {
  test(`CLI rejects ${args.length} arguments without success JSON`, () => {
    const run = runVerifierCli(args);

    assert.notEqual(run.status, 0);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /usage:/);
  });
}
