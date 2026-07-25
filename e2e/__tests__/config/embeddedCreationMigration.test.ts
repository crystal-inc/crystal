import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { e2eSpec } from "../../config/suites.ts";

const ORDINARY_CREATION_SPEC = "specs/editor/creation/create-shapes.e2e.ts";

test("the ordinary creation spec retains all seven stable named cases", () => {
  const source = readFileSync(e2eSpec(ORDINARY_CREATION_SPEC), "utf8");
  const stableCaseNames = [
    ...source.matchAll(/\bit\(\s*"((?:CMN-CREATE-\d{3}) — [^"]+)"/g),
  ].map((match) => match[1]);

  assert.deepEqual(stableCaseNames, [
    "CMN-CREATE-001 — Rectangle",
    "CMN-CREATE-002 — Ellipse",
    "CMN-CREATE-003 — Polygon",
    "CMN-CREATE-004 — Star",
    "CMN-CREATE-005 — Frame",
    "CMN-CREATE-006 — Section",
    "CMN-CREATE-007 — Slice",
  ]);
});
