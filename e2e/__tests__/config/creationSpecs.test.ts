import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { e2eSpec } from "../../config/suites.ts";
import {
  expectedClickBoxSize,
  LINEAR_TOOL_CONTRACTS,
  resolveShapeMatrixZoom,
  SHAPE_AND_CONTAINER_TOOL_CONTRACTS,
  SHAPE_MATRIX_CASES,
} from "../../specs/editor/creation/creation.contracts.ts";

const CREATION_SPECS = [
  ["create-rectangle.e2e.ts", "CMN-CREATE-001 — Rectangle", "rectangle"],
  ["create-ellipse.e2e.ts", "CMN-CREATE-002 — Ellipse", "ellipse"],
  ["create-polygon.e2e.ts", "CMN-CREATE-003 — Polygon", "polygon"],
  ["create-star.e2e.ts", "CMN-CREATE-004 — Star", "star"],
  ["create-frame.e2e.ts", "CMN-CREATE-005 — Frame", "frame"],
  ["create-section.e2e.ts", "CMN-CREATE-006 — Section", "section"],
  ["create-slice.e2e.ts", "CMN-CREATE-007 — Slice", "slice"],
] as const;

test("every shape owns one stable spec that delegates to the shared runner", () => {
  for (const [fileName, stableCaseName, contractKey] of CREATION_SPECS) {
    const source = readFileSync(
      e2eSpec(`specs/editor/creation/${fileName}`),
      "utf8",
    );
    const stableCaseNames = [
      ...source.matchAll(/\bit\(\s*"((?:CMN-CREATE-\d{3}) — [^"]+)"/g),
    ].map((match) => match[1]);
    const testCalls = [...source.matchAll(/\bit\(/g)];
    const runnerCalls = [...source.matchAll(/\brunShapeCreationScenario\(/g)];

    assert.deepEqual(stableCaseNames, [stableCaseName], fileName);
    assert.equal(testCalls.length, 1, fileName);
    assert.equal(runnerCalls.length, 1, fileName);
    assert.match(
      source,
      /import \{ runShapeCreationScenario \} from "\.\/_runShapeCreationScenario\.ts";/,
      fileName,
    );
    assert.match(
      source,
      new RegExp(
        `runShapeCreationScenario\\(\\s*SHAPE_AND_CONTAINER_TOOL_CONTRACTS\\.${contractKey},?\\s*\\)`,
      ),
      fileName,
    );
  }
});

test("the shared runner executes the complete 12-case shape matrix", () => {
  assert.equal(SHAPE_MATRIX_CASES.length, 12);

  const source = readFileSync(
    e2eSpec("specs/editor/creation/_runShapeCreationScenario.ts"),
    "utf8",
  );
  assert.match(source, /runCaseMatrix\(\s*SHAPE_MATRIX_CASES,/);
});

test("shape contracts own independent click-size maximums", () => {
  assert.deepEqual(SHAPE_AND_CONTAINER_TOOL_CONTRACTS, {
    rectangle: {
      tool: "rectangle",
      nodeType: "rect",
      maxClickSize: { width: 100, height: 100 },
    },
    ellipse: {
      tool: "ellipse",
      nodeType: "ellipse",
      maxClickSize: { width: 100, height: 100 },
    },
    polygon: {
      tool: "polygon",
      nodeType: "polygon",
      maxClickSize: { width: 100, height: 100 },
    },
    star: {
      tool: "star",
      nodeType: "star",
      maxClickSize: { width: 100, height: 100 },
    },
    frame: {
      tool: "frame",
      nodeType: "frame",
      maxClickSize: { width: 100, height: 100 },
    },
    section: {
      tool: "section",
      nodeType: "section",
      maxClickSize: { width: 500, height: 500 },
    },
    slice: {
      tool: "slice",
      nodeType: "slice",
      maxClickSize: { width: 100, height: 100 },
    },
  });
});

test("click-box oracle clamps width and height independently", () => {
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

test("upper-boundary zooms derive from each contract maximum", () => {
  const windowSize = { width: 1_600, height: 1_000 };
  const maxSize = { width: 500, height: 300 };

  assert.equal(
    resolveShapeMatrixZoom({ kind: "upper-clamp" }, windowSize, maxSize),
    0.5,
  );
  assert.equal(
    resolveShapeMatrixZoom({ kind: "upper-threshold" }, windowSize, maxSize),
    1,
  );
  assert.equal(
    resolveShapeMatrixZoom(
      { kind: "immediately-above-upper-threshold" },
      windowSize,
      maxSize,
    ),
    1.01,
  );
});

test("linear contracts describe canonical click placement independently", () => {
  for (const contract of LINEAR_TOOL_CONTRACTS) {
    assert.deepEqual(contract.click, {
      size: { width: 100, height: 1 },
      direction: "horizontal",
      rotation: 0,
    });
  }
});
