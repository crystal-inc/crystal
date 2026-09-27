import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AUTO_LAYOUT_CONFORMANCE,
  AUTO_LAYOUT_FLOWS,
  expectedAutoLayoutNormativeIds,
} from '../../conformance/autoLayoutConformance.ts';
import { AUTO_LAYOUT_DIRECT_EVIDENCE } from '../../conformance/autoLayoutDirectEvidence.ts';

test('Auto Layout audit inventory owns every normative id exactly once', () => {
  const expected = expectedAutoLayoutNormativeIds();
  const actual = AUTO_LAYOUT_CONFORMANCE.map(({ id }) => id);

  assert.equal(new Set(actual).size, actual.length, 'duplicate primary owner');
  assert.deepEqual([...actual].sort(), [...expected].sort());
  assert.equal(actual.length, 68 + 133 + 27 + 75 + 22);
});

test('all product flows run only on the approved document-observing profiles', () => {
  const productEntries = AUTO_LAYOUT_CONFORMANCE.filter(
    ({ layer }) => layer === 'product-e2e',
  );
  assert.equal(AUTO_LAYOUT_FLOWS.length, 12);
  for (const entry of productEntries) {
    const flow = AUTO_LAYOUT_FLOWS.find(({ coverage }) =>
      coverage.includes(entry.id),
    );
    assert.deepEqual(entry.profiles, ['web-chromium', 'macos-embedded']);
    assert.match(
      entry.owner,
      /^testing\/e2e\/specs\/editor\/auto-layout\/auto-layout\.conformance\.e2e\.ts#evidence\('[^']+',$/,
    );
  }
  assert.equal(
    productEntries.some(({ profiles }) =>
      profiles.some((profile) => String(profile) === 'macos-mac2'),
    ),
    false,
  );
});

test('each product id is declared by exactly one independently reset flow', () => {
  const declared = AUTO_LAYOUT_FLOWS.flatMap(({ coverage }) => coverage);
  const registered = AUTO_LAYOUT_CONFORMANCE.filter(
    ({ layer }) => layer === 'product-e2e',
  ).map(({ id }) => id);

  assert.equal(new Set(declared).size, declared.length);
  assert.deepEqual([...declared].sort(), [...registered].sort());
  for (const flow of AUTO_LAYOUT_FLOWS) {
    assert.equal(flow.resetsScenario, true);
    assert.ok(flow.coverage.length > 0, `${flow.id} has no normative coverage`);
  }
});

