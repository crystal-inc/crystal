import {
  realpathSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript-task6';
import { assertCatalogProjection } from './build-algorithm-catalog.mjs';
import { PLAN_45_CLIENT_OBSERVABLE_DELIVERY_SLICE_OVERRIDES } from './plan45-client-observable-rows.mjs';

const FROZEN_COUNTS = Object.freeze({
  NODE: 1_313,
  EDGE: 3_253,
  LOOP: 201,
  PASSIVE_CONTRACT: 17,
});
const SLICE_ORDER = Object.freeze({
  PLAN_42: 0,
  PLAN_43: 1,
  PLAN_44: 2,
  PLAN_45: 3,
});
/**
 * Completion addendum FC-42-08, base half: the deterministic slice a physical
 * row receives from the module `moduleForNodeId` already derives for it. The
 * carve-out half — and ONLY the carve-out half — may move a row later, and it
 * is a reviewed literal rather than a rule (see
 * `plan45-client-observable-rows.mjs`).
 */
export const BASE_DELIVERY_SLICE_BY_MODULE = Object.freeze({
  PROFILE: 'PLAN_42',
  M: 'PLAN_43',
  A: 'PLAN_43',
  B: 'PLAN_43',
  C: 'PLAN_44',
  RB: 'PLAN_44',
});
export const DEFAULT_REGISTRATION_ROOTS = Object.freeze([
  '.private/crystal-server/apps/server/src/features/frontier-run/v2',
  '.private/crystal-server/apps/server/src/features/frontier-context',
  '.private/crystal-server/apps/server/src/features/frontier-candidate',
  '.private/crystal-server/apps/server/src/features/frontier-decision',
  '.private/crystal-server/apps/server/src/features/frontier-rollback',
  'packages/workspace',
  'packages/client/product',
  'apps/web',
  'apps/native',
]);
export const DEFAULT_TEST_ROOTS = Object.freeze([
  [
    'apps/server/src/features/frontier-run/v2',
    '.private/crystal-server/apps/server/__tests__/features/frontier-run/v2',
  ],
  [
    'apps/server/src/features/frontier-context',
    '.private/crystal-server/apps/server/__tests__/features/frontier-context',
  ],
  [
    'apps/server/src/features/frontier-candidate',
    '.private/crystal-server/apps/server/__tests__/features/frontier-candidate',
  ],
  [
    'apps/server/src/features/frontier-decision',
    '.private/crystal-server/apps/server/__tests__/features/frontier-decision',
  ],
  [
    'apps/server/src/features/frontier-rollback',
    '.private/crystal-server/apps/server/__tests__/features/frontier-rollback',
  ],
  ['packages/workspace', 'packages/workspace/__tests__'],
  ['packages/client/product', 'packages/client/product/__tests__'],
  ['apps/web', 'apps/web/__tests__'],
  ['apps/native', 'apps/native/__tests__'],
]);
/**
 * The trust anchor: the ONE declaration a coverage registration's `satisfies`
 * type must resolve to. Completion addendum FC-42-22 moved it out of the
 * private server repository into the public contracts package, because product,
 * workspace and app registrations cannot import a server path without breaching
 * their dependency boundary — and so could not emit a recognized registration
 * at all. The server's `module-contracts.ts` re-exports this exact symbol, and
 * the alias unwrapping in `resolvesToModuleContract` follows that re-export back
 * here, so server registrations keep validating unchanged.
 *
 * Accepting a structurally similar LOCALLY declared type stays forbidden: that
 * is the whole point of anchoring on a declaration rather than on a shape.
 */
const DEFAULT_MODULE_CONTRACTS_PATH =
  'packages/server/api-contracts/src/frontier-run/v2/implementation-coverage.ts';

/**
 * Where the anchor itself is allowed to live. Deliberately separate from
 * DEFAULT_REGISTRATION_ROOTS: the contracts package holds the anchor but is NOT
 * a place registrations are scanned for, and conflating the two would silently
 * widen what counts as a registration site.
 */
export const DEFAULT_ANCHOR_ROOTS = Object.freeze([
  'packages/server/api-contracts/src',
]);
const PROFILE_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json';
const SCENE_RELATIVE_PATH =
  'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw';
const MANIFEST_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-graph-manifest.json';
const COVERAGE_OUTPUT_RELATIVE_PATH =
  'docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json';
const PRIVILEGED_RUNTIME_EVIDENCE = Object.freeze([
  ['alg2_m_resumable_intent', 'algorithm-runtime:wait:alg2_m_resumable_intent'],
  ['alg2_m_resumable_a', 'algorithm-runtime:wait:alg2_m_resumable_a'],
  ['alg2_m_resumable_b', 'algorithm-runtime:wait:alg2_m_resumable_b'],
  ['alg2_m_resumable_c', 'algorithm-runtime:wait:alg2_m_resumable_c'],
  ['alg2_m_terminal', 'algorithm-runtime:terminal:alg2_m_terminal'],
  [
    'alg2_rb_paused_delivery',
    'algorithm-runtime:stepless:alg2_rb_paused_delivery',
  ],
]);
const VERIFIED_COVERAGE_EVIDENCE = new WeakSet();

export class CoverageInvariantError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'CoverageInvariantError';
    this.code = code;
  }
}

function fail(code, detail) {
  throw new CoverageInvariantError(code, detail);
}

export function inventoryKey(row) {
  return `${row.kind}:${row.algorithmId}`;
}

function assertArray(value, label) {
  if (!Array.isArray(value))
    fail('COVERAGE_PROFILE_INVALID', `${label} is not an array`);
}

function moduleForNodeId(nodeId) {
  if (nodeId.startsWith('alg2_rb_')) return 'RB';
  if (nodeId.startsWith('alg2_a_')) return 'A';
  if (nodeId.startsWith('alg2_b_')) return 'B';
  if (nodeId.startsWith('alg2_c_')) return 'C';
  if (
    nodeId.startsWith('alg2_m_') ||
    nodeId.startsWith('alg2_cmd_') ||
    nodeId.startsWith('alg2_async_') ||
    nodeId.startsWith('alg2_run_')
  ) {
    return 'M';
  }
  return 'PROFILE';
}

function dispositionFor(kind, row) {
  if (row.disposition === 'DISABLED_BY_PROFILE') return 'DISABLED_BY_PROFILE';
  if (kind === 'PASSIVE_CONTRACT') return 'CONTRACT_ASSERTED';
  if (kind === 'NODE' && row.authorizationKind === 'STEPLESS') {
    return 'CONTRACT_ASSERTED';
  }
  return 'EXECUTABLE';
}

function assertExactFrozenCount(kind, rows) {
  if (rows.length !== FROZEN_COUNTS[kind]) {
    fail(
      'INVENTORY_COUNT_MISMATCH',
      `${kind} expected ${FROZEN_COUNTS[kind]} rows, received ${rows.length}`,
    );
  }
}

