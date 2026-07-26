import assert from "node:assert/strict";
import test from "node:test";

import { readSerializedValue } from "../../../../harness/core/accessibility/serializedValue.ts";

function parseGeneration(serialized: string): number {
  const parsed = JSON.parse(serialized) as { generation?: unknown };
  if (typeof parsed.generation !== "number") {
    throw new Error("generation must be a number");
  }
  return parsed.generation;
}

test("a valid standard value short-circuits legacy accessibility reads", async () => {
  const reads: string[] = [];
  const result = await readSerializedValue(
    {
      async getAttribute(name: string) {
        reads.push(name);
        if (name === "value") return '{"generation":3}';
        throw new Error(`Unexpected fallback attribute ${name}`);
      },
      async getText() {
        reads.push("text");
        throw new Error("Unexpected text fallback");
      },
    },
    parseGeneration,
  );

  assert.deepEqual(result, { parsed: 3, malformed: null });
  assert.deepEqual(reads, ["value"]);
});

test("a malformed value falls through to a valid legacy aria value", async () => {
  const reads: string[] = [];
  const result = await readSerializedValue(
    {
      async getAttribute(name: string) {
        reads.push(name);
        return name === "value" ? "not-json" : '{"generation":4}';
      },
      async getText() {
        reads.push("text");
        throw new Error("Unexpected text fallback");
      },
    },
    parseGeneration,
  );

  assert.deepEqual(result, { parsed: 4, malformed: null });
  assert.deepEqual(reads, ["value", "aria-valuetext"]);
});

test("unavailable attributes fall through to readable text", async () => {
  const reads: string[] = [];
  const result = await readSerializedValue(
    {
      async getAttribute(name: string) {
        reads.push(name);
        if (name === "value") return null;
        throw new Error("Attribute unsupported");
      },
      async getText() {
        reads.push("text");
        return '{"generation":5}';
      },
    },
    parseGeneration,
  );

  assert.deepEqual(result, { parsed: 5, malformed: null });
  assert.deepEqual(reads, ["value", "aria-valuetext", "text"]);
});
