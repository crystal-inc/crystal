import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  CatalogInvariantError,
  GREENFIELD_NO_CONTEXT_PROFILE,
  assertCatalogProjection,
  buildCatalog,
  buildFrozenCatalog,
  renderProfileJson,
  renderTypeScriptCatalog,
  writeFileIfChanged,
} from './build-algorithm-catalog.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const scenePath = join(
  repoRoot,
  'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw',
);
const manifestPath = join(
  repoRoot,
  'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json',
);
const profileOutputPath = join(
  repoRoot,
  'docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json',
);
const catalogOutputPath = join(
  repoRoot,
  '.private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts',
);

let frozenCatalog;

function catalog() {
  frozenCatalog ??= buildFrozenCatalog(repoRoot);
  return frozenCatalog;
}

function nodeById(id, source = catalog()) {
  return source.nodes.find((row) => row.id === id);
}

function edgeById(id, source = catalog()) {
  return source.edges.find((row) => row.id === id);
}

function mutableCatalog() {
  return structuredClone(catalog());
}

function assertProjectionFailure(mutated, code) {
  assert.throws(
    () => assertCatalogProjection(mutated, scenePath, manifestPath),
    (error) =>
      error instanceof CatalogInvariantError &&
      error.code === code &&
      error.message.includes(code),
  );
}

test('extracts every frozen physical node and edge exactly once in scene order', () => {
  const result = catalog();

  assert.equal(result.nodes.length, 1313);
  assert.equal(result.edges.length, 3253);
  assert.equal(new Set(result.nodes.map(({ id }) => id)).size, 1313);
  assert.equal(new Set(result.edges.map(({ id }) => id)).size, 3253);
  assert.deepEqual(
    result.nodes.slice(0, 5).map(({ id }) => id),
    [
      'alg2_zone_orchestrator',
      'alg2_zone_context',
      'alg2_zone_candidate',
      'alg2_zone_decision',
      'alg2_zone_contracts',
    ],
  );
  assert.deepEqual(
    result.edges.slice(0, 3).map(({ id, source, target, label }) => ({
      id,
      source,
      target,
      label,
    })),
    [
      {
        id: 'alg2_e_m_start_authorize',
        source: 'alg2_m_start',
        target: 'alg2_m_authorize',
        label: 'request',
      },
      {
        id: 'alg2_e_m_authorize_intent',
        source: 'alg2_m_authorize',
        target: 'alg2_m_intent',
        label: 'authorized',
      },
      {
        id: 'alg2_e_m_intent_call_a',
        source: 'alg2_m_intent',
        target: 'alg2_m_call_a',
        label: 'RunRequest',
      },
    ],
  );
});

test('uses only the frozen dossier hashes and manifest version', () => {
  assert.deepEqual(catalog().source, {
    freezeManifest:
      'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json',
    scene: {
      path: 'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw',
      sha256:
        'e9893b965d1617a7eef897552a2855cf0b8fe75d59fcdd2a526765b85e36e364',
    },
    manifest: {
      path: 'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json',
      sha256:
        '49e1afed4eeded3cf573e238d4284674db6a887dc4b0adc8041c7ba1b0aef1e7',
    },
    humanReadableCatalog: {
      path: 'docs/research/design-frontier/algorithm-v0.2-human-readable-node-catalog.md',
      sha256:
        '4ad144deaed4a6c562445f7745cb57e2cf6f4501430508c78610b2479d1fd6eb',
    },
  });
  assert.equal(catalog().version, '2.0.0');
  assert.equal(catalog().profileId, 'GREENFIELD_NO_CONTEXT');
});

test('rejects sparse holes in every closed profile array', () => {
  for (const field of [
    'retainedGreenfieldIds',
    'requestEvidenceIds',
    'disabledMachinePrefixes',
    'profileSettlementAdapterEdgeIds',
  ]) {
    const profile = structuredClone(GREENFIELD_NO_CONTEXT_PROFILE);
    if (profile[field].length === 0) profile[field] = new Array(1);
    else delete profile[field][Math.floor(profile[field].length / 2)];
    assert.ok(
      Array.from({ length: profile[field].length }, (_, index) => index).some(
        (index) => !Object.hasOwn(profile[field], index),
      ),
      field,
    );
    assert.throws(
      () =>
        assertCatalogProjection(catalog(), scenePath, manifestPath, profile),
      (error) =>
        error instanceof CatalogInvariantError &&
        error.code === 'PROFILE_CLASSIFICATION_MISMATCH' &&
        error.message.includes(field),
      field,
    );
  }
});