export function buildPhysicalInventory(profile) {
  if (
    profile === null ||
    typeof profile !== 'object' ||
    Array.isArray(profile)
  ) {
    fail('COVERAGE_PROFILE_INVALID', 'profile is not an object');
  }
  for (const key of ['nodes', 'edges', 'loops', 'passiveContracts']) {
    assertArray(profile[key], key);
  }
  assertExactFrozenCount('NODE', profile.nodes);
  assertExactFrozenCount('EDGE', profile.edges);
  assertExactFrozenCount('LOOP', profile.loops);
  assertExactFrozenCount('PASSIVE_CONTRACT', profile.passiveContracts);

  const nodeIds = new Set();
  for (const node of profile.nodes) {
    if (typeof node.id !== 'string' || nodeIds.has(node.id)) {
      fail('DUPLICATE_INVENTORY_KEY', `NODE:${String(node.id)}`);
    }
    nodeIds.add(node.id);
  }

  for (const edge of profile.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      fail(
        'STALE_EDGE_TOPOLOGY',
        `${String(edge.id)} references ${String(edge.source)} -> ${String(edge.target)}`,
      );
    }
  }
  for (const loop of profile.loops) {
    const targets = [loop.from, loop.to, loop.exhaustedTarget].filter(Boolean);
    for (const pair of loop.exhaustedPairs ?? []) {
      if (Array.isArray(pair)) {
        targets.push(pair[1]);
      } else if (pair && typeof pair === 'object') {
        targets.push(pair.target ?? pair.exhaustedTarget);
      }
    }
    if (targets.some((target) => !nodeIds.has(target))) {
      fail(
        'STALE_LOOP_TOPOLOGY',
        `${String(loop.id)} references a missing node`,
      );
    }
  }
  for (const contract of profile.passiveContracts) {
    if (!nodeIds.has(contract.id)) {
      fail(
        'STALE_PASSIVE_CONTRACT',
        `${String(contract.id)} has no matching physical node`,
      );
    }
  }

  const inventory = [];
  for (const node of profile.nodes) {
    inventory.push({
      algorithmId: node.id,
      kind: 'NODE',
      disposition: dispositionFor('NODE', node),
      module: moduleForNodeId(node.id),
      profileRule: node.profileRule,
    });
  }
  for (const edge of profile.edges) {
    inventory.push({
      algorithmId: edge.id,
      kind: 'EDGE',
      disposition: dispositionFor('EDGE', edge),
      module: moduleForNodeId(edge.source),
      sourceNodeId: edge.source,
      targetNodeId: edge.target,
      guard: edge.label,
      profileRule: edge.profileRule,
    });
  }
  for (const loop of profile.loops) {
    inventory.push({
      algorithmId: loop.id,
      kind: 'LOOP',
      disposition: dispositionFor('LOOP', loop),
      module: moduleForNodeId(loop.from),
      sourceNodeId: loop.from,
      targetNodeId: loop.to,
      guard: loop.budgetLabel,
      profileRule: loop.profileRule,
      loopEvidence: {
        counter: loop.counter,
        limit: loop.limit,
        deadline: loop.deadline,
        stopTargets: [
          loop.exhaustedTarget,
          ...(loop.exhaustedPairs ?? []).map((pair) =>
            Array.isArray(pair)
              ? pair[1]
              : (pair.target ?? pair.exhaustedTarget),
          ),
        ].filter(Boolean),
        exhaustionResults: [...(loop.exhaustionResults ?? [])],
      },
    });
  }
  for (const contract of profile.passiveContracts) {
    inventory.push({
      algorithmId: contract.id,
      kind: 'PASSIVE_CONTRACT',
      disposition: 'CONTRACT_ASSERTED',
      module: moduleForNodeId(contract.id),
      profileRule: contract.profileRule,
    });
  }

  const keys = new Set();
  for (const row of inventory) {
    const key = inventoryKey(row);
    if (keys.has(key)) fail('DUPLICATE_INVENTORY_KEY', key);
    keys.add(key);
  }
  return Object.freeze(inventory.map((row) => Object.freeze(row)));
}

function hasRegistrationEvidence(registrations, algorithmId, testId) {
  return registrations.some(
    (registration) =>
      registration.algorithmIds.includes(algorithmId) &&
      registration.testIds.includes(testId),
  );
}

function assertProfileCoverageSemantics(profile, registrations) {
  if (
    profile.counts?.authorizationRows !== FROZEN_COUNTS.NODE ||
    profile.nodes.some(
      (node) =>
        typeof node.authorizationKind !== 'string' ||
        !Array.isArray(node.allowedResultKinds),
    )
  ) {
    fail(
      'AUTHORIZATION_ROW_MISSING',
      'every physical node requires one generated authorization row',
    );
  }
  for (const [algorithmId, testId] of PRIVILEGED_RUNTIME_EVIDENCE) {
    if (!hasRegistrationEvidence(registrations, algorithmId, testId)) {
      fail(
        'PRIVILEGED_RUNTIME_EVIDENCE_MISSING',
        `${algorithmId} -> ${testId}`,
      );
    }
  }
  if (
    profile.counts?.profileAdapters !== 5 ||
    !Array.isArray(profile.profileAdapters) ||
    profile.profileAdapters.length !== 5
  ) {
    fail('PROFILE_ADAPTER_COUNT_MISMATCH', 'expected five profile adapters');
  }
  const edges = new Map(profile.edges.map((edge) => [edge.id, edge]));
  for (const adapter of profile.profileAdapters) {
    const replacedEdge = edges.get(adapter.sourceEdgeId);
    if (
      !replacedEdge ||
      replacedEdge.source !== adapter.sourceNodeId ||
      replacedEdge.target !== adapter.replacedPhysicalTargetNodeId ||
      replacedEdge.profileRule !== 'TYPED_PROFILE_SETTLEMENT_ADAPTER'
    ) {
      fail(
        'PROFILE_ADAPTER_REPLACED_EDGE_MISSING',
        `${adapter.adapterId} -> ${adapter.sourceEdgeId}`,
      );
    }
    const testId = `algorithm-runtime:profile-adapter:${adapter.adapterId}`;
    if (!hasRegistrationEvidence(registrations, adapter.sourceEdgeId, testId)) {
      fail(
        'PROFILE_ADAPTER_EVIDENCE_MISSING',
        `${adapter.sourceEdgeId} -> ${testId}`,
      );
    }
  }
  if (
    profile.counts?.runtimeIngressBindings !== 1 ||
    !Array.isArray(profile.runtimeIngressBindings) ||
    profile.runtimeIngressBindings.length !== 1
  ) {
    fail('RUNTIME_INGRESS_COUNT_MISMATCH', 'expected one runtime ingress');
  }
  const ingress = profile.runtimeIngressBindings[0];
  const ingressTestId = `algorithm-runtime:runtime-ingress:${ingress.bindingId}`;
  if (
    ingress.sourceNodeId !== 'alg2_m_intent' ||
    !hasRegistrationEvidence(registrations, 'alg2_m_intent', ingressTestId)
  ) {
    fail(
      'RUNTIME_INGRESS_EVIDENCE_MISSING',
      `alg2_m_intent -> ${ingressTestId}`,
    );
  }
}

export function validateInventoryOnly(profile, evidenceOrRegistrations) {
  const evidence = Array.isArray(evidenceOrRegistrations)
    ? null
    : evidenceOrRegistrations;
  const registrations = evidence?.registrations ?? evidenceOrRegistrations;
  const inventory = buildPhysicalInventory(profile);
  const report = validateImplementationCoverage({
    inventory,
    registrations,
    mode: 'INVENTORY_ONLY',
  });
  assertProfileCoverageSemantics(profile, registrations);
  if (!evidence || !VERIFIED_COVERAGE_EVIDENCE.has(evidence)) {
    fail(
      'COVERAGE_EVIDENCE_PROVENANCE_REQUIRED',
      'inventory semantics require evidence returned by AST discovery',
    );
  }
  return report;
}