test('the product owner is exactly twelve independently prepared executable flows', () => {
  const source = readFileSync(
    new URL(
      '../../specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
      import.meta.url,
    ),
    'utf8',
  );
  const declared = [...source.matchAll(/it\(title\('(F\d+b?)'\)/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    declared,
    AUTO_LAYOUT_FLOWS.map(({ id }) => id),
  );
  // A skipped case prepares its own scenario but is not a registered flow.
  const skipped = (source.match(/\bit\.skip\(/g) ?? []).length;
  assert.equal((source.match(/await prepare\(\)/g) ?? []).length, 11 + skipped);
  assert.equal(
    (source.match(/await prepareTokensLibrary\(harness\)/g) ?? []).length,
    1,
  );
  assert.doesNotMatch(source, /automationProfile\.id === 'macos-embedded'/);
  assert.doesNotMatch(source, /this\.skip\(\)/);
});

test('Auto Layout product flows use the public harness instead of direct driver commands', () => {
  const source = readFileSync(
    new URL(
      '../../specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
      import.meta.url,
    ),
    'utf8',
  );

  assert.doesNotMatch(
    source,
    /import\s*\{[^}]*\bbrowser\b[^}]*\}\s*from\s*['"]@wdio\/globals['"]/s,
  );
  assert.doesNotMatch(
    source,
    /\bbrowser\.(?:execute|keys|performActions|action)\b/,
  );
});

test('importer provenance stays below product E2E', () => {
  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(({ id }) =>
    id.startsWith('AL-IMPORT-'),
  )) {
    assert.notEqual(entry.layer, 'product-e2e');
    assert.deepEqual(entry.profiles, ['node']);
  }
});

test('the public token fixture exposes the boolean visibility type used by F8', () => {
  const source = readFileSync(
    new URL('../../specs/editor/tokens/_tokensTestKit.ts', import.meta.url),
    'utf8',
  );
  assert.match(source, /\| 'boolean'/);
  assert.match(source, /boolean: 'Boolean'/);
  assert.match(source, /path: 'boolean\.visible'/);
});

test('every registry row names one concrete oracle and primary owner', () => {
  for (const entry of AUTO_LAYOUT_CONFORMANCE) {
    assert.ok(entry.owner.length > 0);
    assert.ok(entry.oracle.length > 0);
    assert.equal(new Set(entry.profiles).size, entry.profiles.length);
    const [ownerPath, anchor] = entry.owner.split('#', 2);
    assert.ok(ownerPath);
    assert.ok(anchor, `${entry.id} owner has no test-case anchor`);
    // Open probes and scope decisions cite local research notes, not a
    // tracked test file, so there is nothing in the checkout to open.
    if (entry.layer === 'external-probe' || entry.layer === 'out-of-scope') {
      continue;
    }
    const ownerUrl = new URL(`../../../../${ownerPath}`, import.meta.url);
    assert.equal(
      existsSync(ownerUrl),
      true,
      `${entry.id} owner does not exist: ${ownerPath}`,
    );
    assert.equal(
      readFileSync(ownerUrl, 'utf8').includes(anchor),
      true,
      `${entry.id} owner does not contain anchor: ${anchor}`,
    );
  }
});

test('lower evidence is an explicit exhaustive ID table with no family fallback', () => {
  const direct = Object.keys(AUTO_LAYOUT_DIRECT_EVIDENCE).sort();
  const lower = AUTO_LAYOUT_CONFORMANCE.filter(
    ({ layer }) => layer !== 'product-e2e',
  )
    .map(({ id }) => id)
    .sort();
  assert.deepEqual(direct, lower);

  const source = readFileSync(
    new URL('../../conformance/autoLayoutConformance.ts', import.meta.url),
    'utf8',
  );
  for (const forbiddenFallback of [
    'e2eFamilyName',
    'probeNumber',
    'importerOwned',
    'reflowOwned',
    'familyOwners',
  ]) {
    assert.equal(
      source.includes(forbiddenFallback),
      false,
      `registry restored broad fallback ${forbiddenFallback}`,
    );
  }

  const categoryAnchors = new Set([
    'current Flex contract',
    'SceneGeometrySystem',
    'SceneGeometryProjection — current Flex distribution',
    'autoLayout (canonical)',
    'NodeDragInteraction — Auto Layout structural drag',
    'TransformInteraction — frame constraint children reflow LIVE during resize',
  ]);
  for (const [id, [, anchor]] of Object.entries(AUTO_LAYOUT_DIRECT_EVIDENCE)) {
    assert.equal(
      categoryAnchors.has(anchor),
      false,
      `${id} points only to a category/describe anchor`,
    );
  }
});

test('product E2E owns only the approved executable browser rows', () => {
  const product = AUTO_LAYOUT_CONFORMANCE.filter(
    ({ layer }) => layer === 'product-e2e',
  );
  assert.equal(
    product.filter(({ id }) => id.startsWith('FIG-OBS-')).length,
    64,
  );
  assert.equal(
    product.filter(({ id }) => id.startsWith('AL-E2E-')).length,
    113,
  );
  assert.equal(
    product.filter(({ id }) => id.startsWith('AL-PROBE-')).length,
    47,
  );
});

test('coverage status never disguises an external probe or scope decision as executable', () => {
  const nonRuntime = AUTO_LAYOUT_CONFORMANCE.filter(
    ({ status }) => status !== 'covered',
  );
  assert.deepEqual(nonRuntime.map(({ id }) => id).sort(), [
    'AL-E2E-PERSIST-003',
    'AL-PROBE-052',
    'AL-PROBE-054',
    'AL-PROBE-056',
    'AL-PROBE-057',
    'AL-PROBE-060',
    'AL-PROBE-061',
    'AL-PROBE-062',
    'AL-PROBE-063',
    'AL-PROBE-069',
    'AL-PROBE-070',
    'AL-PROBE-071',
    'AL-PROBE-072',
    'AL-PROBE-073',
    'AL-PROBE-074',
    'AL-PROBE-075',
    'AL-PROBE-093',
  ]);
  for (const entry of nonRuntime) {
    assert.deepEqual(entry.profiles, []);
    assert.match(
      entry.owner,
      /^testing\/e2e\/conformance\/autoLayoutExternalEvidence\.md#/,
    );
    assert.ok(
      entry.layer === 'external-probe' || entry.layer === 'out-of-scope',
    );
    assert.equal(
      entry.status,
      entry.layer === 'external-probe' ? 'open' : 'out-of-scope',
    );
  }
});

test('every product row points to one executed evidence step, never only its flow', () => {
  const source = readFileSync(
    new URL(
      '../../specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
      import.meta.url,
    ),
    'utf8',
  );
  const executableTags = new Set(
    [...source.matchAll(/evidence\(\s*'([^']+)'\s*,/g)].map(([, tag]) => tag),
  );

  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(
    ({ layer }) => layer === 'product-e2e',
  )) {
    const [, anchor] = entry.owner.split('#', 2);
    assert.equal(
      anchor,
      `evidence('${entry.id}',`,
      `${entry.id} has a broad flow anchor`,
    );
    assert.equal(
      executableTags.has(entry.id),
      true,
      `${entry.id} has no executed evidence step`,
    );
    assert.equal(
      source.split(`evidence('${entry.id}',`).length - 1,
      1,
      `${entry.id} must own exactly one executed evidence step`,
    );
  }
});

test('every strong property points to one directly tagged test case', () => {
  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(({ id }) =>
    id.startsWith('AL-PROPERTY-'),
  )) {
    const [ownerPath, anchor] = entry.owner.split('#', 2);
    assert.ok(ownerPath);
    assert.ok(anchor?.includes(`[${entry.id}]`), `${entry.id} is not tagged`);
    const ownerUrl = new URL(`../../../../${ownerPath}`, import.meta.url);
    const matches = readFileSync(ownerUrl, 'utf8').split(`[${entry.id}]`);
    assert.equal(
      matches.length - 1,
      1,
      `${entry.id} must tag exactly one direct test case`,
    );
  }
});

