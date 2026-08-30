import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import {
  buildGraph,
  readScene,
} from '../../docs/research/design-frontier/validate-algorithm-v0.2.implementation.mjs';
import { run as validateAlgorithm } from '../../docs/research/design-frontier/validate-algorithm-v0.2.runner.mjs';
import { verifyFreeze } from './verify-freeze.mjs';

const FROZEN_NODE_COUNT = 1313;
const FROZEN_EDGE_COUNT = 3253;
const FREEZE_RELATIVE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json';
const SCENE_RELATIVE_PATH =
  'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw';
const MANIFEST_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json';
const HUMAN_CATALOG_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-human-readable-node-catalog.md';
const PROFILE_OUTPUT_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json';
const TYPESCRIPT_OUTPUT_RELATIVE_PATH =
  '.private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts';

const RETAINED_GREENFIELD_IDS = [
  'alg2_m_call_a',
  'alg2_a_no_existing_ds',
  'alg2_a_greenfield_seed',
  'alg2_a_result_gaps',
  'alg2_m_context_gate',
  'alg2_m_call_b',
];

const REQUEST_EVIDENCE_IDS = [
  'alg2_a_n00',
  'alg2_a_n01',
  'alg2_a_n02',
  'alg2_a_input_partial_redaction',
  'alg2_a_input_policy_error',
  'alg2_a_input_policy_gate',
  'alg2_a_creative_classify',
  'alg2_a_creative_scope',
  'alg2_a_taste_modalities',
  'alg2_a_pre_reference_direction',
  'alg2_a_near_refs',
  'alg2_a_far_refs',
  'alg2_a_reference_extract',
  'alg2_a_similarity_gate',
  'alg2_a_ref_narrow',
  'alg2_a_ref_transform',
  'alg2_a_ref_remove',
  'alg2_a_ref_review',
  'alg2_a_transform_log',
  'alg2_a_creative_evidence',
  'alg2_a_result_awaiting',
  'alg2_a_result_abstained',
  'alg2_a_result_blocked',
  'alg2_a_outcome_await_bus',
  'alg2_a_outcome_abstain_bus',
  'alg2_a_outcome_block_bus',
];

const DISABLED_MACHINE_PREFIXES = ['alg2_mm_', 'alg2_brf_', 'alg2_brr_'];
const INHERITED_MEMORY_IDS = new Set([
  'alg2_m_task6_memory_receipt_freeze',
  'alg2_m_task6_memory_receipt_audit',
]);
const INHERITED_DESIGN_CODE_BRIDGE_IDS = new Set(['alg2_m_out_bridge']);
const PROFILE_KEYS = [
  'id',
  'retainedGreenfieldIds',
  'requestEvidenceIds',
  'disabledMachinePrefixes',
  'profileSettlementAdapterEdgeIds',
];
const DISABLED_CAPABILITY_CLASSES = new Set([
  'PROJECT_CONTEXT',
  'LONG_TERM_MEMORY',
  'DESIGN_CODE_BRIDGE',
  'FORWARD_DESIGN_CODE_BRIDGE',
  'REVERSE_DESIGN_CODE_BRIDGE',
]);
const CAPABILITY_PRIORITY = [
  'PROJECT_CONTEXT',
  'LONG_TERM_MEMORY',
  'DESIGN_CODE_BRIDGE',
  'FORWARD_DESIGN_CODE_BRIDGE',
  'REVERSE_DESIGN_CODE_BRIDGE',
  'GREENFIELD_BOOTSTRAP',
  'REQUEST_EVIDENCE',
  'ROLLBACK',
  'CORE',
];

export const GREENFIELD_NO_CONTEXT_PROFILE = Object.freeze({
  id: 'GREENFIELD_NO_CONTEXT',
  retainedGreenfieldIds: Object.freeze([...RETAINED_GREENFIELD_IDS]),
  requestEvidenceIds: Object.freeze([...REQUEST_EVIDENCE_IDS]),
  disabledMachinePrefixes: Object.freeze([...DISABLED_MACHINE_PREFIXES]),
  profileSettlementAdapterEdgeIds: Object.freeze([]),
});

export class CatalogInvariantError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'CatalogInvariantError';
    this.code = code;
  }
}

function fail(code, detail) {
  throw new CatalogInvariantError(code, detail);
}

