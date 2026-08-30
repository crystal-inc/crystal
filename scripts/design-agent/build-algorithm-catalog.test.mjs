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
  for (const edge of catalog().edges) {
    const expected =
      nodeById(edge.source).disposition === 'EXECUTABLE' &&
      nodeById(edge.target).disposition === 'EXECUTABLE'
        ? 'EXECUTABLE'
        : 'DISABLED_BY_PROFILE';
    assert.equal(edge.disposition, expected, edge.id);
  }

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
  const source = renderTypeScriptCatalog({
    safeKey: 'safe-sentinel',
    [maliciousKey]: 'sentinel',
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
  assert.deepEqual(Reflect.ownKeys(generated.ALGORITHM_V0_2_CATALOG), [
    'safeKey',
    maliciousKey,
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
