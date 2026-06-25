import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import { parseSource } from '../../../../src/variables/source/parseSource';
import { parseLiteral } from '../../../../src/variables/source/literalParsers';

it.prop([fc.float({ min: -1e6, max: 1e6, noNaN: true })])(
  'a value that parses as a bare numeric literal is never classified as an expression',
  (n) => {
    const s = String(n);
    if (parseLiteral(s, 'number')) {
      expect(parseSource(s, 'number').kind).toBe('literal');
    }
  },
);