function readJson(path, label) {
  let bytes;
  try {
    bytes = readFileSync(path, 'utf8');
  } catch (error) {
    fail('CATALOG_INPUT_IO_FAILURE', `${label}: ${error.message}`);
  }
  try {
    return JSON.parse(bytes);
  } catch (error) {
    fail('CATALOG_INPUT_JSON_INVALID', `${label}: ${error.message}`);
  }
}

function sameArray(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  const expectedOwnKeys = [
    ...expected.map((_, index) => String(index)),
    'length',
  ];
  const actualOwnKeys = Reflect.ownKeys(actual);
  return (
    actualOwnKeys.length === expectedOwnKeys.length &&
    expectedOwnKeys.every(
      (key, index) =>
        actualOwnKeys[index] === key &&
        (key === 'length' || actual[Number(key)] === expected[Number(key)]),
    )
  );
}

function normalizeProfile(profileSource) {
  if (!profileSource || typeof profileSource !== 'object') {
    fail('PROFILE_SOURCE_INVALID', 'expected an object');
  }
  const keys = Object.keys(profileSource).sort();
  const expectedKeys = [...PROFILE_KEYS].sort();
  if (!sameArray(keys, expectedKeys)) {
    fail(
      'PROFILE_SOURCE_KEYS_MISMATCH',
      `${keys.join(',')}/${expectedKeys.join(',')}`,
    );
  }
  if (profileSource.id !== 'GREENFIELD_NO_CONTEXT') {
    fail('PROFILE_ID_MISMATCH', String(profileSource.id));
  }
  for (const [field, expected] of [
    ['retainedGreenfieldIds', RETAINED_GREENFIELD_IDS],
    ['requestEvidenceIds', REQUEST_EVIDENCE_IDS],
    ['disabledMachinePrefixes', DISABLED_MACHINE_PREFIXES],
    ['profileSettlementAdapterEdgeIds', []],
  ]) {
    if (!sameArray(profileSource[field], expected)) {
      fail('PROFILE_CLASSIFICATION_MISMATCH', field);
    }
  }
  return {
    id: profileSource.id,
    retainedGreenfieldIds: new Set(profileSource.retainedGreenfieldIds),
    requestEvidenceIds: new Set(profileSource.requestEvidenceIds),
    disabledMachinePrefixes: [...profileSource.disabledMachinePrefixes],
    profileSettlementAdapterEdgeIds: new Set(
      profileSource.profileSettlementAdapterEdgeIds,
    ),
  };
}

function capabilityForNode(id, profile) {
  if (id.startsWith('alg2_a_')) {
    if (profile.requestEvidenceIds.has(id)) return 'REQUEST_EVIDENCE';
    if (profile.retainedGreenfieldIds.has(id)) return 'GREENFIELD_BOOTSTRAP';
    return 'PROJECT_CONTEXT';
  }
  if (
    id.startsWith('alg2_mm_') ||
    id.startsWith('alg2_m_mm_') ||
    INHERITED_MEMORY_IDS.has(id)
  ) {
    return 'LONG_TERM_MEMORY';
  }
  if (INHERITED_DESIGN_CODE_BRIDGE_IDS.has(id)) {
    return 'DESIGN_CODE_BRIDGE';
  }
  if (id.startsWith('alg2_brf_') || id.startsWith('alg2_m_brf_')) {
    return 'FORWARD_DESIGN_CODE_BRIDGE';
  }
  if (id.startsWith('alg2_brr_') || id.startsWith('alg2_m_brr_')) {
    return 'REVERSE_DESIGN_CODE_BRIDGE';
  }
  if (id.startsWith('alg2_rb_')) return 'ROLLBACK';
  return 'CORE';
}

function dispositionForCapability(capabilityClass) {
  return DISABLED_CAPABILITY_CLASSES.has(capabilityClass)
    ? 'DISABLED_BY_PROFILE'
    : 'EXECUTABLE';
}

