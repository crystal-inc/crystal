import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { e2eSpec } from '../../config/suites.ts';
import {
  expectedClickBoxSize,
  LINEAR_CLICK_CASES,
  LINEAR_TOOL_CONTRACTS,
  resolveShapeMatrixZoom,
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASE,
  SHAPE_MATRIX_CASES,
} from '../../specs/editor/creation/creation.contracts.ts';

const CREATION_SPECS = [
  [
    'create-rectangle.e2e.ts',
    'CMN-CREATE-001 — Rectangle',
    'rectangle',
    ['upperThreshold', 'pannedViewport'],
  ],
  [
    'create-ellipse.e2e.ts',
    'CMN-CREATE-002 — Ellipse',
    'ellipse',
    ['middleRangeS80', 'applicationEdge'],
  ],
  [
    'create-polygon.e2e.ts',
    'CMN-CREATE-003 — Polygon',
    'polygon',
    ['middleRangeS16'],
  ],
  [
    'create-star.e2e.ts',
    'CMN-CREATE-004 — Star',
    'star',
    ['lowerThreshold', 'wideShortWindow'],
  ],
  [
    'create-section.e2e.ts',
    'CMN-CREATE-006 — Section',
    'section',
    ['upperClamp', 'immediatelyAboveUpperThreshold'],
  ],
  ['create-slice.e2e.ts', 'CMN-CREATE-007 — Slice', 'slice', ['panelsOpen']],
] as const;

