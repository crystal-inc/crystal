import { describe, expect, it, vi } from 'vitest';
import {
  documentEquals,
  documentFingerprint,
  emptyDocument,
  withNode,
} from '../../src/model/document';
import type {
  CrystalDocument,
  CrystalNode,
  CrystalTokenSet,
} from '../../src/model/types';

const canonicalInputs = vi.hoisted(() => [] as unknown[]);
vi.mock('../../src/model/canonical', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/model/canonical')>();
  return {
    ...actual,
    canonicalString: (value: unknown) => {
      canonicalInputs.push(value);
      return actual.canonicalString(value);
    },
  };
});

const rect = (
  id: string,
  attrs: Record<string, unknown> = {},
): CrystalNode => ({
  id,
  type: 'rect',
  pageId: 'p1',
  parentId: null,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...attrs },
  text: null,
});

function tokens(): CrystalTokenSet[] {
  return [
    {
      id: 'set',
      name: 'Set',
      status: 'enabled',
      tokens: Array.from({ length: 50 }, (_, i) => ({
        path: `color.c${i}`,
        type: 'color',
        value: { source: '#ffffff' },
      })),
    },
  ] as unknown as CrystalTokenSet[];
}

function doc(nodeAttrs: Record<string, unknown>): CrystalDocument {
  const base = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
    tokenSets: tokens(),
  };
  return withNode(withNode(base, rect('a', nodeAttrs)), rect('b'));
}

describe('documentEquals', () => {
  it('never serializes Tokens when a node differs', () => {
    canonicalInputs.length = 0;
    const a = doc({ x: 1 });
    const b = doc({ x: 2 });
    let tokenReads = 0;
    const token = a.tokenSets[0]!.tokens[0]!;
    const value = token.value;
    Object.defineProperty(token, 'value', {
      enumerable: true,
      get: () => {
        tokenReads += 1;
        return value;
      },
    });
    expect(documentEquals(a, b)).toBe(false);
    expect(tokenReads).toBe(0);
    expect(
      canonicalInputs.some(
        (input) => input === a.tokenSets || input === b.tokenSets,
      ),
    ).toBe(false);
  });

  it('serializes a differing Token section once per section', () => {
    const a = doc({});
    const b = {
      ...doc({}),
      tokenSets: a.tokenSets.map((set) => ({ ...set, extra: undefined })),
    };
    canonicalInputs.length = 0;
    expect(documentEquals(a, b)).toBe(true);
    expect(documentEquals(a, b)).toBe(true);
    expect(
      canonicalInputs.filter(
        (value) => value === a.tokenSets || value === b.tokenSets,
      ),
    ).toHaveLength(2);
  });

  it('agrees with the canonical fingerprint', () => {
    const cases: [CrystalDocument, CrystalDocument][] = [
      [doc({}), doc({})],
      [doc({}), doc({ x: 3 })],
      [doc({}), { ...doc({}), baseFontSize: 20 }],
      [doc({ fill: undefined }), doc({})],
      [doc({}), { ...doc({}), tokenSets: [] }],
    ];
    for (const [a, b] of cases)
      expect(documentEquals(a, b)).toBe(
        documentFingerprint(a) === documentFingerprint(b),
      );
  });
});