test('rejects hidden keys and custom prototypes in the closed profile', () => {
  for (const [label, mutate] of [
    [
      'symbol key',
      (profile) => {
        profile[Symbol('hiddenPolicy')] = 'IN_PROCESS';
      },
    ],
    [
      'non-enumerable key',
      (profile) => {
        Object.defineProperty(profile, 'hiddenFallback', {
          value: 'IN_PROCESS',
          enumerable: false,
        });
      },
    ],
    [
      'custom prototype',
      (profile) => {
        Object.setPrototypeOf(profile, { hiddenFallback: 'IN_PROCESS' });
      },
    ],
  ]) {
    const profile = structuredClone(GREENFIELD_NO_CONTEXT_PROFILE);
    mutate(profile);
    assert.throws(
      () =>
        assertCatalogProjection(catalog(), scenePath, manifestPath, profile),
      (error) =>
        error instanceof CatalogInvariantError &&
        error.code === 'CATALOG_SHAPE_INVALID',
      label,
    );
  }
});

test('rejects a custom prototype on a nested profile array before iteration', () => {
  for (const field of [
    'retainedGreenfieldIds',
    'requestEvidenceIds',
    'disabledMachinePrefixes',
    'profileSettlementAdapterEdgeIds',
  ]) {
    const profile = structuredClone(GREENFIELD_NO_CONTEXT_PROFILE);
    const customPrototype = Object.create(Array.prototype);
    let inheritedIteratorExecuted = false;
    Object.defineProperty(customPrototype, Symbol.iterator, {
      value() {
        inheritedIteratorExecuted = true;
        return Array.prototype[Symbol.iterator].call(this);
      },
    });
    Object.setPrototypeOf(profile[field], customPrototype);

    assert.throws(
      () =>
        assertCatalogProjection(catalog(), scenePath, manifestPath, profile),
      (error) =>
        error instanceof CatalogInvariantError &&
        error.code === 'CATALOG_SHAPE_INVALID',
      field,
    );
    assert.equal(inheritedIteratorExecuted, false, field);
  }
});

test('classifies every Module A row and disables only project-context rows', () => {
  const moduleA = catalog().nodes.filter(({ id }) => id.startsWith('alg2_a_'));
  assert.equal(moduleA.length, 115);
  assert.ok(
    moduleA.every(({ capabilityClass }) =>
      ['REQUEST_EVIDENCE', 'GREENFIELD_BOOTSTRAP', 'PROJECT_CONTEXT'].includes(
        capabilityClass,
      ),
    ),
  );
  assert.ok(
    moduleA.every(({ capabilityClass, disposition }) =>
      capabilityClass === 'PROJECT_CONTEXT'
        ? disposition === 'DISABLED_BY_PROFILE'
        : disposition === 'EXECUTABLE',
    ),
  );

  for (const id of [
    'alg2_a_n00',
    'alg2_a_n01',
    'alg2_a_n02',
    'alg2_a_input_policy_gate',
    'alg2_a_creative_classify',
    'alg2_a_reference_extract',
    'alg2_a_result_awaiting',
    'alg2_a_result_abstained',
    'alg2_a_result_blocked',
  ]) {
    assert.equal(nodeById(id).capabilityClass, 'REQUEST_EVIDENCE', id);
    assert.equal(nodeById(id).disposition, 'EXECUTABLE', id);
  }

  for (const id of [
    'alg2_a_no_existing_ds',
    'alg2_a_greenfield_seed',
    'alg2_a_result_gaps',
  ]) {
    assert.equal(nodeById(id).capabilityClass, 'GREENFIELD_BOOTSTRAP', id);
    assert.equal(nodeById(id).disposition, 'EXECUTABLE', id);
  }

  for (const id of [
    'alg2_a_n03',
    'alg2_a_n07',
    'alg2_a_n08',
    'alg2_a_n13',
    'alg2_a_n21',
    'alg2_a_n35',
    'alg2_a_design_debt',
    'alg2_a_result_ready',
  ]) {
    assert.equal(nodeById(id).capabilityClass, 'PROJECT_CONTEXT', id);
    assert.equal(nodeById(id).disposition, 'DISABLED_BY_PROFILE', id);
  }
});