function profileRuleForCapability(capabilityClass) {
  return {
    CORE: 'CORE_EXECUTABLE',
    REQUEST_EVIDENCE: 'REQUEST_EVIDENCE_EXECUTABLE',
    GREENFIELD_BOOTSTRAP: 'GREENFIELD_BOOTSTRAP_EXECUTABLE',
    PROJECT_CONTEXT: 'PROJECT_CONTEXT_DISABLED',
    LONG_TERM_MEMORY: 'LONG_TERM_MEMORY_DISABLED',
    DESIGN_CODE_BRIDGE: 'DESIGN_CODE_BRIDGE_DISABLED',
    FORWARD_DESIGN_CODE_BRIDGE: 'FORWARD_DESIGN_CODE_BRIDGE_DISABLED',
    REVERSE_DESIGN_CODE_BRIDGE: 'REVERSE_DESIGN_CODE_BRIDGE_DISABLED',
    ROLLBACK: 'ROLLBACK_EXECUTABLE',
  }[capabilityClass];
}

function edgeCapability(sourceClass, targetClass) {
  return CAPABILITY_PRIORITY.find(
    (capabilityClass) =>
      capabilityClass === sourceClass || capabilityClass === targetClass,
  );
}

function materializeNodes(graph, profile) {
  return [...graph.nodes.entries()].map(([id, node], order) => {
    const capabilityClass = capabilityForNode(id, profile);
    return {
      order,
      id,
      label: node.label,
      capabilityClass,
      disposition: dispositionForCapability(capabilityClass),
      profileRule: profileRuleForCapability(capabilityClass),
    };
  });
}

function materializeEdges(graph, nodeById, profile) {
  return graph.edges.map((edge, order) => {
    const source = nodeById.get(edge.from);
    const target = nodeById.get(edge.to);
    if (!source || !target) {
      fail('EDGE_ENDPOINT_MISSING', `${edge.id}:${edge.from}->${edge.to}`);
    }
    const adapter = profile.profileSettlementAdapterEdgeIds.has(edge.id);
    const endpointsExecutable =
      source.disposition === 'EXECUTABLE' &&
      target.disposition === 'EXECUTABLE';
    const disposition =
      endpointsExecutable || adapter ? 'EXECUTABLE' : 'DISABLED_BY_PROFILE';
    const capabilityClass = edgeCapability(
      source.capabilityClass,
      target.capabilityClass,
    );
    return {
      order,
      id: edge.id,
      source: edge.from,
      target: edge.to,
      label: edge.guard,
      capabilityClass,
      disposition,
      profileRule: adapter
        ? 'TYPED_PROFILE_SETTLEMENT_ADAPTER'
        : endpointsExecutable
          ? 'ENDPOINTS_EXECUTABLE'
          : `TOUCHES_DISABLED_${capabilityClass}`,
    };
  });
}

function materializeDecisions(manifest, nodeRows, edgeRows, nodeOrder) {
  const edgesBySource = new Map();
  for (const edge of edgeRows) {
    if (!edgesBySource.has(edge.source)) edgesBySource.set(edge.source, []);
    edgesBySource.get(edge.source).push(edge);
  }
  const rows = manifest.decisions.map((decision) => {
    const node = nodeRows.get(decision.id);
    if (!node) fail('DECISION_NODE_MISSING', decision.id);
    return {
      order: nodeOrder.get(decision.id),
      id: decision.id,
      capabilityClass: node.capabilityClass,
      disposition: node.disposition,
      profileRule: node.profileRule,
      declaredGuards: [...decision.guards],
      guards: (edgesBySource.get(decision.id) ?? []).map((edge) => ({
        edgeId: edge.id,
        label: edge.label,
        target: edge.target,
        disposition: edge.disposition,
      })),
    };
  });
  rows.sort((left, right) => left.order - right.order);
  return rows;
}

function loopCapability(loop, nodeRows) {
  const capabilities = [loop.from, loop.to, loop.exhaustedTarget]
    .map((id) => nodeRows.get(id)?.capabilityClass)
    .filter(Boolean);
  return (
    CAPABILITY_PRIORITY.find((candidate) => capabilities.includes(candidate)) ??
    'CORE'
  );
}

function materializeLoops(manifest, nodeRows) {
  return manifest.loops.map((loop, order) => {
    const capabilityClass = loopCapability(loop, nodeRows);
    return {
      order,
      ...loop,
      capabilityClass,
      disposition: dispositionForCapability(capabilityClass),
      profileRule: profileRuleForCapability(capabilityClass),
    };
  });
}

function materializePassiveContracts(manifest, nodeRows, nodeOrder) {
  return manifest.passiveDeadEnds
    .map((id) => {
      const node = nodeRows.get(id);
      if (!node) fail('PASSIVE_CONTRACT_NODE_MISSING', id);
      return {
        order: nodeOrder.get(id),
        id,
        label: node.label,
        capabilityClass: node.capabilityClass,
        disposition: node.disposition,
        profileRule: node.profileRule,
      };
    })
    .sort((left, right) => left.order - right.order);
}

