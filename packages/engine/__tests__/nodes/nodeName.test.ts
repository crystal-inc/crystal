import { describe, expect, it } from 'vitest';
import { MAX_NODE_NAME_LENGTH, boundNodeName } from '../../src/nodes/nodeName';

describe('boundNodeName', () => {
  it.each([
    ['a short name', 'Card', 'Card'],
    [
      'a name at the limit',
      'a'.repeat(MAX_NODE_NAME_LENGTH),
      'a'.repeat(MAX_NODE_NAME_LENGTH),
    ],
    [
      'a longer name',
      'a'.repeat(MAX_NODE_NAME_LENGTH + 10),
      'a'.repeat(MAX_NODE_NAME_LENGTH),
    ],
    [
      'a cut that would split an emoji',
      `${'a'.repeat(MAX_NODE_NAME_LENGTH - 1)}😀`,
      'a'.repeat(MAX_NODE_NAME_LENGTH - 1),
    ],
  ])('keeps %s within the limit', (_, name, expected) => {
    expect(boundNodeName(name)).toBe(expected);
  });
});
