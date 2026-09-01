import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  buildGraph,
  readScene,
} from '../../docs/research/design-frontier/validate-algorithm-v0.2.implementation.mjs';
import { run as validateAlgorithm } from '../../docs/research/design-frontier/validate-algorithm-v0.2.runner.mjs';
import { verifyFreeze } from './verify-freeze.mjs';
import { loadVerifiedRuntimeAuthorizationAddendum } from './verify-runtime-authorization-addendum.mjs';

const FROZEN_NODE_COUNT = 1313;
const FROZEN_EDGE_COUNT = 3253;
const FREEZE_RELATIVE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json';
const AUTHORIZATION_ADDENDUM_RELATIVE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json';
const AUTHORIZATION_FREEZE_RELATIVE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json';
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

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function loadRuntimeAuthorizationBundle(repoRoot) {
  const resolvedRoot = resolve(repoRoot);
  const addendumPath = join(resolvedRoot, AUTHORIZATION_ADDENDUM_RELATIVE_PATH);
  const freezePath = join(resolvedRoot, AUTHORIZATION_FREEZE_RELATIVE_PATH);
  const verified = loadVerifiedRuntimeAuthorizationAddendum(
    resolvedRoot,
    addendumPath,
    freezePath,
  );
  const bundle = deepFreeze({
    addendum: structuredClone(verified.addendum),
    dossierFreeze: structuredClone(verified.dossierFreeze),
    manifest: structuredClone(verified.manifest),
    scene: structuredClone(verified.scene),
    source: {
      freezeManifest: AUTHORIZATION_FREEZE_RELATIVE_PATH,
      addendum: structuredClone(verified.freeze.addendum),
      authorizationSchemaVersion: verified.freeze.authorizationSchemaVersion,
      profileDefinitionSha256: verified.freeze.profileDefinitionSha256,
    },
  });
  return bundle;
}

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, '../..');
const CANONICAL_AUTHORIZATION_BUNDLE =
  loadRuntimeAuthorizationBundle(DEFAULT_REPO_ROOT);
const CANONICAL_AUTHORIZATION_ADDENDUM =
  CANONICAL_AUTHORIZATION_BUNDLE.addendum;
const RETAINED_GREENFIELD_IDS = Object.freeze([
  ...CANONICAL_AUTHORIZATION_ADDENDUM.profileDefinition.retainedGreenfieldIds,
]);
const REQUEST_EVIDENCE_IDS = Object.freeze([
  ...CANONICAL_AUTHORIZATION_ADDENDUM.profileDefinition.requestEvidenceIds,
]);
const DISABLED_MACHINE_PREFIXES = Object.freeze([
  ...CANONICAL_AUTHORIZATION_ADDENDUM.profileDefinition.disabledMachinePrefixes,
]);
const PROFILE_SETTLEMENT_ADAPTER_EDGE_IDS = Object.freeze([
  ...CANONICAL_AUTHORIZATION_ADDENDUM.profileDefinition
    .profileSettlementAdapterEdgeIds,
]);