test('keeps rollback executable and disables all MM, BRF, and BRR rows', () => {
  for (const prefix of ['alg2_mm_', 'alg2_brf_', 'alg2_brr_']) {
    const rows = catalog().nodes.filter(({ id }) => id.startsWith(prefix));
    assert.ok(rows.length > 0, prefix);
    assert.ok(
      rows.every(({ disposition }) => disposition === 'DISABLED_BY_PROFILE'),
      prefix,
    );
  }

  const rollback = catalog().nodes.filter(({ id }) =>
    id.startsWith('alg2_rb_'),
  );
  assert.equal(rollback.length, 179);
  assert.ok(rollback.every(({ disposition }) => disposition === 'EXECUTABLE'));

  const permittedDisabledClasses = new Set([
    'PROJECT_CONTEXT',
    'LONG_TERM_MEMORY',
    'DESIGN_CODE_BRIDGE',
    'FORWARD_DESIGN_CODE_BRIDGE',
    'REVERSE_DESIGN_CODE_BRIDGE',
  ]);
  assert.ok(
    catalog()
      .nodes.filter(({ disposition }) => disposition === 'DISABLED_BY_PROFILE')
      .every(({ capabilityClass }) =>
        permittedDisabledClasses.has(capabilityClass),
      ),
  );

  for (const prefix of ['alg2_m_mm_', 'alg2_m_brf_', 'alg2_m_brr_']) {
    const rows = catalog().nodes.filter(({ id }) => id.startsWith(prefix));
    assert.ok(rows.length > 0, prefix);
    assert.ok(
      rows.every(({ disposition }) => disposition === 'DISABLED_BY_PROFILE'),
      prefix,
    );
  }
  for (const id of [
    'alg2_m_task6_memory_receipt_freeze',
    'alg2_m_task6_memory_receipt_audit',
    'alg2_m_out_bridge',
  ]) {
    assert.equal(nodeById(id).disposition, 'DISABLED_BY_PROFILE', id);
  }
  for (const id of [
    'alg2_m_task6_final_outcome_freeze',
    'alg2_m_task6_pending_receipt_freeze',
    'alg2_m_rb_full_local_adapter',
  ]) {
    assert.equal(nodeById(id).disposition, 'EXECUTABLE', id);
  }
});

test('materializes physical edge dispositions without losing edge identity', () => {
  const adapterEdgeIds = new Set(
    catalog().profileAdapters.map(({ sourceEdgeId }) => sourceEdgeId),
  );
  for (const edge of catalog().edges) {
    const expected =
      (nodeById(edge.source).disposition === 'EXECUTABLE' &&
        nodeById(edge.target).disposition === 'EXECUTABLE') ||
      adapterEdgeIds.has(edge.id)
        ? 'EXECUTABLE'
        : 'DISABLED_BY_PROFILE';
    assert.equal(edge.disposition, expected, edge.id);
    if (adapterEdgeIds.has(edge.id)) {
      assert.equal(edge.profileRule, 'TYPED_PROFILE_SETTLEMENT_ADAPTER');
    }
  }

  assert.equal(
    catalog().edges.filter(({ disposition }) => disposition === 'EXECUTABLE')
      .length,
    1137,
  );
  assert.equal(
    catalog().edges.filter(
      ({ disposition }) => disposition === 'DISABLED_BY_PROFILE',
    ).length,
    2116,
  );

  assert.equal(edgeById('alg2_e_m_call_a_entry').disposition, 'EXECUTABLE');
  assert.equal(edgeById('alg2_e_a_no_ds_seed').disposition, 'EXECUTABLE');
  assert.equal(edgeById('alg2_e_a_return_gaps').disposition, 'EXECUTABLE');
  assert.equal(
    edgeById('alg2_e_context_ready_with_gaps').disposition,
    'EXECUTABLE',
  );
  assert.equal(
    edgeById('alg2_e_a_n07_formal').disposition,
    'DISABLED_BY_PROFILE',
  );
});