function materializeCatalog(graph, manifest, profileSource, source) {
  const profile = normalizeProfile(profileSource);
  if (graph.nodes.size !== FROZEN_NODE_COUNT) {
    fail('NODE_COUNT_MISMATCH', `${graph.nodes.size}/${FROZEN_NODE_COUNT}`);
  }
  if (graph.edges.length !== FROZEN_EDGE_COUNT) {
    fail('EDGE_COUNT_MISMATCH', `${graph.edges.length}/${FROZEN_EDGE_COUNT}`);
  }
  if (manifest.version !== '2.0.0') {
    fail('ALGORITHM_VERSION_MISMATCH', String(manifest.version));
  }

  const nodes = materializeNodes(graph, profile);
  const nodeRows = new Map(nodes.map((row) => [row.id, row]));
  if (nodeRows.size !== FROZEN_NODE_COUNT) {
    fail('DUPLICATE_NODE_ID', `${nodeRows.size}/${FROZEN_NODE_COUNT}`);
  }
  const edges = materializeEdges(graph, nodeRows, profile);
  if (new Set(edges.map(({ id }) => id)).size !== FROZEN_EDGE_COUNT) {
    fail('DUPLICATE_EDGE_ID', 'physical edge IDs are not unique');
  }
  for (const id of profile.retainedGreenfieldIds) {
    const row = nodeRows.get(id);
    if (!row || row.disposition !== 'EXECUTABLE') {
      fail('RETAINED_GREENFIELD_NODE_DISABLED', id);
    }
  }
  const nodeOrder = new Map(nodes.map(({ id, order }) => [id, order]));

  return {
    schemaVersion: 1,
    version: manifest.version,
    profileId: profile.id,
    source,
    counts: {
      nodes: FROZEN_NODE_COUNT,
      edges: FROZEN_EDGE_COUNT,
      decisions: manifest.decisions.length,
      loops: manifest.loops.length,
      passiveContracts: manifest.passiveDeadEnds.length,
    },
    nodes,
    edges,
    decisions: materializeDecisions(manifest, nodeRows, edges, nodeOrder),
    loops: materializeLoops(manifest, nodeRows),
    passiveContracts: materializePassiveContracts(
      manifest,
      nodeRows,
      nodeOrder,
    ),
  };
}

function runRealValidator(scenePath, manifestPath) {
  const originalWrite = process.stdout.write;
  let report = '';
  process.stdout.write = function captureValidatorOutput(
    chunk,
    encoding,
    callback,
  ) {
    report += Buffer.isBuffer(chunk) ? chunk.toString(encoding) : String(chunk);
    if (typeof callback === 'function') callback();
    return true;
  };
  let status;
  try {
    status = validateAlgorithm(scenePath, manifestPath);
  } finally {
    process.stdout.write = originalWrite;
  }
  if (status !== 0) {
    fail('ALGORITHM_VALIDATION_FAILED', report.trim() || `status ${status}`);
  }
}

export function buildCatalog(
  scenePath,
  manifestPath,
  profileSource = GREENFIELD_NO_CONTEXT_PROFILE,
  source = null,
) {
  runRealValidator(scenePath, manifestPath);
  const graph = buildGraph(readScene(scenePath));
  if (graph.rawSceneIssues.length !== 0) {
    fail('DUPLICATE_NODE_ID', JSON.stringify(graph.rawSceneIssues));
  }
  return materializeCatalog(
    graph,
    readJson(manifestPath, 'algorithm manifest'),
    profileSource,
    source,
  );
}

function frozenSource(freeze) {
  const documents = new Map(
    freeze.documents.map(({ path, sha256 }) => [path, { path, sha256 }]),
  );
  const required = [
    SCENE_RELATIVE_PATH,
    MANIFEST_RELATIVE_PATH,
    HUMAN_CATALOG_RELATIVE_PATH,
  ];
  for (const path of required) {
    if (!documents.has(path)) fail('FREEZE_DOCUMENT_MISSING', path);
  }
  return {
    freezeManifest: FREEZE_RELATIVE_PATH,
    scene: documents.get(SCENE_RELATIVE_PATH),
    manifest: documents.get(MANIFEST_RELATIVE_PATH),
    humanReadableCatalog: documents.get(HUMAN_CATALOG_RELATIVE_PATH),
  };
}