function isWithin(parent, child) {
  const path = relative(parent, child);
  return (
    path === '' ||
    (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
  );
}

function collectTypeScriptFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      if (entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (
        entry.isFile() &&
        ['.ts', '.tsx', '.mts', '.cts'].includes(extname(entry.name))
      ) {
        files.push(realpathSync(path));
      }
    }
  };
  visit(root);
  return files;
}

function existingRoots(repoRoot, relativeRoots) {
  const roots = [];
  for (const relativeRoot of relativeRoots) {
    const absolute = resolve(repoRoot, relativeRoot);
    try {
      const real = realpathSync(absolute);
      if (!isWithin(repoRoot, real)) {
        fail('COVERAGE_PATH_OUTSIDE_ALLOWLIST', relativeRoot);
      }
      roots.push(real);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  return roots;
}

function hasExportModifier(node) {
  return node.modifiers?.some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
  );
}

function unwrapStaticExpression(node) {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function findCoverageTypeIdentifier(node) {
  let found = null;
  const visit = (candidate) => {
    if (
      ts.isIdentifier(candidate) &&
      candidate.text === 'ImplementationCoverageRegistrationV1'
    ) {
      found = candidate;
      return;
    }
    ts.forEachChild(candidate, visit);
  };
  visit(node);
  return found;
}

function resolvesToModuleContract(checker, identifier, moduleContractsPath) {
  let symbol = checker.getSymbolAtLocation(identifier);
  if (!symbol) return false;
  if ((symbol.flags & ts.SymbolFlags.Alias) !== 0)
    symbol = checker.getAliasedSymbol(symbol);
  return (symbol.declarations ?? []).some(
    (declaration) =>
      realpathSync(declaration.getSourceFile().fileName) ===
      moduleContractsPath,
  );
}

function isExactCoverageArrayType(typeNode) {
  return (
    ts.isTypeOperatorNode(typeNode) &&
    typeNode.operator === ts.SyntaxKind.ReadonlyKeyword &&
    ts.isArrayTypeNode(typeNode.type) &&
    ts.isTypeReferenceNode(typeNode.type.elementType) &&
    ts.isIdentifier(typeNode.type.elementType.typeName) &&
    typeNode.type.elementType.typeName.text ===
      'ImplementationCoverageRegistrationV1' &&
    typeNode.type.elementType.typeArguments === undefined
  );
}

function extractStaticString(node, label) {
  const value = unwrapStaticExpression(node);
  if (
    !ts.isStringLiteral(value) &&
    !ts.isNoSubstitutionTemplateLiteral(value)
  ) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${label} is not a string literal`,
    );
  }
  return value.text;
}

function extractStaticStringArray(node, label) {
  const value = unwrapStaticExpression(node);
  if (!ts.isArrayLiteralExpression(value)) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${label} is not an array literal`,
    );
  }
  const values = value.elements.map((element, index) => {
    if (ts.isSpreadElement(element)) {
      fail(
        'COVERAGE_REGISTRATION_NOT_STATIC',
        `${label}[${index}] is a spread`,
      );
    }
    return extractStaticString(element, `${label}[${index}]`);
  });
  if (values.length === 0) {
    fail('COVERAGE_REGISTRATION_NOT_STATIC', `${label} must not be empty`);
  }
  if (new Set(values).size !== values.length) {
    fail('COVERAGE_REGISTRATION_NOT_STATIC', `${label} contains duplicates`);
  }
  return values;
}

function extractRegistrationObject(node, label) {
  const value = unwrapStaticExpression(node);
  if (!ts.isObjectLiteralExpression(value)) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${label} is not an object literal`,
    );
  }
  const fields = new Map();
  for (const property of value.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) {
      fail(
        'COVERAGE_REGISTRATION_NOT_STATIC',
        `${label} has a dynamic property`,
      );
    }
    if (fields.has(property.name.text)) {
      fail(
        'COVERAGE_REGISTRATION_NOT_STATIC',
        `${label} has a duplicate property`,
      );
    }
    fields.set(property.name.text, property.initializer);
  }
  if (
    fields.size !== 3 ||
    !fields.has('algorithmIds') ||
    !fields.has('implementationSymbol') ||
    !fields.has('testIds')
  ) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${label} must contain exact keys`,
    );
  }
  return Object.freeze({
    algorithmIds: Object.freeze(
      extractStaticStringArray(
        fields.get('algorithmIds'),
        `${label}.algorithmIds`,
      ),
    ),
    implementationSymbol: extractStaticString(
      fields.get('implementationSymbol'),
      `${label}.implementationSymbol`,
    ),
    testIds: Object.freeze(
      extractStaticStringArray(fields.get('testIds'), `${label}.testIds`),
    ),
  });
}

function extractCoverageExport(
  declaration,
  sourceFile,
  checker,
  moduleContractsPath,
) {
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer)
    return null;
  if ((declaration.parent.flags & ts.NodeFlags.Const) === 0) {
    const possibleCoverageType = findCoverageTypeIdentifier(
      declaration.initializer,
    );
    if (!possibleCoverageType) return null;
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${sourceFile.fileName}#${declaration.name.text} must be const`,
    );
  }
  const declaredCoverageType = findCoverageTypeIdentifier(
    declaration.initializer,
  );
  if (!declaredCoverageType) return null;
  if (
    !resolvesToModuleContract(
      checker,
      declaredCoverageType,
      moduleContractsPath,
    )
  ) {
    fail(
      'COVERAGE_REGISTRATION_TYPE_MISMATCH',
      `${sourceFile.fileName}#${declaration.name.text}`,
    );
  }
  const root = unwrapStaticExpression(declaration.initializer);
  if (
    !ts.isCallExpression(root) ||
    !ts.isPropertyAccessExpression(root.expression) ||
    !ts.isIdentifier(root.expression.expression) ||
    root.expression.expression.text !== 'Object' ||
    root.expression.name.text !== 'freeze'
  ) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${sourceFile.fileName}#${declaration.name.text} must use exact Object.freeze`,
    );
  }
  const objectSymbol = checker.getSymbolAtLocation(root.expression.expression);
  if (
    !objectSymbol ||
    (objectSymbol.declarations ?? []).some(
      (candidate) => candidate.getSourceFile() === sourceFile,
    )
  ) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${sourceFile.fileName}#${declaration.name.text} shadows Object.freeze`,
    );
  }
  if (root.arguments.length !== 1) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${sourceFile.fileName}#${declaration.name.text} must freeze one value`,
    );
  }
  const argument = unwrapStaticExpression(root.arguments[0]);
  if (!ts.isSatisfiesExpression(argument)) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${sourceFile.fileName}#${declaration.name.text} must use satisfies`,
    );
  }
  const typeIdentifier = findCoverageTypeIdentifier(argument.type);
  if (!typeIdentifier || !isExactCoverageArrayType(argument.type)) {
    fail(
      'COVERAGE_REGISTRATION_TYPE_MISMATCH',
      `${sourceFile.fileName}#${declaration.name.text}`,
    );
  }
  if (!resolvesToModuleContract(checker, typeIdentifier, moduleContractsPath)) {
    fail(
      'COVERAGE_REGISTRATION_TYPE_MISMATCH',
      `${sourceFile.fileName}#${declaration.name.text}`,
    );
  }
  const array = unwrapStaticExpression(argument.expression);
  if (!ts.isArrayLiteralExpression(array)) {
    fail(
      'COVERAGE_REGISTRATION_NOT_STATIC',
      `${sourceFile.fileName}#${declaration.name.text} is not an array literal`,
    );
  }
  const registrations = array.elements.map((element, index) => {
    if (ts.isSpreadElement(element)) {
      fail(
        'COVERAGE_REGISTRATION_NOT_STATIC',
        `registration ${index} is a spread`,
      );
    }
    return extractRegistrationObject(
      element,
      `${sourceFile.fileName}#${declaration.name.text}[${index}]`,
    );
  });
  return { exportName: declaration.name.text, registrations };
}