test('preserves physical decision guard order plus all loops and passive contracts', () => {
  assert.equal(catalog().decisions.length, 663);
  assert.equal(catalog().loops.length, 201);
  assert.equal(catalog().passiveContracts.length, 17);

  const contextGate = catalog().decisions.find(
    ({ id }) => id === 'alg2_m_context_gate',
  );
  assert.deepEqual(
    contextGate.guards.map(({ edgeId, label, target }) => ({
      edgeId,
      label,
      target,
    })),
    [
      {
        edgeId: 'alg2_e_context_ready',
        label: 'READY',
        target: 'alg2_m_call_b',
      },
      {
        edgeId: 'alg2_e_context_awaiting',
        label: 'AWAITING_CONTEXT_INPUT',
        target: 'alg2_m_resumable_a',
      },
      {
        edgeId: 'alg2_e_context_abstained',
        label: 'ABSTAINED',
        target: 'alg2_m_ctx_abstained',
      },
      {
        edgeId: 'alg2_e_context_blocked',
        label: 'BLOCKED',
        target: 'alg2_m_ctx_blocked',
      },
      {
        edgeId: 'alg2_e_context_ready_with_gaps',
        label: 'READY_WITH_GAPS',
        target: 'alg2_m_call_b',
      },
    ],
  );
});

test('rejects scene input that the real validator rejects', () => {
  const directory = mkdtempSync(join(tmpdir(), 'algorithm-catalog-invalid-'));
  const scene = JSON.parse(readFileSync(scenePath, 'utf8'));
  scene.elements = scene.elements.filter(
    ({ id }) => id !== 'alg2_m_terminal' && id !== 'alg2_t_m_terminal',
  );
  const invalidScenePath = join(directory, 'invalid.excalidraw');
  writeFileSync(invalidScenePath, `${JSON.stringify(scene)}\n`);

  assert.throws(
    () =>
      buildCatalog(
        invalidScenePath,
        manifestPath,
        GREENFIELD_NO_CONTEXT_PROFILE,
      ),
    (error) =>
      error instanceof CatalogInvariantError &&
      error.code === 'ALGORITHM_VALIDATION_FAILED',
  );
});

test('names deletion, duplication, retarget, relabel, and reclassification drift', () => {
  const deleted = mutableCatalog();
  deleted.nodes.splice(12, 1);
  assertProjectionFailure(deleted, 'NODE_COUNT_MISMATCH');

  const duplicated = mutableCatalog();
  duplicated.nodes.push(structuredClone(duplicated.nodes[12]));
  assertProjectionFailure(duplicated, 'DUPLICATE_NODE_ID');

  const retargeted = mutableCatalog();
  retargeted.edges[0].target = 'alg2_m_intent';
  assertProjectionFailure(retargeted, 'EDGE_TARGET_MISMATCH');

  const relabeled = mutableCatalog();
  relabeled.nodes[0].label = 'mutated label';
  assertProjectionFailure(relabeled, 'NODE_LABEL_MISMATCH');

  const reclassified = mutableCatalog();
  nodeById('alg2_a_n00', reclassified).capabilityClass = 'PROJECT_CONTEXT';
  assertProjectionFailure(reclassified, 'NODE_CAPABILITY_CLASS_MISMATCH');
});