export function buildFrozenCatalog(
  repoRoot = resolve(import.meta.dirname, '../..'),
) {
  const freezePath = join(repoRoot, FREEZE_RELATIVE_PATH);
  verifyFreeze(repoRoot, freezePath, { requireCodeBaseline: false });
  const freeze = readJson(freezePath, 'freeze manifest');
  return buildCatalog(
    join(repoRoot, SCENE_RELATIVE_PATH),
    join(repoRoot, MANIFEST_RELATIVE_PATH),
    GREENFIELD_NO_CONTEXT_PROFILE,
    frozenSource(freeze),
  );
}

function duplicateId(rows) {
  const seen = new Set();
  for (const { id } of rows) {
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return undefined;
}

function compareRows(actualRows, expectedRows, kind, fields) {
  for (let index = 0; index < expectedRows.length; index += 1) {
    const actual = actualRows[index];
    const expected = expectedRows[index];
    if (actual.id !== expected.id) {
      fail(`${kind}_ORDER_MISMATCH`, `${index}:${actual.id}/${expected.id}`);
    }
    for (const [field, code] of fields) {
      if (actual[field] !== expected[field]) {
        fail(
          code,
          `${actual.id}:${String(actual[field])}/${String(expected[field])}`,
        );
      }
    }
  }
}

export function assertCatalogProjection(
  actual,
  scenePath,
  manifestPath,
  profileSource = GREENFIELD_NO_CONTEXT_PROFILE,
) {
  if (!actual || typeof actual !== 'object') {
    fail('CATALOG_SHAPE_INVALID', 'expected an object');
  }
  if (!Array.isArray(actual.nodes) || !Array.isArray(actual.edges)) {
    fail('CATALOG_SHAPE_INVALID', 'nodes and edges must be arrays');
  }
  const duplicateNode = duplicateId(actual.nodes);
  if (duplicateNode) fail('DUPLICATE_NODE_ID', duplicateNode);
  const duplicateEdge = duplicateId(actual.edges);
  if (duplicateEdge) fail('DUPLICATE_EDGE_ID', duplicateEdge);
  if (actual.nodes.length !== FROZEN_NODE_COUNT) {
    fail('NODE_COUNT_MISMATCH', `${actual.nodes.length}/${FROZEN_NODE_COUNT}`);
  }
  if (actual.edges.length !== FROZEN_EDGE_COUNT) {
    fail('EDGE_COUNT_MISMATCH', `${actual.edges.length}/${FROZEN_EDGE_COUNT}`);
  }

  const graph = buildGraph(readScene(scenePath));
  const expected = materializeCatalog(
    graph,
    readJson(manifestPath, 'algorithm manifest'),
    profileSource,
    actual.source,
  );
  compareRows(actual.nodes, expected.nodes, 'NODE', [
    ['label', 'NODE_LABEL_MISMATCH'],
    ['capabilityClass', 'NODE_CAPABILITY_CLASS_MISMATCH'],
    ['disposition', 'NODE_DISPOSITION_MISMATCH'],
    ['profileRule', 'NODE_PROFILE_RULE_MISMATCH'],
  ]);
  compareRows(actual.edges, expected.edges, 'EDGE', [
    ['source', 'EDGE_SOURCE_MISMATCH'],
    ['target', 'EDGE_TARGET_MISMATCH'],
    ['label', 'EDGE_LABEL_MISMATCH'],
    ['capabilityClass', 'EDGE_CAPABILITY_CLASS_MISMATCH'],
    ['disposition', 'EDGE_DISPOSITION_MISMATCH'],
    ['profileRule', 'EDGE_PROFILE_RULE_MISMATCH'],
  ]);
  for (const field of ['decisions', 'loops', 'passiveContracts']) {
    if (JSON.stringify(actual[field]) !== JSON.stringify(expected[field])) {
      fail(`${field.toUpperCase()}_MISMATCH`, 'generated rows differ');
    }
  }
  return true;
}

export function renderProfileJson(catalog) {
  return formatGenerated(`${JSON.stringify(catalog, null, 2)}\n`, 'json');
}

function quoteTypeScriptString(value) {
  return `'${value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')}'`;
}

function renderTypeScriptValue(value, depth) {
  const indent = '  '.repeat(depth);
  const childIndent = '  '.repeat(depth + 1);
  if (typeof value === 'string') return quoteTypeScriptString(value);
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value
      .map(
        (child) => `${childIndent}${renderTypeScriptValue(child, depth + 1)},`,
      )
      .join('\n')}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return `{\n${entries
    .map(
      ([key, child]) =>
        `${childIndent}${quoteTypeScriptString(key)}: ${renderTypeScriptValue(child, depth + 1)},`,
    )
    .join('\n')}\n${indent}}`;
}

