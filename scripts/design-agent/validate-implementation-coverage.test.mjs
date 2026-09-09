import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

import {
  PLAN_45_CLIENT_OBSERVABLE_DELIVERY_SLICE_OVERRIDES,
  PLAN_45_CLIENT_OBSERVABLE_INVENTORY_KEYS,
} from './plan45-client-observable-rows.mjs';
import {
  BASE_DELIVERY_SLICE_BY_MODULE,
  CoverageInvariantError,
  DEFAULT_REGISTRATION_ROOTS,
  DEFAULT_TEST_ROOTS,
  buildCoverageArtifact,
  buildDeliverySliceByInventoryKey,
  buildPhysicalInventory,
  discoverCoverageEvidence,
  inventoryKey,
  summarizeCurrentCoverageGaps,
  validateImplementationCoverage,
  validateInventoryOnly,
} from './validate-implementation-coverage.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const PROFILE_PATH = join(
  REPO_ROOT,
  'docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json',
);
const PROFILE = JSON.parse(readFileSync(PROFILE_PATH, 'utf8'));

test('builds the exhaustive frozen physical inventory', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  assert.equal(inventory.length, 4_784);
  assert.deepEqual(
    Object.fromEntries(
      ['NODE', 'EDGE', 'LOOP', 'PASSIVE_CONTRACT'].map((kind) => [
        kind,
        inventory.filter((row) => row.kind === kind).length,
      ]),
    ),
    { NODE: 1_313, EDGE: 3_253, LOOP: 201, PASSIVE_CONTRACT: 17 },
  );
  assert.deepEqual(
    Object.fromEntries(
      ['EXECUTABLE', 'CONTRACT_ASSERTED', 'DISABLED_BY_PROFILE'].map(
        (disposition) => [
          disposition,
          inventory.filter((row) => row.disposition === disposition).length,
        ],
      ),
    ),
    {
      EXECUTABLE: 1_656,
      CONTRACT_ASSERTED: 42,
      DISABLED_BY_PROFILE: 3_086,
    },
  );
  assert.equal(new Set(inventory.map(inventoryKey)).size, 4_784);
  assert.equal(inventory[0].kind, 'NODE');
  assert.equal(inventory[1_313].kind, 'EDGE');
  assert.equal(inventory[1_313 + 3_253].kind, 'LOOP');
  assert.equal(inventory.at(-1).kind, 'PASSIVE_CONTRACT');
});

test('rejects duplicate physical rows and stale topology', () => {
  const duplicate = structuredClone(PROFILE);
  duplicate.nodes[1].id = duplicate.nodes[0].id;
  assert.throws(
    () => buildPhysicalInventory(duplicate),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DUPLICATE_INVENTORY_KEY',
  );

  const stale = structuredClone(PROFILE);
  stale.edges[0].source = 'alg2_missing_source';
  assert.throws(
    () => buildPhysicalInventory(stale),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'STALE_EDGE_TOPOLOGY',
  );
});

test('discovers static registrations and their evidence without executing product modules', () => {
  assert(DEFAULT_REGISTRATION_ROOTS.includes('packages/client/product'));
  assert.deepEqual(
    DEFAULT_TEST_ROOTS.find(([prefix]) => prefix === 'packages/client/product'),
    ['packages/client/product', 'packages/client/product/__tests__'],
  );
  delete globalThis.__coverageModuleExecuted;
  const discovered = discoverCoverageEvidence({ repoRoot: REPO_ROOT });
  assert.equal(discovered.registrations.length, 22);
  assert.equal(
    discovered.registrations.reduce(
      (count, registration) => count + registration.algorithmIds.length,
      0,
    ),
    49,
  );
  assert.equal(discovered.testIds.size, 23);
  assert.deepEqual(
    summarizeCurrentCoverageGaps(
      buildPhysicalInventory(PROFILE),
      discovered.registrations,
    ),
    {
      missingCount: 1_650,
      byKind: { NODE: 483, EDGE: 1_098, LOOP: 52, PASSIVE_CONTRACT: 17 },
      byDisposition: { EXECUTABLE: 1_609, CONTRACT_ASSERTED: 41 },
    },
  );
  assert.equal(globalThis.__coverageModuleExecuted, undefined);
});