test('materializes a total closed runtime authorization in physical node order', () => {
  const result = catalog();

  assert.equal(result.nodes.length, 1313);
  assert.equal(new Set(result.nodes.map(({ id }) => id)).size, 1313);
  assert.equal(
    result.nodes.filter(
      ({ authorizationKind }) => authorizationKind === 'WAIT_ONLY',
    ).length,
    4,
  );
  assert.equal(
    result.nodes.filter(
      ({ authorizationKind }) => authorizationKind === 'M_TERMINAL_ONLY',
    ).length,
    1,
  );
  assert.deepEqual(
    result.nodes
      .filter(({ authorizationKind }) => authorizationKind === 'WAIT_ONLY')
      .map(({ id }) => id),
    [
      'alg2_m_resumable_intent',
      'alg2_m_resumable_b',
      'alg2_m_resumable_c',
      'alg2_m_resumable_a',
    ],
  );
  assert.deepEqual(nodeById('alg2_rb_paused_delivery').allowedResultKinds, []);
  assert.equal(
    nodeById('alg2_rb_paused_delivery').authorizationKind,
    'STEPLESS',
  );
  assert.equal(result.terminalAuthorityNodeId, 'alg2_m_terminal');
  assert.equal(result.terminalAuthorityModule, 'M');
  assert.ok(
    result.nodes.every(
      ({ authorizationKind, allowedResultKinds }) =>
        authorizationKind !== 'WAIT_ONLY' ||
        (allowedResultKinds.length === 1 && allowedResultKinds[0] === 'WAIT'),
    ),
  );
  assert.ok(
    result.nodes.every(
      ({ allowedResultKinds }) =>
        !(
          allowedResultKinds.includes('FOLLOW') &&
          allowedResultKinds.includes('WAIT')
        ),
    ),
  );
  assert.deepEqual(
    Object.fromEntries(
      [
        ...new Set(
          result.nodes.map(({ authorizationKind }) => authorizationKind),
        ),
      ]
        .sort()
        .map((kind) => [
          kind,
          result.nodes.filter(
            ({ authorizationKind }) => authorizationKind === kind,
          ).length,
        ]),
    ),
    {
      FOLLOW_ONLY: 462,
      M_TERMINAL_ONLY: 1,
      STEPLESS: 846,
      WAIT_ONLY: 4,
    },
  );
  assert.deepEqual(
    Object.fromEntries(
      result.resultAuthorization.steplessReasonOrder.map((reason) => [
        reason,
        result.nodes.filter(({ steplessReason }) => steplessReason === reason)
          .length,
      ]),
    ),
    {
      DISABLED_BY_PROFILE: 821,
      PASSIVE_CONTRACT: 17,
      READ_ONLY_DELIVERY_SINK: 1,
      TERMINAL_DELIVERY_SINK: 1,
      OBSERVATION_SINK: 6,
    },
  );
  assert.equal(
    nodeById('alg2_m_task6_pending_receipt_audit').steplessReason,
    'TERMINAL_DELIVERY_SINK',
  );
  for (const id of [
    'alg2_rb_awaiting_selection',
    'alg2_rb_awaiting_c_preview',
    'alg2_rb_awaiting_postcommit_compensation_reauthorization',
  ]) {
    assert.equal(nodeById(id).authorizationKind, 'FOLLOW_ONLY', id);
  }
});

test('does not accept an unverified authorization bundle through the public builder', () => {
  const addendum = JSON.parse(
    readFileSync(
      join(
        repoRoot,
        'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json',
      ),
      'utf8',
    ),
  );
  addendum.resultAuthorization.authorizationKinds
    .find(({ kind }) => kind === 'FOLLOW_ONLY')
    .allowedResultKinds.push('WAIT');
  const built = buildCatalog(
    scenePath,
    manifestPath,
    GREENFIELD_NO_CONTEXT_PROFILE,
    { unverifiedDossierSource: true },
    { addendum, source: { unverifiedAuthorizationSource: true } },
  );

  assert.deepEqual(nodeById('alg2_m_start', built).allowedResultKinds, [
    'FOLLOW',
  ]);
  assert.equal(built.source, null);
  assert.deepEqual(built.authorizationSource, catalog().authorizationSource);
});

test('materializes five profile adapters and one nonphysical runtime ingress', () => {
  const result = catalog();

  assert.deepEqual(
    result.profileAdapters.map(({ adapterId }) => adapterId),
    [
      'alg2_profile_a_policy_allowed_to_request_evidence',
      'alg2_profile_a_policy_partial_to_request_evidence',
      'alg2_profile_a_creative_evidence_to_no_existing_ds',
      'alg2_profile_a_greenfield_seed_to_ready_with_gaps',
      'alg2_profile_m_needs_context_terminal',
    ],
  );
  assert.ok(
    result.profileAdapters.every(
      ({ suppressesPhysicalRoute }) => suppressesPhysicalRoute === true,
    ),
  );
  assert.deepEqual(
    result.runtimeIngressBindings.map(({ bindingId }) => bindingId),
    ['alg2_runtime_m_intent_awaiting_clarification'],
  );
  assert.equal(result.runtimeIngressBindings[0].physicalEdge, false);
  assert.equal(result.edges.length, 3253);
  assert.deepEqual(result.authorizationSource, {
    freezeManifest:
      'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json',
    addendum: {
      path: 'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json',
      sha256:
        'dce9db1abf4b2844a1eaa4d2ba61248a1c7fe9b4b6560f9a3cf7d0b916e2b5d6',
    },
    authorizationSchemaVersion: 'runtime-authorization-v1',
    profileDefinitionSha256:
      '34960f917cdf7e871e759c0a9704674d5cc8af8933bbe6073b94b1da9f7ae46f',
  });
  for (const adapter of result.profileAdapters) {
    const physical = edgeById(adapter.sourceEdgeId);
    assert.equal(physical.source, adapter.sourceNodeId);
    assert.equal(physical.target, adapter.replacedPhysicalTargetNodeId);
    assert.equal(physical.label, adapter.sourceGuard);
    assert.equal(
      nodeById(adapter.adapterTargetNodeId).disposition,
      'EXECUTABLE',
    );
  }
  assert.equal(edgeById('alg2_e_context_awaiting').disposition, 'EXECUTABLE');
});