export function renderTypeScriptCatalog(catalog) {
  const source = `// Generated by scripts/design-agent/build-algorithm-catalog.mjs. Do not edit.\n\nfunction freezeCatalogValue<const T>(value: T): Readonly<T> {\n  if (value !== null && typeof value === 'object') {\n    for (const child of Object.values(value)) freezeCatalogValue(child)\n    Object.freeze(value)\n  }\n  return value\n}\n\n// prettier-ignore\nexport const ALGORITHM_V0_2_CATALOG = freezeCatalogValue(\n  ${renderTypeScriptValue(catalog, 1)} as const,\n)\n`;
  return formatGenerated(source, 'typescript');
}

function formatGenerated(source, parser) {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const prettier = spawnSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    [
      'exec',
      'prettier',
      '--config',
      join(repoRoot, '.prettierrc'),
      '--parser',
      parser,
      '--quote-props',
      'preserve',
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      input: source,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  if (prettier.error || prettier.status !== 0) {
    fail(
      'GENERATED_FORMAT_FAILURE',
      prettier.error?.message ??
        prettier.stderr.trim() ??
        String(prettier.status),
    );
  }
  return prettier.stdout;
}

export function writeFileIfChanged(path, contents) {
  const bytes = Buffer.from(contents);
  if (existsSync(path) && readFileSync(path).equals(bytes)) {
    return { changed: false, bytes: bytes.length };
  }
  mkdirSync(dirname(path), { recursive: true });
  const temporaryPath = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`,
  );
  try {
    writeFileSync(temporaryPath, bytes, { flag: 'wx' });
    renameSync(temporaryPath, path);
  } finally {
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
  }
  return { changed: true, bytes: bytes.length };
}

function checkGeneratedFile(path, expected, repoRoot) {
  if (!existsSync(path)) {
    fail('GENERATED_ARTIFACT_MISSING', relative(repoRoot, path));
  }
  if (readFileSync(path, 'utf8') !== expected) {
    fail('GENERATED_ARTIFACT_DRIFT', relative(repoRoot, path));
  }
  return Buffer.byteLength(expected);
}

function runCli() {
  const [mode, ...extra] = process.argv.slice(2);
  if (!['--write', '--check'].includes(mode) || extra.length !== 0) {
    fail('CATALOG_ARGUMENTS_INVALID', 'expected exactly --write or --check');
  }
  const repoRoot = resolve(import.meta.dirname, '../..');
  const catalog = buildFrozenCatalog(repoRoot);
  assertCatalogProjection(
    catalog,
    join(repoRoot, SCENE_RELATIVE_PATH),
    join(repoRoot, MANIFEST_RELATIVE_PATH),
  );
  const profileBytes = renderProfileJson(catalog);
  const typeScriptBytes = renderTypeScriptCatalog(catalog);
  const profilePath = join(repoRoot, PROFILE_OUTPUT_RELATIVE_PATH);
  const typeScriptPath = join(repoRoot, TYPESCRIPT_OUTPUT_RELATIVE_PATH);
  const artifacts =
    mode === '--write'
      ? {
          profile: writeFileIfChanged(profilePath, profileBytes),
          typeScript: writeFileIfChanged(typeScriptPath, typeScriptBytes),
        }
      : {
          profile: {
            changed: false,
            bytes: checkGeneratedFile(profilePath, profileBytes, repoRoot),
          },
          typeScript: {
            changed: false,
            bytes: checkGeneratedFile(
              typeScriptPath,
              typeScriptBytes,
              repoRoot,
            ),
          },
        };
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      mode: mode.slice(2),
      nodes: catalog.nodes.length,
      edges: catalog.edges.length,
      artifacts,
    })}\n`,
  );
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;
if (invokedPath === import.meta.url) runCli();