export const GREENFIELD_NO_CONTEXT_PROFILE = deepFreeze(
  structuredClone(CANONICAL_AUTHORIZATION_ADDENDUM.profileDefinition),
);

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
  if (Object.getPrototypeOf(profileSource) !== Object.prototype) {
    fail('CATALOG_SHAPE_INVALID', 'profile: non-plain object');
  }
  for (const key of Reflect.ownKeys(profileSource)) {
    if (
      typeof key !== 'string' ||
      !Object.prototype.propertyIsEnumerable.call(profileSource, key)
    ) {
      fail('CATALOG_SHAPE_INVALID', 'profile: hidden or symbol key');
    }
  }
  const keys = Reflect.ownKeys(profileSource);
  const expectedKeys = PROFILE_KEYS;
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
    ['profileSettlementAdapterEdgeIds', PROFILE_SETTLEMENT_ADAPTER_EDGE_IDS],
  ]) {
    if (
      Array.isArray(profileSource[field]) &&
      Object.getPrototypeOf(profileSource[field]) !== Array.prototype
    ) {
      fail('CATALOG_SHAPE_INVALID', `profile.${field}: custom array prototype`);
    }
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

function materializeProfileAdapters(addendum) {
  return addendum.profileAdapters.map(
    ({ physicalRouteSuppressed, ...adapter }, order) => ({
      order,
      ...adapter,
      suppressesPhysicalRoute: physicalRouteSuppressed,
    }),
  );
}

function materializeRuntimeIngressBindings(addendum) {
  return addendum.runtimeIngressBindings.map((binding, order) => ({
    order,
    ...binding,
  }));
}

function authorizationByKind(addendum) {
  return new Map(
    addendum.resultAuthorization.authorizationKinds.map((authorization) => [
      authorization.kind,
      authorization.allowedResultKinds,
    ]),
  );
}

function materializeNodeAuthorizations(
  nodes,
  edges,
  manifest,
  addendum,
  profileAdapters,
  runtimeIngressBindings,
) {
  const allowedByKind = authorizationByKind(addendum);
  const passiveNodeIds = new Set(manifest.passiveDeadEnds);
  const task6SinkIds = new Set(
    manifest.task6Oracle.contracts.TASK6_EXACT_SINK_IDS,
  );
  const readOnlySinkIds = new Set(
    addendum.steplessInventories.readOnlyDeliverySinkNodeIds,
  );
  const observationSinkIds = new Set(
    addendum.steplessInventories.observationSinkNodeIds,
  );
  const terminalDeliverySinkIds = new Set(
    addendum.steplessInventories.terminalDeliverySinkNodeIds,
  );
  const waitByNodeId = new Map(
    addendum.waitContracts.map((contract) => [contract.nodeId, contract]),
  );
  const suppressedPhysicalEdgeIds = new Set(
    profileAdapters
      .filter(({ suppressesPhysicalRoute }) => suppressesPhysicalRoute)
      .map(({ sourceEdgeId }) => sourceEdgeId),
  );
  const executablePhysicalSources = new Set(
    edges
      .filter(
        ({ id, disposition }) =>
          disposition === 'EXECUTABLE' && !suppressedPhysicalEdgeIds.has(id),
      )
      .map(({ source }) => source),
  );
  const adapterSources = new Set(
    profileAdapters.map(({ sourceNodeId }) => sourceNodeId),
  );
  const runtimeIngressSources = new Set(
    runtimeIngressBindings.map(({ sourceNodeId }) => sourceNodeId),
  );

  function authorization(
    row,
    authorizationKind,
    { waitContractId = null, steplessReason = null } = {},
  ) {
    const allowedResultKinds = allowedByKind.get(authorizationKind);
    if (!allowedResultKinds) {
      fail('AUTHORIZATION_KIND_UNDECLARED', authorizationKind);
    }
    return {
      ...row,
      authorizationKind,
      allowedResultKinds: [...allowedResultKinds],
      waitContractId,
      steplessReason,
      terminalOwnerModule: authorizationKind === 'M_TERMINAL_ONLY' ? 'M' : null,
    };
  }

  return nodes.map((row) => {
    if (row.disposition === 'DISABLED_BY_PROFILE') {
      return authorization(row, 'STEPLESS', {
        steplessReason: 'DISABLED_BY_PROFILE',
      });
    }
    if (passiveNodeIds.has(row.id)) {
      return authorization(row, 'STEPLESS', {
        steplessReason: 'PASSIVE_CONTRACT',
      });
    }
    if (
      task6SinkIds.has(row.id) ||
      readOnlySinkIds.has(row.id) ||
      observationSinkIds.has(row.id) ||
      terminalDeliverySinkIds.has(row.id)
    ) {
      const steplessReason = readOnlySinkIds.has(row.id)
        ? 'READ_ONLY_DELIVERY_SINK'
        : observationSinkIds.has(row.id)
          ? 'OBSERVATION_SINK'
          : 'TERMINAL_DELIVERY_SINK';
      return authorization(row, 'STEPLESS', { steplessReason });
    }
    if (row.id === addendum.terminalAuthority.nodeId) {
      return authorization(row, 'M_TERMINAL_ONLY');
    }
    const waitContract = waitByNodeId.get(row.id);
    if (waitContract) {
      return authorization(row, 'WAIT_ONLY', {
        waitContractId: waitContract.contractId,
      });
    }
    if (
      executablePhysicalSources.has(row.id) ||
      adapterSources.has(row.id) ||
      runtimeIngressSources.has(row.id)
    ) {
      return authorization(row, 'FOLLOW_ONLY');
    }
    fail('UNCLASSIFIED_EXECUTABLE_NODE', row.id);
  });
}

function materializeCatalog(
  graph,
  manifest,
  profileSource,
  source,
  authorizationAddendum,
  authorizationSource,
) {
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

  const baseNodes = materializeNodes(graph, profile);
  const baseNodeRows = new Map(baseNodes.map((row) => [row.id, row]));
  if (baseNodeRows.size !== FROZEN_NODE_COUNT) {
    fail('DUPLICATE_NODE_ID', `${baseNodeRows.size}/${FROZEN_NODE_COUNT}`);
  }
  const edges = materializeEdges(graph, baseNodeRows, profile);
  if (new Set(edges.map(({ id }) => id)).size !== FROZEN_EDGE_COUNT) {
    fail('DUPLICATE_EDGE_ID', 'physical edge IDs are not unique');
  }
  for (const id of profile.retainedGreenfieldIds) {
    const row = baseNodeRows.get(id);
    if (!row || row.disposition !== 'EXECUTABLE') {
      fail('RETAINED_GREENFIELD_NODE_DISABLED', id);
    }
  }
  const profileAdapters = materializeProfileAdapters(authorizationAddendum);
  const runtimeIngressBindings = materializeRuntimeIngressBindings(
    authorizationAddendum,
  );
  const nodes = materializeNodeAuthorizations(
    baseNodes,
    edges,
    manifest,
    authorizationAddendum,
    profileAdapters,
    runtimeIngressBindings,
  );
  const nodeRows = new Map(nodes.map((row) => [row.id, row]));
  const nodeOrder = new Map(nodes.map(({ id, order }) => [id, order]));

  return {
    schemaVersion: 1,
    version: manifest.version,
    profileId: profile.id,
    source,
    authorizationSource,
    resultAuthorization: structuredClone(
      authorizationAddendum.resultAuthorization,
    ),
    terminalAuthorityNodeId: authorizationAddendum.terminalAuthority.nodeId,
    terminalAuthorityModule: authorizationAddendum.terminalAuthority.module,
    mStageCheckpointContract: structuredClone(
      authorizationAddendum.mStageCheckpointContract,
    ),
    waitContracts: structuredClone(authorizationAddendum.waitContracts),
    profileAdapters,
    runtimeIngressBindings,
    counts: {
      nodes: FROZEN_NODE_COUNT,
      edges: FROZEN_EDGE_COUNT,
      authorizationRows: nodes.length,
      waitNodes: nodes.filter(
        ({ authorizationKind }) => authorizationKind === 'WAIT_ONLY',
      ).length,
      terminalAuthorityNodes: nodes.filter(
        ({ authorizationKind }) => authorizationKind === 'M_TERMINAL_ONLY',
      ).length,
      profileAdapters: profileAdapters.length,
      runtimeIngressBindings: runtimeIngressBindings.length,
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

function graphFromVerifiedScene(scene) {
  const graph = buildGraph(scene);
  if (graph.rawSceneIssues.length !== 0) {
    fail('DUPLICATE_NODE_ID', JSON.stringify(graph.rawSceneIssues));
  }
  return graph;
}

function buildCatalogWithAuthorization(
  scenePath,
  manifestPath,
  profileSource,
  source,
  authorizationBundle,
) {
  runRealValidator(scenePath, manifestPath);
  const graph = graphFromVerifiedScene(readScene(scenePath));
  return materializeCatalog(
    graph,
    readJson(manifestPath, 'algorithm manifest'),
    profileSource,
    source,
    authorizationBundle.addendum,
    authorizationBundle.source,
  );
}

export function buildCatalog(
  scenePath,
  manifestPath,
  profileSource = GREENFIELD_NO_CONTEXT_PROFILE,
) {
  const authorizationBundle = loadRuntimeAuthorizationBundle(DEFAULT_REPO_ROOT);
  return buildCatalogWithAuthorization(
    scenePath,
    manifestPath,
    profileSource,
    null,
    authorizationBundle,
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
  const resolvedRoot = resolve(repoRoot);
  const freezePath = join(resolvedRoot, FREEZE_RELATIVE_PATH);
  const scenePath = join(resolvedRoot, SCENE_RELATIVE_PATH);
  const manifestPath = join(resolvedRoot, MANIFEST_RELATIVE_PATH);
  verifyFreeze(resolvedRoot, freezePath, { requireCodeBaseline: false });
  runRealValidator(scenePath, manifestPath);
  const authorizationBundle = loadRuntimeAuthorizationBundle(repoRoot);
  return materializeCatalog(
    graphFromVerifiedScene(authorizationBundle.scene),
    authorizationBundle.manifest,
    authorizationBundle.addendum.profileDefinition,
    frozenSource(authorizationBundle.dossierFreeze),
    authorizationBundle.addendum,
    authorizationBundle.source,
  );
}

function assertClosedData(value, path = 'catalog', seen = new Set()) {
  if (value === null) return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      fail('CATALOG_SHAPE_INVALID', `${path}: non-finite number`);
    }
    return;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value !== 'object') {
    fail('CATALOG_SHAPE_INVALID', `${path}: non-JSON scalar`);
  }
  if (seen.has(value)) fail('CATALOG_SHAPE_INVALID', `${path}: cyclic value`);
  seen.add(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      fail('CATALOG_SHAPE_INVALID', `${path}: custom array prototype`);
    }
    const ownKeys = Reflect.ownKeys(value);
    const expectedKeys = [
      ...Array.from({ length: value.length }, (_, index) => String(index)),
      'length',
    ];
    if (!isDeepStrictEqual(ownKeys, expectedKeys)) {
      fail('CATALOG_SHAPE_INVALID', `${path}: sparse or extended array`);
    }
    value.forEach((child, index) =>
      assertClosedData(child, `${path}[${index}]`, seen),
    );
    seen.delete(value);
    return;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    fail('CATALOG_SHAPE_INVALID', `${path}: non-plain object`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (
      typeof key !== 'string' ||
      !Object.prototype.propertyIsEnumerable.call(value, key)
    ) {
      fail('CATALOG_SHAPE_INVALID', `${path}: hidden or symbol key`);
    }
    assertClosedData(value[key], `${path}.${key}`, seen);
  }
  seen.delete(value);
}

function duplicateId(rows, idField = 'id') {
  const seen = new Set();
  for (const row of rows) {
    const id = row?.[idField];
    if (typeof id !== 'string') {
      fail('CATALOG_SHAPE_INVALID', `${idField}: expected string`);
    }
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return undefined;
}

function compareRows(actualRows, expectedRows, kind, fields, idField = 'id') {
  if (!Array.isArray(actualRows) || actualRows.length !== expectedRows.length) {
    fail(
      `${kind}_COUNT_MISMATCH`,
      `${actualRows?.length}/${expectedRows.length}`,
    );
  }
  for (let index = 0; index < expectedRows.length; index += 1) {
    const actual = actualRows[index];
    const expected = expectedRows[index];
    if (
      !isDeepStrictEqual(Reflect.ownKeys(actual), Reflect.ownKeys(expected))
    ) {
      fail(`${kind}_KEYS_MISMATCH`, String(actual?.[idField] ?? index));
    }
    if (actual[idField] !== expected[idField]) {
      fail(
        `${kind}_ORDER_MISMATCH`,
        `${index}:${actual[idField]}/${expected[idField]}`,
      );
    }
    for (const [field, code] of fields) {
      if (!isDeepStrictEqual(actual[field], expected[field])) {
        fail(
          code,
          `${actual[idField]}:${String(actual[field])}/${String(expected[field])}`,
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
  assertClosedData(actual);
  if (!Array.isArray(actual.nodes) || !Array.isArray(actual.edges)) {
    fail('CATALOG_SHAPE_INVALID', 'nodes and edges must be arrays');
  }
  const duplicateNode = duplicateId(actual.nodes);
  if (duplicateNode) fail('DUPLICATE_NODE_ID', duplicateNode);
  const duplicateEdge = duplicateId(actual.edges);
  if (duplicateEdge) fail('DUPLICATE_EDGE_ID', duplicateEdge);
  if (!Array.isArray(actual.profileAdapters)) {
    fail('CATALOG_SHAPE_INVALID', 'profileAdapters must be an array');
  }
  const duplicateAdapter = duplicateId(actual.profileAdapters, 'adapterId');
  if (duplicateAdapter) {
    fail('PROFILE_ADAPTER_ID_DUPLICATE', duplicateAdapter);
  }
  if (!Array.isArray(actual.runtimeIngressBindings)) {
    fail('CATALOG_SHAPE_INVALID', 'runtimeIngressBindings must be an array');
  }
  const duplicateIngress = duplicateId(
    actual.runtimeIngressBindings,
    'bindingId',
  );
  if (duplicateIngress) {
    fail('RUNTIME_INGRESS_ID_DUPLICATE', duplicateIngress);
  }
  const physicalEdgeIds = new Set(actual.edges.map(({ id }) => id));
  const collidingIngress = actual.runtimeIngressBindings.find(({ bindingId }) =>
    physicalEdgeIds.has(bindingId),
  );
  if (collidingIngress) {
    fail('RUNTIME_INGRESS_PHYSICAL_EDGE_COLLISION', collidingIngress.bindingId);
  }
  if (!Array.isArray(actual.waitContracts)) {
    fail('CATALOG_SHAPE_INVALID', 'waitContracts must be an array');
  }
  if (
    actual.waitContracts.some(
      (contract) =>
        contract === null ||
        typeof contract !== 'object' ||
        Array.isArray(contract),
    )
  ) {
    fail('CATALOG_SHAPE_INVALID', 'waitContracts rows must be objects');
  }
  if (actual.nodes.length !== FROZEN_NODE_COUNT) {
    fail('NODE_COUNT_MISMATCH', `${actual.nodes.length}/${FROZEN_NODE_COUNT}`);
  }
  if (actual.edges.length !== FROZEN_EDGE_COUNT) {
    fail('EDGE_COUNT_MISMATCH', `${actual.edges.length}/${FROZEN_EDGE_COUNT}`);
  }

  const canonicalScenePath = join(DEFAULT_REPO_ROOT, SCENE_RELATIVE_PATH);
  const canonicalManifestPath = join(DEFAULT_REPO_ROOT, MANIFEST_RELATIVE_PATH);
  if (
    realpathSync(scenePath) !== realpathSync(canonicalScenePath) ||
    realpathSync(manifestPath) !== realpathSync(canonicalManifestPath)
  ) {
    fail(
      'CATALOG_INPUT_REFERENCE_MISMATCH',
      'projection inputs must resolve to the frozen scene and manifest',
    );
  }
  const canonicalFreezePath = join(DEFAULT_REPO_ROOT, FREEZE_RELATIVE_PATH);
  verifyFreeze(DEFAULT_REPO_ROOT, canonicalFreezePath, {
    requireCodeBaseline: false,
  });
  runRealValidator(canonicalScenePath, canonicalManifestPath);
  const authorizationBundle = loadRuntimeAuthorizationBundle(DEFAULT_REPO_ROOT);
  const expected = materializeCatalog(
    graphFromVerifiedScene(authorizationBundle.scene),
    authorizationBundle.manifest,
    profileSource,
    frozenSource(authorizationBundle.dossierFreeze),
    authorizationBundle.addendum,
    authorizationBundle.source,
  );
  compareRows(actual.nodes, expected.nodes, 'NODE', [
    ['order', 'NODE_ORDER_MISMATCH'],
    ['label', 'NODE_LABEL_MISMATCH'],
    ['capabilityClass', 'NODE_CAPABILITY_CLASS_MISMATCH'],
    ['disposition', 'NODE_DISPOSITION_MISMATCH'],
    ['profileRule', 'NODE_PROFILE_RULE_MISMATCH'],
    ['authorizationKind', 'NODE_AUTHORIZATION_KIND_MISMATCH'],
    ['allowedResultKinds', 'NODE_ALLOWED_RESULT_KINDS_MISMATCH'],
    ['waitContractId', 'NODE_WAIT_CONTRACT_ID_MISMATCH'],
    ['steplessReason', 'NODE_STEPLESS_REASON_MISMATCH'],
    ['terminalOwnerModule', 'NODE_TERMINAL_OWNER_MISMATCH'],
  ]);
  compareRows(actual.edges, expected.edges, 'EDGE', [
    ['order', 'EDGE_ORDER_MISMATCH'],
    ['source', 'EDGE_SOURCE_MISMATCH'],
    ['target', 'EDGE_TARGET_MISMATCH'],
    ['label', 'EDGE_LABEL_MISMATCH'],
    ['capabilityClass', 'EDGE_CAPABILITY_CLASS_MISMATCH'],
    ['disposition', 'EDGE_DISPOSITION_MISMATCH'],
    ['profileRule', 'EDGE_PROFILE_RULE_MISMATCH'],
  ]);
  compareRows(
    actual.profileAdapters,
    expected.profileAdapters,
    'PROFILE_ADAPTER',
    [
      ['order', 'PROFILE_ADAPTER_ORDER_MISMATCH'],
      ['sourceNodeId', 'PROFILE_ADAPTER_SOURCE_MISMATCH'],
      ['sourceEdgeId', 'PROFILE_ADAPTER_EDGE_MISMATCH'],
      ['sourceGuard', 'PROFILE_ADAPTER_GUARD_MISMATCH'],
      [
        'replacedPhysicalTargetNodeId',
        'PROFILE_ADAPTER_REPLACED_TARGET_MISMATCH',
      ],
      ['adapterTargetNodeId', 'PROFILE_ADAPTER_TARGET_MISMATCH'],
      ['artifactEffect', 'PROFILE_ADAPTER_ARTIFACT_EFFECT_MISMATCH'],
      ['suppressesPhysicalRoute', 'PROFILE_ADAPTER_SUPPRESSION_MISMATCH'],
    ],
    'adapterId',
  );
  compareRows(
    actual.runtimeIngressBindings,
    expected.runtimeIngressBindings,
    'RUNTIME_INGRESS',
    [
      ['order', 'RUNTIME_INGRESS_ORDER_MISMATCH'],
      ['bindingKind', 'RUNTIME_INGRESS_KIND_MISMATCH'],
      ['sourceNodeId', 'RUNTIME_INGRESS_SOURCE_MISMATCH'],
      ['sourceState', 'RUNTIME_INGRESS_STATE_MISMATCH'],
      ['targetNodeId', 'RUNTIME_INGRESS_TARGET_MISMATCH'],
      ['waitContractId', 'RUNTIME_INGRESS_WAIT_CONTRACT_MISMATCH'],
      ['originVariantId', 'RUNTIME_INGRESS_ORIGIN_MISMATCH'],
      ['physicalEdge', 'RUNTIME_INGRESS_PHYSICAL_FLAG_MISMATCH'],
    ],
    'bindingId',
  );
  for (const [field, code] of [
    ['schemaVersion', 'CATALOG_SCHEMA_VERSION_MISMATCH'],
    ['version', 'ALGORITHM_VERSION_MISMATCH'],
    ['profileId', 'PROFILE_ID_MISMATCH'],
    ['source', 'DOSSIER_SOURCE_MISMATCH'],
    ['authorizationSource', 'AUTHORIZATION_SOURCE_MISMATCH'],
    ['resultAuthorization', 'RESULT_AUTHORIZATION_MISMATCH'],
    ['counts', 'CATALOG_COUNTS_MISMATCH'],
    ['mStageCheckpointContract', 'M_STAGE_CHECKPOINT_CONTRACT_MISMATCH'],
  ]) {
    if (!isDeepStrictEqual(actual[field], expected[field])) {
      fail(code, field);
    }
  }
  if (
    actual.terminalAuthorityNodeId !== expected.terminalAuthorityNodeId ||
    actual.terminalAuthorityModule !== expected.terminalAuthorityModule
  ) {
    fail('TERMINAL_AUTHORITY_MISMATCH', actual.terminalAuthorityNodeId);
  }
  const actualTask7Join = actual.waitContracts?.find(
    ({ contractKind }) => contractKind === 'TASK7_ORACLE_JOIN',
  );
  const expectedTask7Join = expected.waitContracts.find(
    ({ contractKind }) => contractKind === 'TASK7_ORACLE_JOIN',
  );
  if (!isDeepStrictEqual(actualTask7Join, expectedTask7Join)) {
    fail('TASK7_WAIT_CONTRACT_JOIN_MISMATCH', 'C wait contract differs');
  }
  if (!isDeepStrictEqual(actual.waitContracts, expected.waitContracts)) {
    fail('WAIT_CONTRACTS_MISMATCH', 'generated contracts differ');
  }
  for (const field of ['decisions', 'loops', 'passiveContracts']) {
    if (!isDeepStrictEqual(actual[field], expected[field])) {
      fail(`${field.toUpperCase()}_MISMATCH`, 'generated rows differ');
    }
  }
  if (!isDeepStrictEqual(Reflect.ownKeys(actual), Reflect.ownKeys(expected))) {
    fail('CATALOG_ROOT_KEYS_MISMATCH', 'catalog roots differ');
  }
  return true;
}

export function renderProfileJson(catalog) {
  assertClosedData(catalog);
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
        `${childIndent}[${quoteTypeScriptString(key)}]: ${renderTypeScriptValue(child, depth + 1)},`,
    )
    .join('\n')}\n${indent}}`;
}

const TYPESCRIPT_LITERAL_CHUNK_SIZE = 48;

function renderTypeScriptLiteralChunks(name, values) {
  const chunks = [];
  for (
    let offset = 0;
    offset < values.length;
    offset += TYPESCRIPT_LITERAL_CHUNK_SIZE
  ) {
    chunks.push(values.slice(offset, offset + TYPESCRIPT_LITERAL_CHUNK_SIZE));
  }
  const declarations = chunks
    .map(
      (chunk, index) =>
        `const ${name}_CHUNK_${index} = freezeCatalogValue(\n  ${renderTypeScriptValue(chunk, 1)} as const,\n)`,
    )
    .join('\n\n');
  const rowType = `${name === 'ALGORITHM_CATALOG_NODE' ? 'AlgorithmCatalogNodeV1' : 'AlgorithmCatalogEdgeV1'}`;
  const tupleType =
    name === 'ALGORITHM_CATALOG_NODE'
      ? 'AlgorithmCatalogNodesV1'
      : 'AlgorithmCatalogEdgesV1';
  const union = chunks
    .map((_, index) => `(typeof ${name}_CHUNK_${index})[number]`)
    .join(' |\n  ');
  const tuple = chunks
    .map((_, index) => `  ...typeof ${name}_CHUNK_${index},`)
    .join('\n');
  const assembly = `type ${tupleType} = readonly [\n${tuple}\n]\n\nconst ${name}S: ${tupleType} = freezeCatalogValue([\n${chunks
    .map((_, index) => `  ...${name}_CHUNK_${index},`)
    .join('\n')}\n])`;
  return `${declarations}\n\nexport type ${rowType} =\n  ${union}\n\n${assembly}`;
}

function renderChunkedFrozenCatalog(catalog) {
  const chunks = [
    renderTypeScriptLiteralChunks('ALGORITHM_CATALOG_NODE', catalog.nodes),
    renderTypeScriptLiteralChunks('ALGORITHM_CATALOG_EDGE', catalog.edges),
  ].join('\n\n');
  const nonGraphEntries = Object.entries(catalog)
    .filter(([key]) => key !== 'nodes' && key !== 'edges')
    .map(
      ([key, value]) =>
        `    [${quoteTypeScriptString(key)}]: ${renderTypeScriptValue(value, 1)},`,
    )
    .join('\n');
  const rootEntries = Object.entries(catalog)
    .map(([key]) => {
      const renderedValue =
        key === 'nodes'
          ? 'ALGORITHM_CATALOG_NODES'
          : key === 'edges'
            ? 'ALGORITHM_CATALOG_EDGES'
            : `ALGORITHM_CATALOG_NON_GRAPH[${quoteTypeScriptString(key)}]`;
      return `    [${quoteTypeScriptString(key)}]: ${renderedValue},`;
    })
    .join('\n');
  return `${chunks}\n\nconst ALGORITHM_CATALOG_NON_GRAPH = freezeCatalogValue(\n  {\n${nonGraphEntries}\n  } as const,\n)\n\ntype AlgorithmCatalogV1 = Readonly<\n  typeof ALGORITHM_CATALOG_NON_GRAPH & {\n    readonly nodes: AlgorithmCatalogNodesV1\n    readonly edges: AlgorithmCatalogEdgesV1\n  }\n>\n\nexport const ALGORITHM_V0_2_CATALOG: AlgorithmCatalogV1 = freezeCatalogValue(\n  {\n${rootEntries}\n  } as const,\n)`;
}

export function renderTypeScriptCatalog(catalog) {
  assertClosedData(catalog);
  const renderedCatalog =
    Array.isArray(catalog.nodes) && Array.isArray(catalog.edges)
      ? renderChunkedFrozenCatalog(catalog)
      : `export const ALGORITHM_V0_2_CATALOG = freezeCatalogValue(\n  ${renderTypeScriptValue(catalog, 1)} as const,\n)`;
  const source = `// Generated by scripts/design-agent/build-algorithm-catalog.mjs. Do not edit.\n\nfunction freezeCatalogValue<const T>(value: T): Readonly<T> {\n  if (value !== null && typeof value === 'object') {\n    for (const child of Object.values(value)) freezeCatalogValue(child)\n    Object.freeze(value)\n  }\n  return value\n}\n\n${renderedCatalog}\n`;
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