test('rejects every mutable authorization column and protected policy root', () => {
  for (const [id, field, value, code] of [
    [
      'alg2_m_start',
      'authorizationKind',
      'WAIT_ONLY',
      'NODE_AUTHORIZATION_KIND_MISMATCH',
    ],
    [
      'alg2_m_start',
      'allowedResultKinds',
      ['WAIT'],
      'NODE_ALLOWED_RESULT_KINDS_MISMATCH',
    ],
    [
      'alg2_m_resumable_b',
      'waitContractId',
      'M_CONTEXT_WAIT_V1',
      'NODE_WAIT_CONTRACT_ID_MISMATCH',
    ],
    [
      'alg2_rb_paused_delivery',
      'steplessReason',
      'OBSERVATION_SINK',
      'NODE_STEPLESS_REASON_MISMATCH',
    ],
    [
      'alg2_m_terminal',
      'terminalOwnerModule',
      null,
      'NODE_TERMINAL_OWNER_MISMATCH',
    ],
  ]) {
    const mutated = mutableCatalog();
    nodeById(id, mutated)[field] = value;
    assertProjectionFailure(mutated, code);
  }

  for (const [mutate, code] of [
    [
      (value) => {
        value.authorizationSource.addendum.sha256 = '0'.repeat(64);
      },
      'AUTHORIZATION_SOURCE_MISMATCH',
    ],
    [
      (value) => {
        value.terminalAuthorityNodeId = 'alg2_m_start';
      },
      'TERMINAL_AUTHORITY_MISMATCH',
    ],
    [
      (value) => {
        value.resultAuthorization.resultKindOrder.reverse();
      },
      'RESULT_AUTHORIZATION_MISMATCH',
    ],
    [
      (value) => {
        value.mStageCheckpointContract.modelMayWrite = true;
      },
      'M_STAGE_CHECKPOINT_CONTRACT_MISMATCH',
    ],
  ]) {
    const mutated = mutableCatalog();
    mutate(mutated);
    assertProjectionFailure(mutated, code);
  }
});

test('rejects sparse or extended generated arrays before projection or rendering', () => {
  const sparseRoot = mutableCatalog();
  delete sparseRoot.nodes[10];
  assertProjectionFailure(sparseRoot, 'CATALOG_SHAPE_INVALID');

  const sparseKinds = mutableCatalog();
  const follow = nodeById('alg2_m_start', sparseKinds).allowedResultKinds;
  delete follow[0];
  assertProjectionFailure(sparseKinds, 'CATALOG_SHAPE_INVALID');

  const extended = mutableCatalog();
  extended.profileAdapters.extra = true;
  assertProjectionFailure(extended, 'CATALOG_SHAPE_INVALID');

  const symbolBearing = mutableCatalog();
  symbolBearing.waitContracts[0][Symbol('hidden')] = true;
  assertProjectionFailure(symbolBearing, 'CATALOG_SHAPE_INVALID');
  assert.throws(
    () => renderTypeScriptCatalog(symbolBearing),
    (error) =>
      error instanceof CatalogInvariantError &&
      error.code === 'CATALOG_SHAPE_INVALID',
  );

  const nonArrayWaitContracts = mutableCatalog();
  nonArrayWaitContracts.waitContracts = {};
  assertProjectionFailure(nonArrayWaitContracts, 'CATALOG_SHAPE_INVALID');

  const invalidWaitContractRow = mutableCatalog();
  invalidWaitContractRow.waitContracts[0] = null;
  assertProjectionFailure(invalidWaitContractRow, 'CATALOG_SHAPE_INVALID');

  const extendedNode = mutableCatalog();
  extendedNode.nodes[0].unexpectedAuthorizationField = 'accepted';
  assertProjectionFailure(extendedNode, 'NODE_KEYS_MISMATCH');
});