test('every shape owns one stable spec that delegates to the shared runner', () => {
  for (const [
    fileName,
    stableCaseName,
    contractKey,
    matrixCaseKeys,
  ] of CREATION_SPECS) {
    const source = readFileSync(
      e2eSpec(`specs/editor/creation/${fileName}`),
      'utf8',
    );
    const stableCaseNames = [
      ...source.matchAll(/\bit\(\s*['"]((?:CMN-CREATE-\d{3}) — [^'"]+)['"]/g),
    ].map((match) => match[1]);
    const testCalls = [...source.matchAll(/\bit\(/g)];
    const runnerCalls = [...source.matchAll(/\brunShapeCreationScenario\(/g)];

    assert.deepEqual(stableCaseNames, [stableCaseName], fileName);
    assert.equal(testCalls.length, 1, fileName);
    assert.equal(runnerCalls.length, 1, fileName);
    assert.match(
      source,
      /import \{ runShapeCreationScenario \} from ['"]\.\/_runShapeCreationScenario\.ts['"];/,
      fileName,
    );
    assert.match(
      source,
      new RegExp(
        `runShapeCreationScenario\\(\\s*SHAPE_AND_CONTAINER_TOOL_CONTRACTS\\.${contractKey},`,
      ),
      fileName,
    );
    for (const matrixCaseKey of matrixCaseKeys) {
      assert.match(
        source,
        new RegExp(`SHAPE_MATRIX_CASE\\.${matrixCaseKey}\\b`),
        fileName,
      );
    }
  }
});

test('frame owns a dedicated sticky-size creation spec', () => {
  const source = readFileSync(
    e2eSpec('specs/editor/creation/create-frame.e2e.ts'),
    'utf8',
  );

  assert.match(source, /a fresh click creates the baseline 100 × 100 frame/);
  assert.match(
    source,
    /a preset size survives deselection and becomes the next click-created size/,
  );
  assert.doesNotMatch(source, /runShapeCreationScenario/);
});

test('creation documentation describes the dedicated frame contract', () => {
  const workspaceReadme = readFileSync(
    new URL('../../README.md', import.meta.url),
    'utf8',
  );
  const catalogue = readFileSync(e2eSpec('specs/README.md'), 'utf8');

  assert.match(
    workspaceReadme,
    /`smoke` runs the dedicated two-case Frame sticky-size creation contract/,
  );
  assert.doesNotMatch(
    workspaceReadme,
    /complete 12-case Frame creation contract/,
  );
  assert.match(
    catalogue,
    /The shared runner defines a 12-case creation matrix for ordinary shapes and\s+containers/,
  );
  assert.doesNotMatch(catalogue, /Each spec runs the same 12-case contract/);
});

test("the shared runner executes each spec's assigned shape cases", () => {
  assert.equal(SHAPE_MATRIX_CASES.length, 12);
  assert.equal(Object.keys(SHAPE_MATRIX_CASE).length, 12);

  const source = readFileSync(
    e2eSpec('specs/editor/creation/_runShapeCreationScenario.ts'),
    'utf8',
  );
  assert.match(source, /runCaseMatrix\(\s*cases,/);
});

test('shape contracts own independent click-size maximums', () => {
  assert.deepEqual(SHAPE_AND_CONTAINER_TOOL_CONTRACTS, {
    rectangle: {
      tool: 'rectangle',
      nodeType: 'rect',
      maxClickSize: { width: 100, height: 100 },
    },
    ellipse: {
      tool: 'ellipse',
      nodeType: 'ellipse',
      maxClickSize: { width: 100, height: 100 },
    },
    polygon: {
      tool: 'polygon',
      nodeType: 'polygon',
      maxClickSize: { width: 100, height: 100 },
    },
    star: {
      tool: 'star',
      nodeType: 'star',
      maxClickSize: { width: 100, height: 100 },
    },
    frame: {
      tool: 'frame',
      nodeType: 'frame',
      maxClickSize: { width: 100, height: 100 },
    },
    section: {
      tool: 'section',
      nodeType: 'section',
      maxClickSize: { width: 500, height: 500 },
    },
    slice: {
      tool: 'slice',
      nodeType: 'slice',
      maxClickSize: { width: 100, height: 100 },
    },
  });
});

test('click-box oracle clamps width and height independently', () => {
  assert.deepEqual(
    expectedClickBoxSize({ width: 1_000, height: 800 }, 2, {
      width: 100,
      height: 500,
    }),
    { width: 100, height: 200 },
  );
  assert.deepEqual(
    expectedClickBoxSize({ width: 1_000, height: 800 }, 200, {
      width: 100,
      height: 500,
    }),
    { width: 4, height: 4 },
  );
});

test('upper-boundary zooms derive from each contract maximum', () => {
  const windowSize = { width: 1_600, height: 1_000 };
  const maxSize = { width: 500, height: 300 };

  assert.equal(
    resolveShapeMatrixZoom({ kind: 'upper-clamp' }, windowSize, maxSize),
    0.5,
  );
  assert.equal(
    resolveShapeMatrixZoom({ kind: 'upper-threshold' }, windowSize, maxSize),
    1,
  );
  assert.equal(
    resolveShapeMatrixZoom(
      { kind: 'immediately-above-upper-threshold' },
      windowSize,
      maxSize,
    ),
    1.01,
  );
});

test('linear contracts describe canonical click placement independently', () => {
  assert.deepEqual(Object.keys(LINEAR_TOOL_CONTRACTS), ['line', 'arrow']);
  for (const contract of Object.values(LINEAR_TOOL_CONTRACTS)) {
    assert.deepEqual(contract.click, {
      size: { width: 100, height: 1 },
      direction: 'horizontal',
      rotation: 0,
    });
  }
});

test('linear click cases preserve the approved viewport and geometry oracles', () => {
  assert.deepEqual(LINEAR_CLICK_CASES, [
    {
      label: 'zoom 1 at origin with panels open',
      viewport: { x: 0, y: 0, scale: 1 },
      panels: 'open',
      canvasPoint: { x: 240, y: 180 },
      expectedWorldClick: { x: 240, y: 180 },
      expectedPosition: { x: 190, y: 180 },
      expectedScreenLength: 100,
    },
    {
      label: 'zoom 0.5 with a panned viewport and panels open',
      viewport: { x: 40, y: 20, scale: 0.5 },
      panels: 'open',
      canvasPoint: { x: 200, y: 160 },
      expectedWorldClick: { x: 320, y: 280 },
      expectedPosition: { x: 270, y: 280 },
      expectedScreenLength: 50,
    },
    {
      label: 'zoom 2 at origin with panels closed during creation',
      viewport: { x: 0, y: 0, scale: 2 },
      panels: 'closed',
      canvasPoint: { x: 300, y: 200 },
      expectedWorldClick: { x: 150, y: 100 },
      expectedPosition: { x: 100, y: 100 },
      expectedScreenLength: 200,
    },
  ]);
});