test('every importer requirement points to one directly tagged node test', () => {
  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(({ id }) =>
    id.startsWith('AL-IMPORT-'),
  )) {
    assert.equal(entry.layer, 'property');
    assert.deepEqual(entry.profiles, ['node']);
    const [ownerPath, anchor] = entry.owner.split('#', 2);
    assert.ok(ownerPath);
    assert.ok(anchor?.includes(`[${entry.id}]`), `${entry.id} is not tagged`);
    const ownerUrl = new URL(`../../../../${ownerPath}`, import.meta.url);
    const matches = readFileSync(ownerUrl, 'utf8').split(`[${entry.id}]`);
    assert.equal(
      matches.length - 1,
      1,
      `${entry.id} must tag exactly one direct importer case`,
    );
  }
});

test('every importer transition points to one directly tagged node test', () => {
  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(({ id }) =>
    id.startsWith('AL-E2E-IMPORT-'),
  )) {
    assert.notEqual(entry.layer, 'product-e2e');
    assert.deepEqual(entry.profiles, ['node']);
    const [ownerPath, anchor] = entry.owner.split('#', 2);
    assert.ok(ownerPath);
    assert.ok(anchor?.includes(`[${entry.id}]`), `${entry.id} is not tagged`);
    const ownerUrl = new URL(`../../../../${ownerPath}`, import.meta.url);
    assert.equal(
      readFileSync(ownerUrl, 'utf8').split(`[${entry.id}]`).length - 1,
      1,
      `${entry.id} must tag exactly one direct importer transition`,
    );
  }
});

test('every non-runtime safety transition points to one directly tagged node test', () => {
  const directSafetyIds = [
    'AL-E2E-SAFE-001',
    'AL-E2E-SAFE-002',
    'AL-E2E-SAFE-003',
    'AL-E2E-SAFE-004',
    'AL-E2E-SAFE-006',
    'AL-E2E-SAFE-007',
  ];
  for (const entry of AUTO_LAYOUT_CONFORMANCE.filter(({ id }) =>
    directSafetyIds.includes(id),
  )) {
    assert.notEqual(entry.layer, 'product-e2e');
    assert.deepEqual(entry.profiles, ['node']);
    const [ownerPath, anchor] = entry.owner.split('#', 2);
    assert.ok(ownerPath);
    assert.ok(anchor?.includes(`[${entry.id}]`), `${entry.id} is not tagged`);
    const ownerUrl = new URL(`../../../../${ownerPath}`, import.meta.url);
    assert.equal(
      readFileSync(ownerUrl, 'utf8').split(`[${entry.id}]`).length - 1,
      1,
      `${entry.id} must tag exactly one direct safety transition`,
    );
  }
});