function parseImplementationSymbol(symbol) {
  if (
    typeof symbol !== 'string' ||
    symbol.includes('\0') ||
    symbol.includes('\\') ||
    symbol.split('#').length !== 2
  ) {
    fail('IMPLEMENTATION_SYMBOL_INVALID', String(symbol));
  }
  const [path, exportName] = symbol.split('#');
  const segments = path.split('/');
  if (
    !path ||
    !exportName ||
    isAbsolute(path) ||
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..',
    ) ||
    !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(exportName)
  ) {
    fail('IMPLEMENTATION_SYMBOL_INVALID', symbol);
  }
  return { path, exportName };
}

function resolveImplementationPath(repoRoot, logicalPath, allowedRoots) {
  const candidates = logicalPath.startsWith('apps/server/')
    ? [join(repoRoot, '.private/crystal-server', logicalPath)]
    : [join(repoRoot, logicalPath)];
  for (const candidate of candidates) {
    try {
      const real = realpathSync(candidate);
      if (allowedRoots.some((root) => isWithin(root, real))) return real;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  fail('IMPLEMENTATION_SYMBOL_NOT_FOUND', logicalPath);
}

function sourceExportKind(sourceFile, exportName) {
  let typeOnlyMatch = false;
  for (const statement of sourceFile.statements) {
    if (!hasExportModifier(statement)) continue;
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name?.text === exportName
    ) {
      const erased =
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword,
        ) ||
        (ts.isFunctionDeclaration(statement) && !statement.body) ||
        (ts.isEnumDeclaration(statement) &&
          statement.modifiers?.some(
            (modifier) => modifier.kind === ts.SyntaxKind.ConstKeyword,
          ));
      if (!erased) return 'VALUE';
      typeOnlyMatch = true;
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      const declaration = statement.declarationList.declarations.find(
        (candidate) =>
          ts.isIdentifier(candidate.name) && candidate.name.text === exportName,
      );
      if (declaration) {
        const erased =
          !declaration.initializer ||
          statement.modifiers?.some(
            (modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword,
          );
        if (!erased) return 'VALUE';
        typeOnlyMatch = true;
      }
    }
  }
  return typeOnlyMatch ? 'TYPE' : null;
}

function staticTestValue(node) {
  const value = unwrapStaticExpression(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
    return value.text;
  }
  if (ts.isNumericLiteral(value)) return Number(value.text);
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (value.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(value) && ts.isNumericLiteral(value.operand)) {
    const number = Number(value.operand.text);
    if (value.operator === ts.SyntaxKind.MinusToken) return -number;
    if (value.operator === ts.SyntaxKind.PlusToken) return number;
  }
  if (ts.isArrayLiteralExpression(value)) {
    const array = value.elements.map(staticTestValue);
    return array.some((item) => item === undefined) ? undefined : array;
  }
  return undefined;
}

function staticTestRow(node, path) {
  const value = unwrapStaticExpression(node);
  if (!ts.isObjectLiteralExpression(value)) return null;
  const properties = new Map();
  const literals = new Set();
  for (const property of value.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))
    ) {
      return null;
    }
    const propertyValue = staticTestValue(property.initializer);
    if (propertyValue === undefined) return null;
    properties.set(property.name.text, propertyValue);
    const collectStrings = (candidate) => {
      if (typeof candidate === 'string') literals.add(candidate);
      else if (Array.isArray(candidate)) candidate.forEach(collectStrings);
    };
    collectStrings(propertyValue);
  }
  return { path, literals, properties, assertions: new Map() };
}

function disabledTestAncestor(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      ['skip', 'todo'].includes(current.expression.name.text)
    ) {
      return true;
    }
  }
  return false;
}

function isRunnableTestCallback(node) {
  const callback = unwrapStaticExpression(node);
  return (
    ts.isArrowFunction(callback) ||
    (ts.isFunctionExpression(callback) && !callback.asteriskToken)
  );
}

function eachTableCall(node) {
  if (
    !ts.isCallExpression(node) ||
    !ts.isCallExpression(node.expression) ||
    node.expression.arguments.length !== 1 ||
    !ts.isPropertyAccessExpression(node.expression.expression) ||
    node.arguments.length !== 2 ||
    !isRunnableTestCallback(node.arguments[1])
  ) {
    return null;
  }
  const eachAccess = node.expression.expression;
  if (
    !ts.isIdentifier(eachAccess.expression) ||
    !['it', 'test'].includes(eachAccess.expression.text) ||
    eachAccess.name.text !== 'each' ||
    disabledTestAncestor(node)
  ) {
    return null;
  }
  return {
    runnerName: eachAccess.expression.text,
    table: unwrapStaticExpression(node.expression.arguments[0]),
    title: unwrapStaticExpression(node.arguments[0]),
    callback: node.arguments[1],
  };
}

function collectBoundAssertions(callback, rowParameter) {
  const assertions = new Map();
  if (!ts.isBlock(callback.body)) return assertions;
  for (const statement of callback.body.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isCallExpression(unwrapStaticExpression(statement.expression))
    ) {
      break;
    }
    const assertion = unwrapStaticExpression(statement.expression);
    if (
      !ts.isPropertyAccessExpression(assertion.expression) ||
      assertion.arguments.length !== 1
    ) {
      break;
    }
    const expectCall = assertion.expression.expression;
    if (
      !ts.isCallExpression(expectCall) ||
      !ts.isIdentifier(expectCall.expression) ||
      expectCall.expression.text !== 'expect' ||
      expectCall.arguments.length !== 1
    ) {
      break;
    }
    const subject = unwrapStaticExpression(expectCall.arguments[0]);
    if (
      !ts.isPropertyAccessExpression(subject) ||
      !ts.isIdentifier(subject.expression) ||
      subject.expression.text !== rowParameter
    ) {
      break;
    }
    const expected = staticTestValue(assertion.arguments[0]);
    if (expected === undefined) break;
    const values = assertions.get(subject.name.text) ?? [];
    values.push({ matcher: assertion.expression.name.text, expected });
    assertions.set(subject.name.text, values);
  }
  return assertions;
}

function bindingNameContains(node, name) {
  if (ts.isIdentifier(node)) return node.text === name;
  if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
    return node.elements.some(
      (element) =>
        ts.isBindingElement(element) && bindingNameContains(element.name, name),
    );
  }
  return false;
}

function importDeclarationFor(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isImportDeclaration(current)) return current;
  }
  return null;
}

