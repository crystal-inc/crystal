import assert from 'node:assert/strict';
import test from 'node:test';

import { readSerializedValue } from '../../../../harness/core/accessibility/serializedValue.ts';

function parseGeneration(serialized: string): number {
  const parsed = JSON.parse(serialized) as { generation?: unknown };
  if (typeof parsed.generation !== 'number') {
    throw new Error('generation must be a number');
  }
  return parsed.generation;
}

test('reads and parses the serialized value attribute', async () => {
  const reads: string[] = [];
  const result = await readSerializedValue(
    {
      async getAttribute(name: string) {
        reads.push(name);
        return '{"generation":3}';
      },
    },
    parseGeneration,
  );

  assert.equal(result, 3);
  assert.deepEqual(reads, ['value']);
});

test('rejects a malformed value without trying another representation', async () => {
  const reads: string[] = [];
  await assert.rejects(
    readSerializedValue(
      {
        async getAttribute(name: string) {
          reads.push(name);
          return 'not-json';
        },
      },
      parseGeneration,
    ),
    SyntaxError,
  );

  assert.deepEqual(reads, ['value']);
});

test('rejects a missing serialized value', async () => {
  const reads: string[] = [];
  await assert.rejects(
    readSerializedValue(
      {
        async getAttribute(name: string) {
          reads.push(name);
          return null;
        },
      },
      parseGeneration,
    ),
    /Serialized value attribute is missing/,
  );

  assert.deepEqual(reads, ['value']);
});