test('rejects every non-JSON scalar before JSON or TypeScript rendering', () => {
  for (const [label, scalar] of [
    ['undefined', undefined],
    ['bigint', 1n],
    ['symbol', Symbol('value')],
    ['function', () => true],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['negative Infinity', Number.NEGATIVE_INFINITY],
  ]) {
    for (const render of [renderProfileJson, renderTypeScriptCatalog]) {
      assert.throws(
        () => render({ scalar }),
        (error) =>
          error instanceof CatalogInvariantError &&
          error.code === 'CATALOG_SHAPE_INVALID',
        `${label}/${render.name}`,
      );
    }
  }

  const mutated = mutableCatalog();
  mutated.nodes[0].label = undefined;
  assertProjectionFailure(mutated, 'CATALOG_SHAPE_INVALID');
});

test('rejects a custom array prototype before inherited renderer methods run', () => {
  const values = ['safe'];
  const customPrototype = Object.create(Array.prototype);
  let inheritedMapExecuted = false;
  Object.defineProperty(customPrototype, 'map', {
    value(callback) {
      inheritedMapExecuted = true;
      return Array.prototype.map.call(this, callback);
    },
  });
  Object.setPrototypeOf(values, customPrototype);

  assert.throws(
    () => renderTypeScriptCatalog({ values }),
    (error) =>
      error instanceof CatalogInvariantError &&
      error.code === 'CATALOG_SHAPE_INVALID',
  );
  assert.equal(inheritedMapExecuted, false);
});

test('rejects adapter, runtime-ingress, and wait-oracle drift with named errors', () => {
  for (const [field, value, code] of [
    ['sourceGuard', 'mutated', 'PROFILE_ADAPTER_GUARD_MISMATCH'],
    ['adapterTargetNodeId', 'alg2_m_start', 'PROFILE_ADAPTER_TARGET_MISMATCH'],
    ['suppressesPhysicalRoute', false, 'PROFILE_ADAPTER_SUPPRESSION_MISMATCH'],
  ]) {
    const mutated = mutableCatalog();
    mutated.profileAdapters[0][field] = value;
    assertProjectionFailure(mutated, code);
  }

  const duplicateAdapter = mutableCatalog();
  duplicateAdapter.profileAdapters[1].adapterId =
    duplicateAdapter.profileAdapters[0].adapterId;
  assertProjectionFailure(duplicateAdapter, 'PROFILE_ADAPTER_ID_DUPLICATE');

  const physicalIngress = mutableCatalog();
  physicalIngress.runtimeIngressBindings[0].physicalEdge = true;
  assertProjectionFailure(
    physicalIngress,
    'RUNTIME_INGRESS_PHYSICAL_FLAG_MISMATCH',
  );

  const collidingIngress = mutableCatalog();
  collidingIngress.runtimeIngressBindings[0].bindingId =
    collidingIngress.edges[0].id;
  assertProjectionFailure(
    collidingIngress,
    'RUNTIME_INGRESS_PHYSICAL_EDGE_COLLISION',
  );

  const mutatedMWait = mutableCatalog();
  mutatedMWait.waitContracts[0].origins[0].requiredStatus = 'PAUSED';
  assertProjectionFailure(mutatedMWait, 'WAIT_CONTRACTS_MISMATCH');

  const mutatedTask7Join = mutableCatalog();
  mutatedTask7Join.waitContracts
    .find(({ contractKind }) => contractKind === 'TASK7_ORACLE_JOIN')
    .oracleJoinPaths.pop();
  assertProjectionFailure(
    mutatedTask7Join,
    'TASK7_WAIT_CONTRACT_JOIN_MISMATCH',
  );
});

test('writes by atomic replacement only when bytes differ', () => {
  const directory = mkdtempSync(join(tmpdir(), 'algorithm-catalog-write-'));
  const target = join(directory, 'artifact.txt');

  assert.deepEqual(writeFileIfChanged(target, 'first\n'), {
    changed: true,
    bytes: 6,
  });
  const initial = statSync(target);
  assert.deepEqual(writeFileIfChanged(target, 'first\n'), {
    changed: false,
    bytes: 6,
  });
  const unchanged = statSync(target);
  assert.equal(unchanged.ino, initial.ino);
  assert.equal(unchanged.mtimeMs, initial.mtimeMs);

  assert.deepEqual(writeFileIfChanged(target, 'second\n'), {
    changed: true,
    bytes: 7,
  });
  assert.equal(readFileSync(target, 'utf8'), 'second\n');
});