function isTrustedTestApiBinding(
  source,
  name,
  allowedModules = ['vitest', 'node:test'],
) {
  const declarations = [];
  const visit = (node) => {
    if (
      (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
      bindingNameContains(node.name, name)
    ) {
      declarations.push(node);
    } else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name?.text === name
    ) {
      declarations.push(node);
    } else if (
      (ts.isImportSpecifier(node) || ts.isImportClause(node)) &&
      node.name?.text === name
    ) {
      declarations.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (declarations.length === 0) return false;
  return declarations.every((declaration) => {
    const importDeclaration = importDeclarationFor(declaration);
    if (!ts.isImportSpecifier(declaration)) return false;
    const importedName =
      declaration.propertyName?.text ?? declaration.name.text;
    const semanticNameMatches =
      name === 'test' || name === 'it'
        ? importedName === 'test' || importedName === 'it'
        : importedName === name;
    return (
      importDeclaration &&
      !importDeclaration.importClause?.isTypeOnly &&
      !declaration.isTypeOnly &&
      semanticNameMatches &&
      ts.isStringLiteral(importDeclaration.moduleSpecifier) &&
      allowedModules.includes(importDeclaration.moduleSpecifier.text)
    );
  });
}

function isSafeEvidenceImport(statement) {
  if (!ts.isStringLiteral(statement.moduleSpecifier)) return false;
  const clause = statement.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const allowedValueImports =
    statement.moduleSpecifier.text === 'vitest'
      ? new Set(['expect', 'it', 'test'])
      : statement.moduleSpecifier.text === 'node:test'
        ? new Set(['it', 'test'])
        : null;
  return Boolean(
    allowedValueImports &&
    !clause.name &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.every((specifier) => {
      if (specifier.isTypeOnly) return true;
      const importedName = specifier.propertyName?.text ?? specifier.name.text;
      return allowedValueImports.has(importedName);
    }),
  );
}

function collectTestIndex(testRoots) {
  const occurrences = new Map();
  const activeTestIds = new Set();
  const objectRows = new Map();
  for (const root of testRoots) {
    for (const path of collectTypeScriptFiles(root)) {
      if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)) continue;
      const source = ts.createSourceFile(
        path,
        readFileSync(path, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const trustedTestBindings = Object.freeze({
        it: isTrustedTestApiBinding(source, 'it'),
        test: isTrustedTestApiBinding(source, 'test'),
        itEach: isTrustedTestApiBinding(source, 'it', ['vitest']),
        testEach: isTrustedTestApiBinding(source, 'test', ['vitest']),
        expect: isTrustedTestApiBinding(source, 'expect', ['vitest']),
      });
      const sourceActiveTestIds = new Set();
      const sourceObjectRows = new Map();
      const collectOccurrences = (node) => {
        if (
          ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node)
        ) {
          const values = occurrences.get(node.text) ?? [];
          values.push(path);
          occurrences.set(node.text, values);
        }
        ts.forEachChild(node, collectOccurrences);
      };
      collectOccurrences(source);

      const registerActiveCall = (node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          ['it', 'test'].includes(node.expression.text) &&
          trustedTestBindings[node.expression.text] &&
          node.arguments.length === 2 &&
          isRunnableTestCallback(node.arguments.at(-1)) &&
          !disabledTestAncestor(node)
        ) {
          const title =
            node.arguments[0] && unwrapStaticExpression(node.arguments[0]);
          if (
            title &&
            (ts.isStringLiteral(title) ||
              ts.isNoSubstitutionTemplateLiteral(title))
          ) {
            sourceActiveTestIds.add(title.text);
            return true;
          }
        }
        const each = eachTableCall(node);
        if (
          each &&
          trustedTestBindings[`${each.runnerName}Each`] &&
          trustedTestBindings.expect
        ) {
          const title =
            (ts.isStringLiteral(each.title) ||
              ts.isNoSubstitutionTemplateLiteral(each.title)) &&
            each.title.text;
          const rows = ts.isArrayLiteralExpression(each.table)
            ? each.table.elements.map((element) => staticTestRow(element, path))
            : null;
          const callback = unwrapStaticExpression(each.callback);
          const rowParameter =
            (ts.isArrowFunction(callback) ||
              ts.isFunctionExpression(callback)) &&
            callback.parameters.length > 0 &&
            ts.isIdentifier(callback.parameters[0].name)
              ? callback.parameters[0].name.text
              : null;
          if (title === '$testId' && rows?.every(Boolean)) {
            const assertions = rowParameter
              ? collectBoundAssertions(callback, rowParameter)
              : new Map();
            for (const row of rows) {
              row.assertions = assertions;
              const testId = row.properties.get('testId');
              if (typeof testId === 'string') sourceActiveTestIds.add(testId);
              for (const literal of row.literals) {
                const indexed = sourceObjectRows.get(literal) ?? [];
                indexed.push(row);
                sourceObjectRows.set(literal, indexed);
              }
            }
            return true;
          }
        }
        return false;
      };

      const walkReachableStatements = (statements) => {
        for (const statement of statements) {
          if (
            ts.isInterfaceDeclaration(statement) ||
            ts.isTypeAliasDeclaration(statement) ||
            ts.isEmptyStatement(statement)
          ) {
            continue;
          }
          if (ts.isImportDeclaration(statement)) {
            if (isSafeEvidenceImport(statement)) continue;
            return false;
          }
          if (!ts.isExpressionStatement(statement)) return false;
          const expression = unwrapStaticExpression(statement.expression);
          if (
            !ts.isCallExpression(expression) ||
            !registerActiveCall(expression)
          )
            return false;
        }
        return true;
      };
      if (walkReachableStatements(source.statements)) {
        for (const testId of sourceActiveTestIds) activeTestIds.add(testId);
        for (const [literal, rows] of sourceObjectRows) {
          const indexed = objectRows.get(literal) ?? [];
          indexed.push(...rows);
          objectRows.set(literal, indexed);
        }
      }
    }
  }
  return { occurrences, activeTestIds, objectRows };
}

function testRootForSymbol(repoRoot, logicalPath, mappings) {
  const matches = mappings
    .filter(
      ([prefix]) =>
        logicalPath === prefix || logicalPath.startsWith(`${prefix}/`),
    )
    .sort((left, right) => right[0].length - left[0].length);
  if (matches.length !== 1) fail('TEST_ROOT_NOT_FOUND', logicalPath);
  try {
    return realpathSync(resolve(repoRoot, matches[0][1]));
  } catch {
    fail('TEST_ROOT_NOT_FOUND', matches[0][1]);
  }
}

function assertTestEvidence(registration, repoRoot, mappings, testIndex) {
  const { path: logicalPath } = parseImplementationSymbol(
    registration.implementationSymbol,
  );
  const expectedRoot = testRootForSymbol(repoRoot, logicalPath, mappings);
  for (const testId of registration.testIds) {
    const occurrences = testIndex.occurrences.get(testId) ?? [];
    if (
      occurrences.length !== 1 ||
      !isWithin(expectedRoot, occurrences[0]) ||
      !testIndex.activeTestIds.has(testId)
    ) {
      fail(
        'TEST_EVIDENCE_NOT_FOUND',
        `${testId} occurred ${occurrences.length} times in the allowed test roots`,
      );
    }
  }
}

function exactDecisionEdges(profile) {
  const edges = new Map();
  for (const decision of profile.decisions ?? []) {
    for (const guard of decision.guards ?? []) {
      const edgeId =
        typeof guard.edgeId === 'string'
          ? guard.edgeId
          : typeof guard.id === 'string'
            ? guard.id
            : null;
      if (edgeId) {
        edges.set(edgeId, {
          guard: guard.label,
          targetNodeId: guard.target,
        });
      }
    }
  }
  return edges;
}