test('AST discovery rejects dynamic coverage values, accessors, spreads and calls', () => {
  for (const [name, initializer] of [
    [
      'missing Object.freeze',
      `[] satisfies readonly ImplementationCoverageRegistrationV1[]`,
    ],
    [
      'spread',
      `Object.freeze([{ ...base, algorithmIds: ['alg2_m_start'], implementationSymbol: 'fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
    ],
    [
      'accessor',
      `Object.freeze([{ get algorithmIds() { return ['alg2_m_start'] }, implementationSymbol: 'fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
    ],
    [
      'identifier',
      `Object.freeze([{ algorithmIds: ids, implementationSymbol: 'fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
    ],
    [
      'call',
      `Object.freeze([{ algorithmIds: makeIds(), implementationSymbol: 'fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
    ],
  ]) {
    const fixtureRoot = makeDiscoveryFixture(initializer);
    assert.throws(
      () =>
        discoverCoverageEvidence({
          repoRoot: fixtureRoot,
          registrationRoots: ['src'],
          testRootByImplementationPrefix: [['src', 'tests']],
          moduleContractsPath: 'src/module-contracts.ts',
        }),
      (error) =>
        error instanceof CoverageInvariantError &&
        error.code === 'COVERAGE_REGISTRATION_NOT_STATIC',
      name,
    );
  }
});

test('AST discovery rejects mutable, shadowed, aliased, empty and type-only evidence', () => {
  const validInitializer = `Object.freeze([{ algorithmIds: ['alg2_m_start'], implementationSymbol: 'src/fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`;
  const attacks = [
    {
      name: 'mutable export',
      mutate(root) {
        const path = join(root, 'src/coverage.ts');
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace(
            'export const COVERAGE',
            'export let COVERAGE',
          ),
        );
      },
      code: 'COVERAGE_REGISTRATION_NOT_STATIC',
    },
    {
      name: 'shadowed Object',
      mutate(root) {
        const path = join(root, 'src/coverage.ts');
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace(
            'export const COVERAGE',
            'const Object = { freeze: <T>(value: T) => value }; export const COVERAGE',
          ),
        );
      },
      code: 'COVERAGE_REGISTRATION_NOT_STATIC',
    },
    {
      name: 'non-readonly satisfies type',
      initializer: validInitializer.replace(
        'readonly ImplementationCoverageRegistrationV1[]',
        'ImplementationCoverageRegistrationV1[]',
      ),
      code: 'COVERAGE_REGISTRATION_TYPE_MISMATCH',
    },
    {
      name: 'empty test ids',
      initializer: validInitializer.replace("['fixture:test']", '[]'),
      code: 'COVERAGE_REGISTRATION_NOT_STATIC',
    },
    {
      name: 'duplicate algorithm ids',
      initializer: validInitializer.replace(
        "['alg2_m_start']",
        "['alg2_m_start', 'alg2_m_start']",
      ),
      code: 'COVERAGE_REGISTRATION_NOT_STATIC',
    },
    {
      name: 'noncanonical implementation path',
      initializer: validInitializer.replace(
        'src/fixture.ts',
        'src/./fixture.ts',
      ),
      code: 'IMPLEMENTATION_SYMBOL_INVALID',
    },
    {
      name: 'missing implementation source',
      initializer: validInitializer.replace('src/fixture.ts', 'src/missing.ts'),
      code: 'IMPLEMENTATION_SYMBOL_NOT_FOUND',
    },
    {
      name: 'type-only executable implementation',
      mutate(root) {
        writeFileSync(
          join(root, 'src/fixture.ts'),
          'export interface implementation {}\n',
        );
      },
      code: 'IMPLEMENTATION_SYMBOL_NOT_VALUE',
    },
    {
      name: 'ambient executable implementation',
      mutate(root) {
        writeFileSync(
          join(root, 'src/fixture.ts'),
          'export declare function implementation(): void;\n',
        );
      },
      code: 'IMPLEMENTATION_SYMBOL_NOT_VALUE',
    },
  ];
  for (const attack of attacks) {
    const root = makeDiscoveryFixture(attack.initializer ?? validInitializer);
    attack.mutate?.(root);
    assert.throws(
      () => discoverFixture(root),
      (error) =>
        error instanceof CoverageInvariantError && error.code === attack.code,
      attack.name,
    );
  }
});

test('AST discovery rejects a module-contract symlink outside the repository', () => {
  const root = makeDiscoveryFixture(
    `Object.freeze([{ algorithmIds: ['alg2_m_start'], implementationSymbol: 'src/fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
  );
  const outside = mkdtempSync(join(tmpdir(), 'design-agent-contract-outside-'));
  const outsideContract = join(outside, 'module-contracts.ts');
  writeFileSync(
    outsideContract,
    'export type ImplementationCoverageRegistrationV1 = never;\n',
  );
  const contractPath = join(root, 'src/module-contracts.ts');
  unlinkSync(contractPath);
  symlinkSync(outsideContract, contractPath);
  assert.throws(
    () => discoverFixture(root),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'COVERAGE_PATH_OUTSIDE_ALLOWLIST',
  );
});

test('test evidence must be active, unique, and decision-bound', () => {
  const initializer = `Object.freeze([{ algorithmIds: ['alg2_m_start'], implementationSymbol: 'src/fixture.ts#implementation', testIds: ['fixture:test'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`;
  for (const [name, source] of [
    ['dead literal', "const dead = 'fixture:test';\n"],
    ['skipped test', "test.skip('fixture:test', () => {});\n"],
    [
      'locally shadowed test API',
      "function test() {} test('fixture:test', () => {});\n",
    ],
    [
      'type-only test API import',
      "import type test from 'node:test'; test('fixture:test', () => {});\n",
    ],
    [
      'wrong semantic test API import',
      "import { describe as test } from 'vitest'; test('fixture:test', () => {});\n",
    ],
    [
      'node test cannot provide table or expect evidence',
      `
        import { expect, test } from 'node:test';
        const cases = Object.freeze([{ testId: 'fixture:test' }]);
        test.each(cases)('$testId', () => {});
      `,
    ],
    [
      'test registration in dead control flow',
      "if (false) { test('fixture:test', () => {}); }\n",
    ],
    [
      'test disabled through options',
      "test('fixture:test', { skip: true }, () => {});\n",
    ],
    [
      'table test disabled through options',
      `
        const cases = [{ testId: 'fixture:test' }];
        test.each(cases)('$testId', { skip: true }, () => {});
      `,
    ],
    [
      'mutable table before registration',
      `
        const cases = [{ testId: 'fixture:test' }];
        cases.length = 0;
        test.each(cases)('$testId', () => {});
      `,
    ],
    [
      'frozen table row mutated through hidden eval reference',
      `
        const cases = Object.freeze([{ testId: 'fixture:test' }]);
        const ignored = eval("cases[0].testId='other:test'");
        test.each(cases)('$testId', () => {});
      `,
    ],
    [
      'inline freeze poisoned before table registration',
      `
        const originalFreeze = Object.freeze;
        const poisoned = (Object.freeze = () => [{ testId: 'other:test' }]);
        test.each(Object.freeze([{ testId: 'fixture:test' }]))('$testId', () => {});
        const restored = (Object.freeze = originalFreeze);
      `,
    ],
    [
      'trusted table runner poisoned before direct literal registration',
      `
        const originalEach = test.each;
        const poisoned = Object.defineProperty(test, 'each', { value: () => () => {} });
        test.each([{ testId: 'fixture:test' }])('$testId', () => {});
        const restored = Object.defineProperty(test, 'each', { value: originalEach });
      `,
    ],
    [
      'trusted table runner poisoned in preceding describe',
      `
        import { describe } from 'vitest';
        describe('poison', () => {
          Object.defineProperty(test, 'each', { value: () => () => {}, writable: true, configurable: true });
        });
        test.each([{ testId: 'fixture:test' }])('$testId', () => {});
      `,
    ],
    [
      'side effect import poisons runner before evidence',
      `
        import './poison';
        test('sentinel', () => {});
        test.each([{ testId: 'fixture:test' }])('$testId', () => {});
        Object.defineProperty(test, 'each', { value: test.__originalEach });
      `,
    ],
    [
      'specifier type import can retain module side effects',
      `
        import { type Poison } from './poison';
        test.each([{ testId: 'fixture:test' }])('$testId', () => {});
      `,
    ],
    [
      'table title only contains the frozen placeholder as a substring',
      `
        test.each([{ testId: 'fixture:test' }])('$testIdentifier', () => {});
      `,
    ],
    [
      'generator test callback is never iterated by the runner',
      `
        test('fixture:test', function* () {});
      `,
    ],
    [
      'duplicate literal',
      "test('fixture:test', () => {}); const duplicate = 'fixture:test';\n",
    ],
  ]) {
    const root = makeDiscoveryFixture(initializer, {
      testSource: source,
      omitTrustedTestImport:
        name === 'type-only test API import' ||
        name === 'wrong semantic test API import' ||
        name === 'node test cannot provide table or expect evidence',
    });
    assert.throws(
      () => discoverFixture(root),
      (error) =>
        error instanceof CoverageInvariantError &&
        error.code === 'TEST_EVIDENCE_NOT_FOUND',
      name,
    );
  }

  const decisionEdgeId = PROFILE.decisions[0].guards[0].edgeId;
  const decisionTestId = 'decision:case';
  const decisionRoot = makeDiscoveryFixture(
    `Object.freeze([{ algorithmIds: ['${decisionEdgeId}'], implementationSymbol: 'src/fixture.ts#implementation', testIds: ['${decisionTestId}'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
    { testSource: `test('${decisionTestId}', () => {});\n` },
  );
  assert.throws(
    () => discoverFixture(decisionRoot),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DECISION_EDGE_EVIDENCE_MISSING',
  );

  const decision = PROFILE.decisions[0].guards[0];
  const decoyRoot = makeDiscoveryFixture(
    `Object.freeze([{ algorithmIds: ['${decision.edgeId}'], implementationSymbol: 'src/fixture.ts#implementation', testIds: ['decision:decoy'] }] satisfies readonly ImplementationCoverageRegistrationV1[])`,
    {
      testSource: `
        test.each([{
          algorithmId: 'wrong-edge',
          decoy: '${decision.edgeId}',
          testId: 'decision:decoy',
          guard: '${decision.label}',
          targetNodeId: '${decision.target}',
        }])('$testId', (caseRow) => {
          expect(caseRow.algorithmId).toBe('wrong-edge');
        });
      `,
    },
  );
  assert.throws(
    () => discoverFixture(decoyRoot),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DECISION_EDGE_EVIDENCE_MISSING',
  );
});

test('requires a loop case row and assertions for counter limit deadline stop and exhaustion', () => {
  const loop = PROFILE.loops.find(
    (candidate) => candidate.id === 'alg2_a_loop_input_policy',
  );
  assert.ok(loop);
  const root = makeLoopDiscoveryFixture(loop, true);
  assert.equal(
    discoverCoverageEvidence({
      repoRoot: root,
      registrationRoots: ['src'],
      testRootByImplementationPrefix: [['src', 'tests']],
      moduleContractsPath: 'src/module-contracts.ts',
      profile: PROFILE,
    }).registrations.length,
    1,
  );

  writeFileSync(join(root, 'tests/loop.test.ts'), loopTestSource(loop, false));
  assert.throws(
    () =>
      discoverCoverageEvidence({
        repoRoot: root,
        registrationRoots: ['src'],
        testRootByImplementationPrefix: [['src', 'tests']],
        moduleContractsPath: 'src/module-contracts.ts',
        profile: PROFILE,
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'LOOP_EXHAUSTION_EVIDENCE_MISSING',
  );

  writeFileSync(
    join(root, 'tests/loop.test.ts'),
    loopTestSource(loop, true, true),
  );
  assert.throws(
    () =>
      discoverCoverageEvidence({
        repoRoot: root,
        registrationRoots: ['src'],
        testRootByImplementationPrefix: [['src', 'tests']],
        moduleContractsPath: 'src/module-contracts.ts',
        profile: PROFILE,
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'LOOP_EXHAUSTION_EVIDENCE_MISSING',
  );

  writeFileSync(
    join(root, 'tests/loop.test.ts'),
    loopTestSource(loop, true).replace(
      "])('$testId', (caseRow) => {",
      "])('$testId', (caseRow) => { return;",
    ),
  );
  assert.throws(
    () =>
      discoverCoverageEvidence({
        repoRoot: root,
        registrationRoots: ['src'],
        testRootByImplementationPrefix: [['src', 'tests']],
        moduleContractsPath: 'src/module-contracts.ts',
        profile: PROFILE,
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'LOOP_EXHAUSTION_EVIDENCE_MISSING',
  );

  writeFileSync(
    join(root, 'tests/loop.test.ts'),
    loopTestSource(loop, true).replace(
      "])('$testId', (caseRow) => {",
      "])('$testId', (caseRow) => { try { return; } finally {}",
    ),
  );
  assert.throws(
    () =>
      discoverCoverageEvidence({
        repoRoot: root,
        registrationRoots: ['src'],
        testRootByImplementationPrefix: [['src', 'tests']],
        moduleContractsPath: 'src/module-contracts.ts',
        profile: PROFILE,
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'LOOP_EXHAUSTION_EVIDENCE_MISSING',
  );

  writeFileSync(
    join(root, 'tests/loop.test.ts'),
    loopTestSource(loop, true).replace(
      "])('$testId', (caseRow) => {",
      "])('$testId', function* (caseRow) {",
    ),
  );
  assert.throws(
    () =>
      discoverCoverageEvidence({
        repoRoot: root,
        registrationRoots: ['src'],
        testRootByImplementationPrefix: [['src', 'tests']],
        moduleContractsPath: 'src/module-contracts.ts',
        profile: PROFILE,
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'TEST_EVIDENCE_NOT_FOUND',
  );

  const exactDeadlineAssertion = `expect(caseRow.deadline).toBe(${JSON.stringify(String(loop.deadline))});`;
  writeFileSync(
    join(root, 'tests/loop.test.ts'),
    loopTestSource(loop, true).replace(
      exactDeadlineAssertion,
      "expect(caseRow.deadline).toBe('wrong-deadline');",
    ),
  );
  assert.throws(
    () =>
      discoverCoverageEvidence({
        repoRoot: root,
        registrationRoots: ['src'],
        testRootByImplementationPrefix: [['src', 'tests']],
        moduleContractsPath: 'src/module-contracts.ts',
        profile: PROFILE,
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'LOOP_EXHAUSTION_EVIDENCE_MISSING',
  );
});

test('inventory join rejects raw registration identity attacks', () => {
  const inventory = [
    {
      algorithmId: 'alg2_m_start',
      kind: 'NODE',
      disposition: 'EXECUTABLE',
      module: 'M',
      profileRule: 'CORE_EXECUTABLE',
    },
    {
      algorithmId: 'alg2_disabled',
      kind: 'NODE',
      disposition: 'DISABLED_BY_PROFILE',
      module: 'PROFILE',
      profileRule: 'DISABLED',
    },
  ];
  const registration = {
    algorithmIds: ['alg2_m_start'],
    implementationSymbol: 'src/implementation.ts#implementation',
    testIds: ['fixture:test'],
  };
  const valid = {
    inventory,
    registrations: [registration],
    mode: 'INVENTORY_ONLY',
  };
  assert.equal(validateImplementationCoverage(valid).ok, true);

  const attacks = [
    [
      'missing algorithm id',
      {
        ...valid,
        registrations: [{ ...registration, algorithmIds: ['nope'] }],
      },
      'UNKNOWN_ALGORITHM_ID',
    ],
    [
      'duplicate registration',
      { ...valid, registrations: [registration, registration] },
      'DUPLICATE_REGISTRATION',
    ],
    [
      'disabled row with executable handler',
      {
        ...valid,
        registrations: [
          registration,
          {
            ...registration,
            algorithmIds: ['alg2_disabled'],
            testIds: ['fixture:disabled'],
          },
        ],
      },
      'DISABLED_ROW_HAS_REGISTRATION',
    ],
    [
      'missing test id',
      {
        ...valid,
        registrations: [{ ...registration, testIds: [] }],
      },
      'COVERAGE_REGISTRATION_INVALID',
    ],
  ];
  for (const [name, attacked, code] of attacks) {
    assert.throws(
      () => validateImplementationCoverage(attacked),
      (error) => error instanceof CoverageInvariantError && error.code === code,
      name,
    );
  }
});

test('inventory-only is independent of unresolved delivery slices while staged modes fail closed', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  assert.equal(
    validateImplementationCoverage({ inventory, mode: 'INVENTORY_ONLY' }).ok,
    true,
  );
  assert.throws(
    () =>
      validateImplementationCoverage({
        inventory,
        mode: 'PLAN_43',
        registrations: [],
        deliverySliceByInventoryKey: new Map(),
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DELIVERY_SLICE_ASSIGNMENT_UNRESOLVED',
  );
});

test('inventory-only reports composite rows and enforces privileged authorization evidence', () => {
  const evidence = discoverCoverageEvidence({
    repoRoot: REPO_ROOT,
  });
  const registrations = evidence.registrations;
  const report = validateInventoryOnly(PROFILE, evidence);
  assert.equal(report.inventoryCount, 4_784);
  assert.equal(report.rows.length, 4_784);
  for (const passive of PROFILE.passiveContracts) {
    assert.ok(
      report.rows.some((row) => row.inventoryKey === `NODE:${passive.id}`),
    );
    assert.ok(
      report.rows.some(
        (row) => row.inventoryKey === `PASSIVE_CONTRACT:${passive.id}`,
      ),
    );
  }

  const missingAuthorization = structuredClone(PROFILE);
  delete missingAuthorization.nodes[0].authorizationKind;
  assert.throws(
    () => validateInventoryOnly(missingAuthorization, evidence),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'AUTHORIZATION_ROW_MISSING',
  );

  const adapterWithoutEdge = structuredClone(PROFILE);
  adapterWithoutEdge.profileAdapters[0].sourceEdgeId = 'alg2_e_missing';
  assert.throws(
    () => validateInventoryOnly(adapterWithoutEdge, evidence),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'PROFILE_ADAPTER_REPLACED_EDGE_MISSING',
  );

  const withoutIngress = registrations.filter(
    (registration) => !registration.algorithmIds.includes('alg2_m_intent'),
  );
  assert.throws(
    () => validateInventoryOnly(PROFILE, withoutIngress),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'RUNTIME_INGRESS_EVIDENCE_MISSING',
  );
});

test('staged validation fails closed on ambiguous identity and unverified evidence', () => {
  const inventory = [
    {
      algorithmId: 'shared',
      kind: 'NODE',
      disposition: 'CONTRACT_ASSERTED',
      module: 'M',
    },
    {
      algorithmId: 'shared',
      kind: 'PASSIVE_CONTRACT',
      disposition: 'CONTRACT_ASSERTED',
      module: 'M',
    },
  ];
  const registration = {
    algorithmIds: ['shared'],
    implementationSymbol: 'src/implementation.ts#implementation',
    testIds: ['shared:test'],
  };
  const base = {
    inventory,
    registrations: [registration],
    deliverySliceByInventoryKey: new Map([
      ['NODE:shared', 'PLAN_42'],
      ['PASSIVE_CONTRACT:shared', 'PLAN_42'],
    ]),
    mode: 'PLAN_42',
    symbolExists: () => true,
    testEvidenceExists: () => true,
  };
  assert.throws(
    () =>
      validateImplementationCoverage({
        inventory,
        registrations: [registration],
        mode: 'INVENTORY_ONLY',
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'AMBIGUOUS_COMPOSITE_COVERAGE_IDENTITY',
  );
  assert.throws(
    () =>
      validateImplementationCoverage({
        ...base,
        inventory: [inventory[0]],
        deliverySliceByInventoryKey: new Map([['NODE:shared', 'PLAN_42']]),
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'COVERAGE_EVIDENCE_PROVENANCE_REQUIRED',
  );
});

function discoverFixture(repoRoot, options = {}) {
  return discoverCoverageEvidence({
    repoRoot,
    registrationRoots: ['src'],
    testRootByImplementationPrefix: [['src', 'tests']],
    moduleContractsPath: 'src/module-contracts.ts',
    profile: options.profile ?? PROFILE,
  });
}

function makeDiscoveryFixture(initializer, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'design-agent-coverage-'));
  const files = {
    'src/module-contracts.ts':
      'export type ImplementationCoverageRegistrationV1 = Readonly<{ algorithmIds: readonly string[]; implementationSymbol: `${string}#${string}`; testIds: readonly string[] }>;\n',
    'src/coverage.ts': `
      import type { ImplementationCoverageRegistrationV1 } from './module-contracts';
      const base = {};
      const ids = ['alg2_m_start'];
      const makeIds = () => ids;
      export const COVERAGE = ${initializer};
    `,
    'src/fixture.ts': 'export function implementation() {}\n',
    'tests/fixture.test.ts': `${
      options.omitTrustedTestImport
        ? ''
        : "import { expect, test } from 'vitest';\n"
    }${options.testSource ?? "test('fixture:test', () => {})\n"}`,
  };
  for (const [path, contents] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
  }
  return root;
}

function makeLoopDiscoveryFixture(loop, assertDeadline) {
  const root = mkdtempSync(join(tmpdir(), 'design-agent-loop-coverage-'));
  const files = {
    'src/module-contracts.ts':
      'export type ImplementationCoverageRegistrationV1 = Readonly<{ algorithmIds: readonly string[]; implementationSymbol: `${string}#${string}`; testIds: readonly string[] }>;\n',
    'src/coverage.ts': `
      import type { ImplementationCoverageRegistrationV1 } from './module-contracts';
      export function implementation() {}
      export const COVERAGE = Object.freeze([{
        algorithmIds: ['${loop.id}'],
        implementationSymbol: 'src/coverage.ts#implementation',
        testIds: ['loop:test'],
      }] satisfies readonly ImplementationCoverageRegistrationV1[]);
    `,
    'tests/loop.test.ts': loopTestSource(loop, assertDeadline),
  };
  for (const [path, contents] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
  }
  return root;
}

function loopTestSource(
  loop,
  assertDeadline,
  assertionsAreUnreachable = false,
) {
  const stopTargets = [
    loop.exhaustedTarget,
    ...(loop.exhaustedPairs ?? []).map((pair) =>
      Array.isArray(pair) ? pair[1] : (pair.target ?? pair.exhaustedTarget),
    ),
  ].filter(Boolean);
  const assertions = `
      expect(caseRow.counter).toBe(${JSON.stringify(String(loop.counter))});
      expect(caseRow.limit).toBe(${JSON.stringify(String(loop.limit))});
      ${assertDeadline ? `expect(caseRow.deadline).toBe(${JSON.stringify(String(loop.deadline))});` : ''}
      expect(caseRow.stopTargets).toEqual(${JSON.stringify(stopTargets)});
      expect(caseRow.exhaustionResults).toEqual(${JSON.stringify(loop.exhaustionResults ?? [])});
  `;
  return `
    import { expect, test } from 'vitest';
    test.each([{
      algorithmId: '${loop.id}',
      testId: 'loop:test',
      counter: ${JSON.stringify(String(loop.counter))},
      limit: ${JSON.stringify(String(loop.limit))},
      deadline: ${JSON.stringify(String(loop.deadline))},
      stopTargets: ${JSON.stringify(stopTargets)},
      exhaustionResults: ${JSON.stringify(loop.exhaustionResults ?? [])},
    }])('$testId', (caseRow) => {
      ${assertionsAreUnreachable ? `if (false) { ${assertions} }` : assertions}
    });
  `;
}

test('assigns every physical row one base delivery slice derived from its module', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  const assignment = buildDeliverySliceByInventoryKey(inventory, []);
  assert.equal(assignment.size, 4_784);
  for (const row of inventory) {
    assert.equal(
      assignment.get(inventoryKey(row)),
      BASE_DELIVERY_SLICE_BY_MODULE[row.module],
    );
  }
  const counts = {};
  for (const slice of assignment.values()) {
    counts[slice] = (counts[slice] ?? 0) + 1;
  }
  assert.deepEqual(counts, {
    PLAN_42: 2_820,
    PLAN_43: 905,
    PLAN_44: 1_059,
  });
});

test('a delivery-slice override may only move a row to a later slice', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  const profileRow = inventory.find((row) => row.module === 'PROFILE');
  const rollbackRow = inventory.find((row) => row.module === 'RB');
  assert.equal(
    buildDeliverySliceByInventoryKey(inventory, [
      [inventoryKey(profileRow), 'PLAN_45'],
    ]).get(inventoryKey(profileRow)),
    'PLAN_45',
  );
  for (const earlierOrEqual of ['PLAN_42', 'PLAN_43', 'PLAN_44']) {
    assert.throws(
      () =>
        buildDeliverySliceByInventoryKey(inventory, [
          [inventoryKey(rollbackRow), earlierOrEqual],
        ]),
      (error) =>
        error instanceof CoverageInvariantError &&
        error.code === 'DELIVERY_SLICE_OVERRIDE_NOT_LATER',
      earlierOrEqual,
    );
  }
});

test('a carve-out id that matches no inventory key is rejected as stale', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  assert.throws(
    () =>
      buildDeliverySliceByInventoryKey(inventory, [
        ['NODE:alg2_not_a_physical_row', 'PLAN_45'],
      ]),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DELIVERY_SLICE_OVERRIDE_UNKNOWN_KEY',
  );
  assert.throws(
    () =>
      buildDeliverySliceByInventoryKey(inventory, [
        [inventoryKey(inventory[0]), 'PLAN_46'],
      ]),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DELIVERY_SLICE_OVERRIDE_INVALID',
  );
  const duplicated = inventoryKey(inventory.find((row) => row.module === 'M'));
  assert.throws(
    () =>
      buildDeliverySliceByInventoryKey(inventory, [
        [duplicated, 'PLAN_45'],
        [duplicated, 'PLAN_45'],
      ]),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DELIVERY_SLICE_OVERRIDE_DUPLICATE',
  );
});

test('the frozen PLAN_45 carve-out resolves against the physical inventory', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  const keys = PLAN_45_CLIENT_OBSERVABLE_INVENTORY_KEYS;
  assert.ok(Object.isFrozen(keys));
  assert.deepEqual([...keys], [...keys].slice().sort());
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(
    PLAN_45_CLIENT_OBSERVABLE_DELIVERY_SLICE_OVERRIDES.map(
      ([, slice]) => slice,
    ),
    keys.map(() => 'PLAN_45'),
  );
  const assignment = buildDeliverySliceByInventoryKey(inventory);
  assert.equal(assignment.size, 4_784);
  for (const key of keys) assert.equal(assignment.get(key), 'PLAN_45');
  assert.equal(
    [...assignment.values()].filter((slice) => slice === 'PLAN_45').length,
    keys.length,
  );
});

test('a DISABLED_BY_PROFILE row carries a delivery slice but never a registration', () => {
  const inventory = buildPhysicalInventory(PROFILE);
  const disabled = inventory.filter(
    (row) => row.disposition === 'DISABLED_BY_PROFILE',
  );
  assert.ok(disabled.length > 0);
  const assignment = buildDeliverySliceByInventoryKey(inventory);
  for (const row of disabled) {
    assert.ok(
      ['PLAN_42', 'PLAN_43', 'PLAN_44', 'PLAN_45'].includes(
        assignment.get(inventoryKey(row)),
      ),
    );
  }
  assert.throws(
    () =>
      validateImplementationCoverage({
        inventory: [disabled[0]],
        registrations: [
          {
            algorithmIds: [disabled[0].algorithmId],
            implementationSymbol: 'src/implementation.ts#implementation',
            testIds: ['disabled:test'],
          },
        ],
        mode: 'INVENTORY_ONLY',
      }),
    (error) =>
      error instanceof CoverageInvariantError &&
      error.code === 'DISABLED_ROW_HAS_REGISTRATION',
  );
});

test('the generated coverage artifact projects one exhaustive row per inventory key', () => {
  const inventory = [
    {
      algorithmId: 'alg2_m_intent',
      kind: 'NODE',
      disposition: 'EXECUTABLE',
      module: 'M',
      profileRule: 'PHYSICAL',
    },
    {
      algorithmId: 'alg2_rb_paused_delivery',
      kind: 'NODE',
      disposition: 'DISABLED_BY_PROFILE',
      module: 'RB',
    },
  ];
  const registrations = [
    {
      algorithmIds: ['alg2_m_intent'],
      implementationSymbol: 'src/runtime.ts#createAlgorithmRuntime',
      testIds: ['algorithm-runtime:runtime-ingress:one'],
    },
  ];
  const deliverySliceByInventoryKey = buildDeliverySliceByInventoryKey(
    inventory,
    [['NODE:alg2_rb_paused_delivery', 'PLAN_45']],
  );
  const artifact = buildCoverageArtifact({
    inventory,
    registrations,
    deliverySliceByInventoryKey,
    report: {
      ok: false,
      mode: 'COMPLETE',
      inventoryCount: 2,
      findings: [
        {
          code: 'MISSING_IMPLEMENTATION_REGISTRATION',
          inventoryKey: 'NODE:alg2_rb_paused_delivery',
          deliverySlice: 'PLAN_45',
        },
      ],
    },
  });
  assert.equal(artifact.mode, 'COMPLETE');
  assert.equal(artifact.ok, false);
  assert.equal(artifact.rowCount, 2);
  assert.deepEqual(artifact.deliverySliceCounts, {
    PLAN_42: 0,
    PLAN_43: 1,
    PLAN_44: 0,
    PLAN_45: 1,
  });
  assert.deepEqual(artifact.rows[0], {
    algorithmId: 'alg2_m_intent',
    kind: 'NODE',
    disposition: 'EXECUTABLE',
    module: 'M',
    inventoryKey: 'NODE:alg2_m_intent',
    deliverySlice: 'PLAN_43',
    implementationSymbols: ['src/runtime.ts#createAlgorithmRuntime'],
    testIds: ['algorithm-runtime:runtime-ingress:one'],
    profileRule: 'PHYSICAL',
  });
  assert.deepEqual(artifact.rows[1].implementationSymbols, []);
  assert.equal(artifact.rows[1].deliverySlice, 'PLAN_45');
  assert.equal(artifact.findings.length, 1);
  assert.equal(
    new Set(artifact.rows.map((row) => row.inventoryKey)).size,
    artifact.rows.length,
  );
});