test('renders malicious object keys as inert quoted data', async () => {
  const maliciousKey =
    "['safe']: ((globalThis as any).__algorithmCatalogKeyExecuted = true), ['payload']";
  const nested = { ordinary: 'ordinary-sentinel' };
  Object.defineProperty(nested, '__proto__', {
    value: 'own-prototype-sentinel',
    enumerable: true,
  });
  const source = renderTypeScriptCatalog({
    safeKey: 'safe-sentinel',
    [maliciousKey]: 'sentinel',
    nested,
  });
  const formatting = spawnSync(
    'pnpm',
    [
      'exec',
      'prettier',
      '--config',
      join(repoRoot, '.prettierrc'),
      '--parser',
      'typescript',
    ],
    { cwd: repoRoot, encoding: 'utf8', input: source },
  );
  assert.equal(formatting.status, 0, formatting.stderr || formatting.stdout);
  assert.equal(formatting.stdout, source);

  const directory = mkdtempSync(join(tmpdir(), 'algorithm-catalog-key-'));
  const sourcePath = join(directory, 'malicious-catalog.ts');
  const outputDirectory = join(directory, 'compiled');
  writeFileSync(sourcePath, source);

  const compilation = spawnSync(
    'pnpm',
    [
      '--filter=server',
      'exec',
      'tsc',
      '--outDir',
      outputDirectory,
      '--skipLibCheck',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      sourcePath,
    ],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  assert.equal(compilation.status, 0, compilation.stderr || compilation.stdout);

  delete globalThis.__algorithmCatalogKeyExecuted;
  const generated = await import(
    pathToFileURL(join(outputDirectory, 'malicious-catalog.js')).href
  );
  assert.equal(globalThis.__algorithmCatalogKeyExecuted, undefined);
  assert.equal(generated.ALGORITHM_V0_2_CATALOG.safeKey, 'safe-sentinel');
  assert.equal(generated.ALGORITHM_V0_2_CATALOG[maliciousKey], 'sentinel');
  assert.equal(
    generated.ALGORITHM_V0_2_CATALOG.nested.__proto__,
    'own-prototype-sentinel',
  );
  assert.equal(
    Object.getPrototypeOf(generated.ALGORITHM_V0_2_CATALOG.nested),
    Object.prototype,
  );
  assert.ok(
    Object.hasOwn(generated.ALGORITHM_V0_2_CATALOG.nested, '__proto__'),
  );
  assert.deepEqual(Reflect.ownKeys(generated.ALGORITHM_V0_2_CATALOG), [
    'safeKey',
    maliciousKey,
    'nested',
  ]);
});

test('committed generated artifacts are byte-identical to fresh rendering', () => {
  assert.equal(
    readFileSync(profileOutputPath, 'utf8'),
    renderProfileJson(catalog()),
  );
  assert.equal(
    readFileSync(catalogOutputPath, 'utf8'),
    renderTypeScriptCatalog(catalog()),
  );
});

test('renders the frozen catalog through exact bounded literal chunks', () => {
  const source = renderTypeScriptCatalog(catalog());

  assert.match(source, /const ALGORITHM_CATALOG_NODE_CHUNK_0 =/);
  assert.match(source, /const ALGORITHM_CATALOG_EDGE_CHUNK_0 =/);
  assert.match(source, /type AlgorithmCatalogNodeV1 =/);
  assert.match(source, /type AlgorithmCatalogEdgeV1 =/);
  assert.match(source, /type AlgorithmCatalogNodesV1 = readonly \[/);
  assert.match(source, /type AlgorithmCatalogEdgesV1 = readonly \[/);
  assert.match(source, /const ALGORITHM_CATALOG_NODES: AlgorithmCatalogNodesV1/);
  assert.match(source, /const ALGORITHM_CATALOG_EDGES: AlgorithmCatalogEdgesV1/);
  assert.doesNotMatch(source, /readonly AlgorithmCatalogNodeV1\[\]/);
  assert.doesNotMatch(source, /readonly AlgorithmCatalogEdgeV1\[\]/);
  assert.doesNotMatch(source, /@ts-ignore/);
});