function assertDecisionEvidence(registration, decisionEdges, testIndex) {
  for (const algorithmId of registration.algorithmIds) {
    const decision = decisionEdges.get(algorithmId);
    if (!decision) continue;
    const hasCaseRow = registration.testIds.some((testId) =>
      (testIndex.objectRows.get(algorithmId) ?? []).some(
        (row) =>
          row.properties.get('algorithmId') === algorithmId &&
          row.properties.get('testId') === testId &&
          row.properties.get('guard') === decision.guard &&
          row.properties.get('targetNodeId') === decision.targetNodeId,
      ),
    );
    if (!hasCaseRow) {
      fail(
        'DECISION_EDGE_EVIDENCE_MISSING',
        `${algorithmId} is not paired with its test ID in one static case row`,
      );
    }
  }
}

function assertLoopEvidence(registration, loopsById, testIndex) {
  for (const algorithmId of registration.algorithmIds) {
    const loop = loopsById.get(algorithmId);
    if (!loop) continue;
    const expectedByProperty = new Map([
      ['counter', String(loop.counter)],
      ['limit', String(loop.limit)],
      ['deadline', String(loop.deadline)],
      ['stopTargets', loop.stopTargets.map(String)],
      ['exhaustionResults', loop.exhaustionResults.map(String)],
    ]);
    const caseRow = (testIndex.objectRows.get(algorithmId) ?? []).find(
      (row) =>
        registration.testIds.some(
          (testId) => row.properties.get('testId') === testId,
        ) &&
        [...expectedByProperty].every(
          ([property, expected]) =>
            JSON.stringify(row.properties.get(property)) ===
            JSON.stringify(expected),
        ),
    );
    if (!caseRow) {
      fail(
        'LOOP_EXHAUSTION_EVIDENCE_MISSING',
        `${algorithmId} lacks one complete static loop case row`,
      );
    }
    if (
      [...expectedByProperty].some(([property, expected]) =>
        (caseRow.assertions.get(property) ?? []).every(
          (assertion) =>
            !['toBe', 'toEqual', 'toStrictEqual'].includes(assertion.matcher) ||
            (Array.isArray(expected) && assertion.matcher === 'toBe') ||
            JSON.stringify(assertion.expected) !== JSON.stringify(expected),
        ),
      )
    ) {
      fail(
        'LOOP_EXHAUSTION_EVIDENCE_MISSING',
        `${algorithmId} does not assert every loop contract field`,
      );
    }
  }
}

