import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { e2eSpec } from "../../config/suites.ts";
import { SHAPE_MATRIX_CASES } from "../../specs/editor/creation/creation.contracts.ts";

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