export function discoverCoverageEvidence(options = {}) {
  const repoRoot = realpathSync(
    resolve(options.repoRoot ?? resolve(import.meta.dirname, '../..')),
  );
  const registrationRoots = existingRoots(
    repoRoot,
    options.registrationRoots ?? DEFAULT_REGISTRATION_ROOTS,
  );
  const moduleContractsPath = realpathSync(
    resolve(
      repoRoot,
      options.moduleContractsPath ?? DEFAULT_MODULE_CONTRACTS_PATH,
    ),
  );
  const anchorRoots = [
    ...registrationRoots,
    ...existingRoots(repoRoot, options.anchorRoots ?? DEFAULT_ANCHOR_ROOTS),
  ];
  if (
    !isWithin(repoRoot, moduleContractsPath) ||
    !anchorRoots.some((root) => isWithin(root, moduleContractsPath))
  ) {
    fail(
      'COVERAGE_PATH_OUTSIDE_ALLOWLIST',
      options.moduleContractsPath ?? DEFAULT_MODULE_CONTRACTS_PATH,
    );
  }
  const sourceFiles = [
    ...new Set([
      moduleContractsPath,
      ...registrationRoots.flatMap(collectTypeScriptFiles),
    ]),
  ];
  const program = ts.createProgram(sourceFiles, {
    allowJs: false,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
  });
  const checker = program.getTypeChecker();
  const registrations = [];
  const coverageExports = [];
  for (const path of sourceFiles.sort()) {
    if (path === moduleContractsPath) continue;
    const sourceFile = program.getSourceFile(path);
    if (!sourceFile) continue;
    for (const statement of sourceFile.statements) {
      if (!ts.isVariableStatement(statement) || !hasExportModifier(statement))
        continue;
      for (const declaration of statement.declarationList.declarations) {
        const coverage = extractCoverageExport(
          declaration,
          sourceFile,
          checker,
          moduleContractsPath,
        );
        if (!coverage) continue;
        coverageExports.push(
          `${relative(repoRoot, path)}#${coverage.exportName}`,
        );
        registrations.push(...coverage.registrations);
      }
    }
  }

  const testMappings =
    options.testRootByImplementationPrefix ?? DEFAULT_TEST_ROOTS;
  const testRoots = existingRoots(
    repoRoot,
    testMappings.map(([, root]) => root),
  );
  const testIndex = collectTestIndex(testRoots);
  const profile =
    options.profile ??
    JSON.parse(readFileSync(join(repoRoot, PROFILE_RELATIVE_PATH), 'utf8'));
  const decisionEdges = exactDecisionEdges(profile);
  const inventory = buildPhysicalInventory(profile);
  const loopsById = new Map(
    inventory
      .filter((row) => row.kind === 'LOOP')
      .map((row) => [row.algorithmId, row.loopEvidence]),
  );
  const inventoryByRawId = new Map();
  for (const row of inventory) {
    const rows = inventoryByRawId.get(row.algorithmId) ?? [];
    rows.push(row);
    inventoryByRawId.set(row.algorithmId, rows);
  }
  const symbolCache = new Map();
  const canonicalPairs = new Set();
  const declaredTestIds = new Set();
  for (const registration of registrations) {
    const parsed = parseImplementationSymbol(registration.implementationSymbol);
    const implementationPath = resolveImplementationPath(
      repoRoot,
      parsed.path,
      registrationRoots,
    );
    let implementationSource = symbolCache.get(implementationPath);
    if (!implementationSource) {
      implementationSource = ts.createSourceFile(
        implementationPath,
        readFileSync(implementationPath, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      symbolCache.set(implementationPath, implementationSource);
    }
    const exportKind = sourceExportKind(
      implementationSource,
      parsed.exportName,
    );
    if (!exportKind) {
      fail(
        'IMPLEMENTATION_SYMBOL_NOT_FOUND',
        registration.implementationSymbol,
      );
    }
    const requiresValue = registration.algorithmIds.some((algorithmId) =>
      (inventoryByRawId.get(algorithmId) ?? []).some(
        (row) => row.disposition === 'EXECUTABLE',
      ),
    );
    if (requiresValue && exportKind !== 'VALUE') {
      fail(
        'IMPLEMENTATION_SYMBOL_NOT_VALUE',
        registration.implementationSymbol,
      );
    }
    const canonicalSymbol = `${implementationPath}#${parsed.exportName}`;
    for (const algorithmId of registration.algorithmIds) {
      const pair = `${algorithmId}\0${canonicalSymbol}`;
      if (canonicalPairs.has(pair)) {
        fail('DUPLICATE_REGISTRATION', `${algorithmId} at ${canonicalSymbol}`);
      }
      canonicalPairs.add(pair);
    }
    for (const testId of registration.testIds) {
      if (declaredTestIds.has(testId)) fail('DUPLICATE_TEST_ID', testId);
      declaredTestIds.add(testId);
    }
    assertTestEvidence(registration, repoRoot, testMappings, testIndex);
    assertDecisionEvidence(registration, decisionEdges, testIndex);
    assertLoopEvidence(registration, loopsById, testIndex);
  }
  const evidence = Object.freeze({
    registrations: Object.freeze(registrations),
    coverageExports: Object.freeze(coverageExports),
    testIds: new Set(
      registrations.flatMap((registration) => registration.testIds),
    ),
  });
  VERIFIED_COVERAGE_EVIDENCE.add(evidence);
  return evidence;
}

function registrationsByInventoryKey(inventory, registrations) {
  const rowsByRawId = new Map();
  for (const row of inventory) {
    const rows = rowsByRawId.get(row.algorithmId) ?? [];
    rows.push(row);
    rowsByRawId.set(row.algorithmId, rows);
  }
  const byKey = new Map();
  const pairs = new Set();
  const testIds = new Set();
  for (const registration of registrations) {
    if (
      !registration ||
      !Array.isArray(registration.algorithmIds) ||
      registration.algorithmIds.length === 0 ||
      new Set(registration.algorithmIds).size !==
        registration.algorithmIds.length ||
      registration.algorithmIds.some(
        (algorithmId) => typeof algorithmId !== 'string' || algorithmId === '',
      ) ||
      !Array.isArray(registration.testIds) ||
      registration.testIds.length === 0 ||
      new Set(registration.testIds).size !== registration.testIds.length ||
      registration.testIds.some(
        (testId) => typeof testId !== 'string' || testId === '',
      )
    ) {
      fail(
        'COVERAGE_REGISTRATION_INVALID',
        'IDs must be unique nonempty strings',
      );
    }
    parseImplementationSymbol(registration.implementationSymbol);
    const pairKeyPrefix = registration.implementationSymbol;
    for (const algorithmId of registration.algorithmIds) {
      const rows = rowsByRawId.get(algorithmId) ?? [];
      if (rows.length === 0) fail('UNKNOWN_ALGORITHM_ID', algorithmId);
      if (rows.length !== 1) {
        fail(
          'AMBIGUOUS_COMPOSITE_COVERAGE_IDENTITY',
          `${algorithmId} maps to ${rows.map(inventoryKey).join(', ')}`,
        );
      }
      if (rows[0].disposition === 'DISABLED_BY_PROFILE') {
        fail('DISABLED_ROW_HAS_REGISTRATION', inventoryKey(rows[0]));
      }
      const pairKey = `${algorithmId}\0${pairKeyPrefix}`;
      if (pairs.has(pairKey)) {
        fail('DUPLICATE_REGISTRATION', `${algorithmId} at ${pairKeyPrefix}`);
      }
      pairs.add(pairKey);
      const key = inventoryKey(rows[0]);
      const values = byKey.get(key) ?? [];
      values.push(registration);
      byKey.set(key, values);
    }
    for (const testId of registration.testIds) {
      if (testIds.has(testId)) fail('DUPLICATE_TEST_ID', testId);
      testIds.add(testId);
    }
  }
  return byKey;
}

export function summarizeCurrentCoverageGaps(inventory, registrations) {
  const byKey = registrationsByInventoryKey(inventory, registrations);
  const missing = inventory.filter(
    (row) =>
      row.disposition !== 'DISABLED_BY_PROFILE' &&
      (byKey.get(inventoryKey(row))?.length ?? 0) === 0,
  );
  const countBy = (field, values) =>
    Object.fromEntries(
      values.map((value) => [
        value,
        missing.filter((row) => row[field] === value).length,
      ]),
    );
  return Object.freeze({
    missingCount: missing.length,
    byKind: Object.freeze(
      countBy('kind', ['NODE', 'EDGE', 'LOOP', 'PASSIVE_CONTRACT']),
    ),
    byDisposition: Object.freeze(
      countBy('disposition', ['EXECUTABLE', 'CONTRACT_ASSERTED']),
    ),
  });
}

/**
 * FC-42-08: one exact delivery slice for every physical row.
 *
 * The base comes from the row's module. `overrides` is the reviewed
 * client-observable carve-out, defaulting to the frozen literal — it is passed
 * in rather than read here so a test can state an override the committed list
 * does not contain, and so the committed list can never be quietly widened by
 * an inference made at this call site.
 *
 * The override may only move a row LATER. A row pulled earlier would let a slice
 * claim work its plan has not delivered, which is the opposite of what the
 * assignment exists to constrain — and an override that lands on the row's own
 * base is not a move at all, so it is rejected under the same rule rather than
 * accepted as a harmless no-op.
 */
export function buildDeliverySliceByInventoryKey(
  inventory,
  overrides = PLAN_45_CLIENT_OBSERVABLE_DELIVERY_SLICE_OVERRIDES,
) {
  const assignment = new Map();
  for (const row of inventory) {
    const key = inventoryKey(row);
    if (assignment.has(key)) fail('DUPLICATE_INVENTORY_KEY', key);
    const base = BASE_DELIVERY_SLICE_BY_MODULE[row.module];
    if (base === undefined) {
      fail(
        'DELIVERY_SLICE_BASE_UNRESOLVED',
        `${key} has module ${String(row.module)}`,
      );
    }
    assignment.set(key, base);
  }
  const applied = new Set();
  for (const entry of overrides) {
    const [key, slice] = entry;
    if (applied.has(key)) fail('DELIVERY_SLICE_OVERRIDE_DUPLICATE', key);
    applied.add(key);
    if (!assignment.has(key)) {
      fail('DELIVERY_SLICE_OVERRIDE_UNKNOWN_KEY', key);
    }
    if (typeof slice !== 'string' || !(slice in SLICE_ORDER)) {
      fail('DELIVERY_SLICE_OVERRIDE_INVALID', `${key} -> ${String(slice)}`);
    }
    const base = assignment.get(key);
    if (SLICE_ORDER[slice] <= SLICE_ORDER[base]) {
      fail(
        'DELIVERY_SLICE_OVERRIDE_NOT_LATER',
        `${key} cannot move from ${base} to ${slice}`,
      );
    }
    assignment.set(key, slice);
  }
  return assignment;
}

/**
 * The committed generated artifact: one exhaustive row per inventory key,
 * carrying its reviewed delivery slice alongside whatever registrations the
 * join found. Deterministic and free of timestamps so the file is reviewable as
 * a diff rather than as noise.
 */
export function buildCoverageArtifact({
  inventory,
  registrations,
  deliverySliceByInventoryKey,
  report,
}) {
  const joined = validateImplementationCoverage({
    inventory,
    registrations,
    mode: 'INVENTORY_ONLY',
  });
  const deliverySliceCounts = {
    PLAN_42: 0,
    PLAN_43: 0,
    PLAN_44: 0,
    PLAN_45: 0,
  };
  const kindCounts = { NODE: 0, EDGE: 0, LOOP: 0, PASSIVE_CONTRACT: 0 };
  const dispositions = {
    EXECUTABLE: 0,
    CONTRACT_ASSERTED: 0,
    DISABLED_BY_PROFILE: 0,
  };
  const rows = joined.rows.map((row) => {
    const deliverySlice = deliverySliceByInventoryKey.get(row.inventoryKey);
    if (typeof deliverySlice !== 'string' || !(deliverySlice in SLICE_ORDER)) {
      fail('DELIVERY_SLICE_ASSIGNMENT_UNRESOLVED', row.inventoryKey);
    }
    deliverySliceCounts[deliverySlice] += 1;
    kindCounts[row.kind] += 1;
    dispositions[row.disposition] += 1;
    const projected = {
      algorithmId: row.algorithmId,
      kind: row.kind,
      disposition: row.disposition,
      module: row.module,
      inventoryKey: row.inventoryKey,
      deliverySlice,
      implementationSymbols: [...row.implementationSymbols],
      testIds: [...row.testIds],
    };
    for (const field of [
      'sourceNodeId',
      'targetNodeId',
      'guard',
      'profileRule',
    ]) {
      if (row[field] !== undefined) projected[field] = row[field];
    }
    return projected;
  });
  return {
    generatedBy: 'scripts/design-agent/validate-implementation-coverage.mjs',
    mode: report.mode,
    ok: report.ok,
    rowCount: rows.length,
    kindCounts,
    dispositions,
    deliverySliceCounts,
    findings: report.findings.map((finding) => ({ ...finding })),
    rows,
  };
}

export function validateImplementationCoverage(input) {
  const inventory = input.inventory ?? [];
  const mode = input.mode ?? 'COMPLETE';
  const keys = new Set(inventory.map(inventoryKey));
  if (keys.size !== inventory.length) {
    fail(
      'DUPLICATE_INVENTORY_KEY',
      'inventory contains duplicate composite keys',
    );
  }
  if (mode === 'INVENTORY_ONLY') {
    const registrations = input.registrations ?? [];
    const byKey =
      registrations.length === 0
        ? new Map()
        : registrationsByInventoryKey(inventory, registrations);
    return Object.freeze({
      ok: true,
      mode,
      inventoryCount: inventory.length,
      rowCount: inventory.length,
      kindCounts: FROZEN_COUNTS,
      rows: Object.freeze(
        inventory.map((row) => {
          const rowRegistrations = byKey.get(inventoryKey(row)) ?? [];
          return Object.freeze({
            ...row,
            inventoryKey: inventoryKey(row),
            implementationSymbols: Object.freeze(
              rowRegistrations.map(
                (registration) => registration.implementationSymbol,
              ),
            ),
            testIds: Object.freeze(
              rowRegistrations.flatMap((registration) => registration.testIds),
            ),
          });
        }),
      ),
      findings: [],
    });
  }
  const sliceMap = input.deliverySliceByInventoryKey;
  if (
    !(sliceMap instanceof Map) ||
    inventory.some((row) => !sliceMap.has(inventoryKey(row)))
  ) {
    fail(
      'DELIVERY_SLICE_ASSIGNMENT_UNRESOLVED',
      'the frozen plans do not define a complete unambiguous PLAN_45 assignment',
    );
  }
  const evidence = input.evidence;
  if (
    !evidence ||
    typeof evidence !== 'object' ||
    !VERIFIED_COVERAGE_EVIDENCE.has(evidence)
  ) {
    fail(
      'COVERAGE_EVIDENCE_PROVENANCE_REQUIRED',
      'staged validation requires evidence returned by AST discovery',
    );
  }
  const registrations = evidence.registrations;
  const byKey = registrationsByInventoryKey(inventory, registrations);
  const modeOrder =
    mode === 'COMPLETE' ? SLICE_ORDER.PLAN_45 : SLICE_ORDER[mode];
  if (modeOrder === undefined) fail('COVERAGE_MODE_INVALID', String(mode));
  const findings = [];
  for (const row of inventory) {
    const deliverySlice = sliceMap.get(inventoryKey(row));
    if (!(deliverySlice in SLICE_ORDER)) {
      fail('DELIVERY_SLICE_ASSIGNMENT_UNRESOLVED', inventoryKey(row));
    }
    const rowRegistrations = byKey.get(inventoryKey(row)) ?? [];
    if (
      row.disposition === 'DISABLED_BY_PROFILE' &&
      rowRegistrations.length > 0
    ) {
      fail('DISABLED_ROW_HAS_REGISTRATION', inventoryKey(row));
    }
    if (SLICE_ORDER[deliverySlice] > modeOrder) {
      if (rowRegistrations.length > 0) {
        fail('LATER_SLICE_REGISTRATION_PRESENT', inventoryKey(row));
      }
      continue;
    }
    if (
      row.disposition !== 'DISABLED_BY_PROFILE' &&
      rowRegistrations.length === 0
    ) {
      findings.push({
        code: 'MISSING_IMPLEMENTATION_REGISTRATION',
        inventoryKey: inventoryKey(row),
        deliverySlice,
      });
      continue;
    }
  }
  return Object.freeze({
    ok: findings.length === 0,
    mode,
    inventoryCount: inventory.length,
    findings: Object.freeze(findings),
  });
}

function readProfile(repoRoot) {
  const profile = JSON.parse(
    readFileSync(join(repoRoot, PROFILE_RELATIVE_PATH), 'utf8'),
  );
  assertCatalogProjection(
    profile,
    join(repoRoot, SCENE_RELATIVE_PATH),
    join(repoRoot, MANIFEST_RELATIVE_PATH),
  );
  return profile;
}

function modeFromArguments(argv) {
  const flags = argv.filter((argument) => argument.startsWith('--'));
  if (flags.length !== 1) fail('COVERAGE_MODE_INVALID', flags.join(','));
  if (flags[0] === '--inventory-only') return 'INVENTORY_ONLY';
  if (flags[0] === '--complete') return 'COMPLETE';
  if (flags[0] === '--through' && argv.length === 2) return argv[1];
  if (flags[0] === '--through-plan43') return 'PLAN_43';
  if (flags[0] === '--through-plan44') return 'PLAN_44';
  fail('COVERAGE_MODE_INVALID', argv.join(' '));
}

export function runCli(
  argv = process.argv.slice(2),
  repoRoot = resolve(import.meta.dirname, '../..'),
) {
  const profile = readProfile(repoRoot);
  const inventory = buildPhysicalInventory(profile);
  const mode = modeFromArguments(argv);
  const evidence = discoverCoverageEvidence({ repoRoot, profile });
  if (mode === 'INVENTORY_ONLY') {
    const report = validateInventoryOnly(profile, evidence);
    process.stdout.write(
      `${JSON.stringify({
        ok: report.ok,
        mode,
        rowCount: report.inventoryCount,
        counts: FROZEN_COUNTS,
        dispositions: {
          EXECUTABLE: inventory.filter(
            (row) => row.disposition === 'EXECUTABLE',
          ).length,
          CONTRACT_ASSERTED: inventory.filter(
            (row) => row.disposition === 'CONTRACT_ASSERTED',
          ).length,
          DISABLED_BY_PROFILE: inventory.filter(
            (row) => row.disposition === 'DISABLED_BY_PROFILE',
          ).length,
        },
      })}\n`,
    );
    return report;
  }

  const deliverySliceByInventoryKey =
    buildDeliverySliceByInventoryKey(inventory);
  const report = validateImplementationCoverage({
    inventory,
    mode,
    deliverySliceByInventoryKey,
    evidence,
  });
  const artifact = buildCoverageArtifact({
    inventory,
    registrations: evidence.registrations,
    deliverySliceByInventoryKey,
    report,
  });
  writeFileSync(
    join(repoRoot, COVERAGE_OUTPUT_RELATIVE_PATH),
    `${JSON.stringify(artifact, null, 2)}\n`,
  );
  process.stdout.write(
    `${JSON.stringify({
      ok: report.ok,
      mode,
      rowCount: report.inventoryCount,
      counts: FROZEN_COUNTS,
      dispositions: artifact.dispositions,
      deliverySlices: artifact.deliverySliceCounts,
      findingCount: report.findings.length,
      artifact: COVERAGE_OUTPUT_RELATIVE_PATH,
    })}\n`,
  );
  return report;
}

const isMain =
  process.argv[1] &&
  realpathSync(process.argv[1]) ===
    realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    // A report with findings is a real, useful result: the assignment resolved
    // and the artifact was written, and what remains red is the codebase not
    // yet covering every row. It still exits non-zero — `--complete` never
    // treats a partial state as completion.
    if (runCli().ok === false) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
