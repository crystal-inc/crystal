import { describe, it, expect } from 'vitest';
import {
  convertLayout,
  convertLayoutChild,
  decodeFigmaPrimaryAxisAlignment,
  encodeFigmaCurrentPrimaryAxisAlignment,
} from '@/features/figma-import/convertLayout';
import { normalizeFigmaAutoLayout as normalizeAutoLayoutBoundary } from '@/features/figma-import/normalizeAutoLayout';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import {
  canonicalizeFlexState,
  createAuthoredFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';

function nc(overrides: Partial<FigmaNodeChange>): FigmaNodeChange {
  return {
    stackMode: 'HORIZONTAL',
    transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
    ...overrides,
  } as FigmaNodeChange;
}

function normalizeFigmaAutoLayout(
  nodeChange: FigmaNodeChange,
  children: readonly BaseNode[],
  push?: (feature: string, reason: string) => void,
) {
  return normalizeAutoLayoutBoundary(
    { kind: 'figma-source', nodeChange, children },
    push,
  );
}

describe('convertLayout: primary axis distribution', () => {
  it('[AL-IMPORT-009] encodes every current distribution to the exact Plugin enum', () => {
    expect(encodeFigmaCurrentPrimaryAxisAlignment('between')).toBe(
      'SPACE_BETWEEN',
    );
    expect(encodeFigmaCurrentPrimaryAxisAlignment('around')).toBe(
      'SPACE_AROUND',
    );
    expect(encodeFigmaCurrentPrimaryAxisAlignment('evenly')).toBe(
      'SPACE_EVENLY',
    );
  });

  it('[AL-IMPORT-010] semantically exports legacy SPACE_EVENLY as current SPACE_BETWEEN', () => {
    const decoded = decodeFigmaPrimaryAxisAlignment({
      surface: 'fig-legacy',
      revision: 'stackJustify',
      rawValue: 'SPACE_EVENLY',
    });
    expect(decoded).toEqual({ value: 'between', diagnostics: [] });
    // The decoder answers with the whole legacy vocabulary, two of whose
    // values, `baseline` and `packed`, the current encoder does not accept.
    // Narrowing here is what lets the round trip below be the same claim the
    // assertion above just made, instead of an assertion the compiler cannot
    // check.
    const { value } = decoded;
    if (value === null || value === 'baseline' || value === 'packed') {
      throw new Error(
        `Legacy SPACE_EVENLY must decode to a current alignment, got ${String(value)}`,
      );
    }
    expect(encodeFigmaCurrentPrimaryAxisAlignment(value)).toBe('SPACE_BETWEEN');
  });

  it('[AL-IMPORT-002][AL-IMPORT-005] maps the modern SPACE_BETWEEN token to space-between', () => {
    // Figma's `.fig` StackJustify enum gained SPACE_BETWEEN=4 in newer schemas;
    // it is what the UI's "Space between" writes today. Previously unhandled →
    // silently imported as packed `min`.
    expect(
      convertLayout(nc({ stackPrimaryAlignItems: 'SPACE_BETWEEN' }))
        ?.distribution.mode,
    ).toBe('between');
  });

  it('[AL-IMPORT-001][AL-IMPORT-003][AL-IMPORT-004][AL-IMPORT-019] decodes current and legacy binary field spellings by provenance', () => {
    expect(
      convertLayout(nc({ stackJustify: 'SPACE_EVENLY' }))?.distribution.mode,
    ).toBe('between');
    expect(
      convertLayout(nc({ stackPrimaryAlignItems: 'SPACE_EVENLY' }))
        ?.distribution.mode,
    ).toBe('evenly');
    expect(
      convertLayout(nc({ stackPrimaryAlignItems: 'SPACE_AROUND' }))
        ?.distribution.mode,
    ).toBe('around');
  });

  it('[AL-IMPORT-006][AL-IMPORT-007][AL-IMPORT-008] decodes Plugin and REST values while ambiguous and future values diagnose', () => {
    expect(
      decodeFigmaPrimaryAxisAlignment({
        surface: 'plugin-current',
        revision: '1.137',
        rawValue: 'SPACE_EVENLY',
      }),
    ).toMatchObject({ value: 'evenly', diagnostics: [] });
    expect(
      decodeFigmaPrimaryAxisAlignment({
        surface: 'rest-current',
        revision: '2026-09',
        rawValue: 'SPACE_AROUND',
      }),
    ).toMatchObject({ value: 'around', diagnostics: [] });
    expect(
      decodeFigmaPrimaryAxisAlignment({
        surface: 'unknown',
        revision: 'missing',
        rawValue: 'SPACE_EVENLY',
      }),
    ).toMatchObject({
      value: null,
      diagnostics: [{ code: 'ambiguous-token' }],
    });
    expect(
      decodeFigmaPrimaryAxisAlignment({
        surface: 'rest-current',
        revision: 'future',
        rawValue: 'SPACE_SURPRISE',
      }),
    ).toMatchObject({ value: null, diagnostics: [{ code: 'unknown-token' }] });
  });

  it('[AL-IMPORT-020] gives the current field stable precedence and reports a semantic conflict', () => {
    const warnings: string[] = [];
    const result = convertLayout(
      nc({
        stackJustify: 'SPACE_EVENLY',
        stackPrimaryAlignItems: 'SPACE_EVENLY',
      }),
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.distribution.mode).toBe('evenly');
    expect(warnings).toEqual([
      expect.stringContaining('conflicts with legacy stackJustify'),
    ]);
  });

  it('reports a mixed-field conflict when distinct future tokens are undecodable', () => {
    const warnings: string[] = [];
    const result = convertLayout(
      nc({
        stackJustify: 'SPACE_LEGACY_FUTURE',
        stackPrimaryAlignItems: 'SPACE_CURRENT_FUTURE',
      }),
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.distribution.mode).toBe('packed');
    expect(warnings).toEqual([
      expect.stringContaining('unknown alignment SPACE_CURRENT_FUTURE'),
      expect.stringContaining('conflicts with legacy stackJustify'),
    ]);
  });

  it('maps the packed positional modes', () => {
    expect(
      convertLayout(nc({ stackPrimaryAlignItems: 'MIN' }))?.alignment
        .horizontal,
    ).toBe('start');
    expect(
      convertLayout(nc({ stackPrimaryAlignItems: 'CENTER' }))?.alignment
        .horizontal,
    ).toBe('center');
    expect(
      convertLayout(nc({ stackPrimaryAlignItems: 'MAX' }))?.alignment
        .horizontal,
    ).toBe('end');
    expect(convertLayout(nc({}))?.alignment.horizontal).toBe('start');
  });

  it('[AL-IMPORT-021] preserves current .fig wrap, counter-axis gap, and line distribution', () => {
    expect(
      convertLayout(
        nc({
          stackWrap: 'WRAP',
          stackSpacing: 8,
          stackCounterSpacing: 12,
          stackCounterAlignContent: 'SPACE_BETWEEN',
        }),
      ),
    ).toMatchObject({
      wrap: true,
      distribution: { mode: 'packed', gap: 8 },
      counterAxis: { mode: 'space-between', gap: 12 },
    });

    expect(
      convertLayout(
        nc({
          stackWrap: 'NO_WRAP',
          stackSpacing: 8,
          stackCounterAlignContent: 'AUTO',
        }),
      ),
    ).toMatchObject({
      wrap: false,
      counterAxis: { mode: 'auto' },
    });
    expect(
      convertLayout(
        nc({
          stackWrap: 'NO_WRAP',
          stackSpacing: 8,
          stackCounterAlignContent: 'AUTO',
        }),
      )?.counterAxis?.gap,
    ).toBeUndefined();
  });

  it('reads a NaN row gap on a wrapping frame as unset', () => {
    // Real .fig files store an unset Kiwi row gap as NaN.
    const layout = convertLayout(
      nc({ stackWrap: 'WRAP', stackCounterSpacing: Number.NaN }),
    );

    expect(layout?.wrap).toBe(true);
    expect(layout?.counterAxis.gap).toBeUndefined();
  });

  it('ignores the unused counter-axis gap when wrap is off', () => {
    const layout = convertLayout(
      nc({ stackWrap: 'NO_WRAP', stackCounterSpacing: Number.NaN }),
    );

    expect(layout?.wrap).toBe(false);
    expect(layout?.counterAxis.gap).toBeUndefined();
  });

  it('[AL-IMPORT-023] decodes raw Kiwi physical padding overrides on all four edges', () => {
    expect(
      convertLayout(
        nc({
          stackPadding: 1,
          stackHorizontalPadding: 2,
          stackVerticalPadding: 3,
          stackPaddingTop: 4,
          stackPaddingRight: 5,
          stackPaddingBottom: 6,
          stackPaddingLeft: 7,
        }),
      )?.padding,
    ).toEqual({ top: 4, right: 5, bottom: 6, left: 7 });
  });

  it('[AL-IMPORT-024] decodes raw Kiwi axis gap aliases while current stackSpacing wins', () => {
    expect(
      convertLayout(
        nc({
          stackMode: 'HORIZONTAL',
          stackHorizontalGap: 11,
          stackVerticalGap: 12,
        }),
      )?.distribution.gap,
    ).toBe(11);
    expect(
      convertLayout(
        nc({
          stackMode: 'VERTICAL',
          stackHorizontalGap: 11,
          stackVerticalGap: 12,
        }),
      )?.distribution.gap,
    ).toBe(12);
    expect(
      convertLayout(
        nc({
          stackMode: 'HORIZONTAL',
          stackSpacing: 9,
          stackHorizontalGap: 11,
        }),
      )?.distribution.gap,
    ).toBe(9);
  });

  it('[AL-IMPORT-022] decodes the current Figma API-shaped container and child fields', () => {
    expect(
      convertLayout(
        nc({
          stackMode: undefined,
          layoutMode: 'VERTICAL',
          layoutSizingHorizontal: 'HUG',
          layoutSizingVertical: 'FIXED',
          layoutWrap: 'NO_WRAP',
          primaryAxisAlignItems: 'MAX',
          counterAxisAlignItems: 'CENTER',
          paddingTop: 1,
          paddingRight: 2,
          paddingBottom: 3,
          paddingLeft: 4,
          itemSpacing: -5,
          stackSpacing: 99,
          counterAxisSpacing: null,
          stackCounterSpacing: 17,
          counterAxisAlignContent: 'AUTO',
          itemReverseZIndex: true,
        }),
      ),
    ).toMatchObject({
      direction: 'vertical',
      sizing: { horizontal: 'hug', vertical: 'fixed' },
      alignment: { horizontal: 'center', vertical: 'end' },
      distribution: { mode: 'packed', gap: -5 },
      wrap: false,
      counterAxis: { mode: 'auto' },
      padding: { top: 1, right: 2, bottom: 3, left: 4 },
      stacking: 'first-on-top',
    });
    expect(
      convertLayoutChild(
        nc({
          layoutSizingHorizontal: 'FILL',
          layoutSizingVertical: 'HUG',
          layoutPositioning: 'ABSOLUTE',
        }),
        'horizontal',
      ),
    ).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'hug' },
      participation: 'absolute',
    });
    expect(
      convertLayoutChild(
        nc({ layoutGrow: 1, layoutAlign: 'STRETCH' }),
        'horizontal',
      ),
    ).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'fill' },
      participation: 'flow',
    });
  });

  it('gives current API-shaped alignment and padding precedence over raw Kiwi aliases', () => {
    expect(
      convertLayout(
        nc({
          primaryAxisAlignItems: 'MAX',
          stackPrimaryAlignItems: 'MIN',
          counterAxisAlignItems: 'CENTER',
          stackCounterAlignItems: 'MAX',
          paddingTop: 1,
          paddingRight: 2,
          paddingBottom: 3,
          paddingLeft: 4,
          stackPaddingTop: 11,
          stackPaddingRight: 12,
          stackPaddingBottom: 13,
          stackPaddingLeft: 14,
        }),
      ),
    ).toMatchObject({
      alignment: { horizontal: 'end', vertical: 'center' },
      padding: { top: 1, right: 2, bottom: 3, left: 4 },
    });
    expect(
      convertLayout(
        nc({
          horizontalPadding: 2,
          verticalPadding: 3,
          stackHorizontalPadding: 12,
          stackVerticalPadding: 13,
        }),
      )?.padding,
    ).toEqual({ top: 3, right: 2, bottom: 3, left: 2 });
  });

  it('decodes the physical sizing and stroke fields used by raw Kiwi', () => {
    expect(
      convertLayout(
        nc({
          stackMode: 'VERTICAL',
          stackWidth: 'RESIZE_TO_FIT_WITH_IMPLICIT_SIZE',
          stackHeight: 'FIXED',
          // Physical fields are authoritative when an older logical field is
          // also present in the same snapshot.
          stackPrimarySizing: 'RESIZE_TO_FIT',
          bordersTakeSpace: true,
        }),
      ),
    ).toMatchObject({
      sizing: { horizontal: 'hug', vertical: 'fixed' },
      strokesIncludedInLayout: true,
    });

    expect(
      convertLayout(
        nc({ bordersTakeSpace: true, strokesIncludedInLayout: false }),
      )?.strokesIncludedInLayout,
    ).toBe(false);
  });

  it('returns null when the frame has no auto-layout', () => {
    expect(convertLayout(nc({ stackMode: 'NONE' }))).toBeNull();
    expect(convertLayout(nc({ stackMode: undefined }))).toBeNull();
  });

  it('[AL-E2E-SAFE-001] rejects non-finite and oversized authored values before any graph write', () => {
    expect(() => convertLayout(nc({ stackSpacing: Number.NaN }))).toThrow(
      'Invalid Figma Auto Layout stackSpacing',
    );
    expect(() =>
      convertLayoutChild(
        nc({ stackChildPrimaryGrow: 1_000_000_001 }),
        'horizontal',
      ),
    ).toThrow('Invalid Figma Auto Layout stackChildPrimaryGrow');
    expect(() => convertLayout(nc({ stackSpacing: null as never }))).toThrow(
      'Invalid Figma Auto Layout stackSpacing',
    );
    expect(() =>
      convertLayout(nc({ stackPaddingTop: Number.POSITIVE_INFINITY })),
    ).toThrow('Invalid Figma Auto Layout stackPaddingTop');
    expect(() => convertLayout(nc({ stackHorizontalGap: Number.NaN }))).toThrow(
      'Invalid Figma Auto Layout stackHorizontalGap',
    );
    expect(() =>
      convertLayoutChild(
        nc({ stackChildPrimaryGrow: null as never }),
        'horizontal',
      ),
    ).toThrow('Invalid Figma Auto Layout stackChildPrimaryGrow');
  });

  it('[AL-IMPORT-027] preserves a current Figma Grid frame as snapshot geometry instead of failing the whole import', () => {
    for (const source of [
      nc({ stackMode: 'GRID' }),
      nc({ stackMode: undefined, layoutMode: 'GRID' }),
    ]) {
      const warnings: string[] = [];
      expect(
        convertLayout(source, (feature, reason) =>
          warnings.push(`${feature}: ${reason}`),
        ),
      ).toBeNull();
      expect(warnings).toEqual([expect.stringContaining('Figma Grid')]);
    }
  });

  it('rejects unknown future mode, sizing, cross-align, and child enums', () => {
    expect(() => convertLayout(nc({ stackMode: 'FUTURE' }))).toThrow(
      'Invalid Figma Auto Layout stackMode',
    );
    expect(() => convertLayout(nc({ stackPrimarySizing: 'FUTURE' }))).toThrow(
      'Invalid Figma Auto Layout stackPrimarySizing',
    );
    expect(() => convertLayout(nc({ stackWidth: 'FUTURE' }))).toThrow(
      'Invalid Figma Auto Layout stackWidth',
    );
    expect(() =>
      convertLayout(nc({ bordersTakeSpace: 'yes' as never })),
    ).toThrow('Invalid Figma Auto Layout bordersTakeSpace');
    expect(() =>
      convertLayout(nc({ stackCounterAlignItems: 'FUTURE' })),
    ).toThrow('Invalid Figma Auto Layout cross alignment');
    expect(() =>
      convertLayoutChild(nc({ stackPositioning: 'FUTURE' }), 'horizontal'),
    ).toThrow('Invalid Figma Auto Layout stackPositioning');
    expect(() =>
      convertLayoutChild(nc({ stackChildAlignSelf: 'FUTURE' }), 'horizontal'),
    ).toThrow('Invalid Figma Auto Layout stackChildAlignSelf');
    expect(() =>
      convertLayoutChild(nc({ minWidth: -1 }), 'horizontal'),
    ).toThrow('Invalid Figma Auto Layout minWidth');
    expect(() => convertLayout(nc({ stackWrap: 'WRAP_REVERSE' }))).toThrow(
      'Invalid Figma Auto Layout stackWrap',
    );
    expect(() =>
      convertLayout(nc({ stackCounterAlignContent: 'CENTER' })),
    ).toThrow('Invalid Figma Auto Layout stackCounterAlignContent');
    expect(() =>
      convertLayout(nc({ stackWrap: 'WRAP', stackCounterSpacing: -1 })),
    ).toThrow('Invalid Figma Auto Layout stackCounterSpacing');
    expect(() =>
      convertLayout(nc({ stackMode: 'VERTICAL', stackWrap: 'WRAP' })),
    ).toThrow('Invalid Figma Auto Layout stackWrap');
  });
});

describe('convertLayoutChild: flex-grow', () => {
  it('decodes current physical sizing and positioning shorthands', () => {
    expect(
      convertLayoutChild(
        nc({
          layoutSizingHorizontal: 'FILL',
          layoutSizingVertical: 'HUG',
          layoutPositioning: 'ABSOLUTE',
        }),
        'horizontal',
      ),
    ).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'hug' },
      participation: 'absolute',
    });
  });

  it('decodes current layoutGrow/layoutAlign when physical shorthands are absent', () => {
    expect(
      convertLayoutChild(
        nc({ layoutGrow: 1, layoutAlign: 'STRETCH' }),
        'horizontal',
      ),
    ).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'fill' },
      participation: 'flow',
    });
  });

  it('maps stackChildPrimaryGrow > 0 to a fill child', () => {
    const child = convertLayoutChild(
      nc({ stackChildPrimaryGrow: 1 }),
      'horizontal',
    );
    expect(child?.sizing.horizontal).toBe('fill');
  });

  it('[AL-IMPORT-013] normalizes a non-trivial grow weight to current binary Fill with a report entry', () => {
    const warnings: string[] = [];
    const child = convertLayoutChild(
      nc({ stackChildPrimaryGrow: 2.5 }),
      'horizontal',
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(child?.sizing.horizontal).toBe('fill');
    expect(warnings).toEqual([expect.stringContaining('weighted grow')]);
  });

  it('maps a non-growing child to fixed sizing', () => {
    expect(
      convertLayoutChild(nc({ stackChildPrimaryGrow: 0 }), 'horizontal'),
    ).toBeNull();
    expect(convertLayoutChild(nc({}), 'horizontal')).toBeNull();
  });

  it('treats raw Kiwi AUTO align-self as inherited alignment', () => {
    expect(
      convertLayoutChild(nc({ stackChildAlignSelf: 'AUTO' }), 'horizontal'),
    ).toBeNull();
  });

  it('keeps STRETCH cross sizing independent of grow', () => {
    const child = convertLayoutChild(
      nc({ stackChildAlignSelf: 'STRETCH' }),
      'horizontal',
    );
    expect(child?.sizing.vertical).toBe('fill');
  });

  it('accepts deprecated positional child alignment for boundary migration', () => {
    const warnings: string[] = [];
    expect(
      convertLayoutChild(
        nc({ layoutAlign: 'CENTER' }),
        'horizontal',
        (feature, reason) => warnings.push(`${feature}: ${reason}`),
      ),
    ).toBeNull();
    expect(warnings).toEqual([
      expect.stringContaining('positional child alignment'),
    ]);
  });
});

describe('normalizeFigmaAutoLayout: geometry-first legacy migration', () => {
  function child(id: string, x: number, width: number, rotation = 0) {
    const node = createNode('rect', {
      transform: { x, y: 0, width, height: 20, rotation },
    });
    node.id = id;
    return node;
  }

  function fillFrame(id: string, padding: number) {
    const node = createNode('frame', {
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: padding, bottom: 0, left: padding },
          strokesIncludedInLayout: false,
        },
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    node.id = id;
    return node;
  }

  function sourceChild(
    x: number,
    layoutAlign: 'MIN' | 'CENTER' | 'MAX',
  ): FigmaNodeChange {
    return nc({
      size: { x: 20, y: 20 },
      transform: { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: 0 },
      layoutAlign,
    });
  }

  it('[AL-IMPORT-011] lifts uniform deprecated child alignment to the parent cross axis', () => {
    const first = child('first', 0, 20);
    const second = child('second', 30, 20);
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 40 },
          stackPrimaryAlignItems: 'MIN',
        }),
        children: [first, second],
        sourceByNodeId: new Map([
          [first.id, sourceChild(0, 'CENTER')],
          [second.id, sourceChild(30, 'CENTER')],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.flexLayout.alignment.vertical).toBe('center');
    expect(
      [...(result?.childLayoutPatches.values() ?? [])].some(
        (item) => item.participation === 'absolute',
      ),
    ).toBe(false);
    expect(warnings).toEqual([
      expect.stringContaining('lifted to parent cross alignment'),
    ]);
  });

  it('materializes earliest Kiwi container stretch as physical Fill on inheriting children', () => {
    const first = child('first', 0, 20);
    const second = child('second', 30, 20);
    const result = normalizeAutoLayoutBoundary({
      kind: 'figma-source',
      nodeChange: nc({
        size: { x: 100, y: 40 },
        stackJustify: 'MIN',
        stackCounterAlign: 'STRETCH',
      }),
      children: [first, second],
      sourceByNodeId: new Map([
        [
          first.id,
          nc({
            size: { x: 20, y: 20 },
            transform: {
              m00: 1,
              m01: 0,
              m02: 0,
              m10: 0,
              m11: 1,
              m12: 0,
            },
          }),
        ],
        [
          second.id,
          nc({
            size: { x: 20, y: 20 },
            transform: {
              m00: 1,
              m01: 0,
              m02: 30,
              m10: 0,
              m11: 1,
              m12: 0,
            },
            stackChildAlignSelf: 'AUTO',
          }),
        ],
      ]),
    });

    expect(result?.childLayoutPatches.get(first.id)?.sizing).toEqual({
      horizontal: 'fixed',
      vertical: 'fill',
    });
    expect(result?.childLayoutPatches.get(second.id)?.sizing).toEqual({
      horizontal: 'fixed',
      vertical: 'fill',
    });
  });

  it('does not resurrect raw parent stretch when current API cross alignment is present', () => {
    const only = child('only', 0, 20);
    const result = normalizeAutoLayoutBoundary({
      kind: 'figma-source',
      nodeChange: nc({
        size: { x: 100, y: 40 },
        counterAxisAlignItems: 'CENTER',
        stackCounterAlignItems: 'STRETCH',
      }),
      children: [only],
      sourceByNodeId: new Map([
        [
          only.id,
          nc({
            size: { x: 20, y: 20 },
            transform: {
              m00: 1,
              m01: 0,
              m02: 0,
              m10: 0,
              m11: 1,
              m12: 0,
            },
          }),
        ],
      ]),
    });

    expect(result?.flexLayout.alignment.vertical).toBe('center');
    expect(result?.childLayoutPatches.get(only.id)).toBeUndefined();
  });

  it('canonicalizes vertical Baseline to Center before persisting the imported frame', () => {
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          layoutMode: 'VERTICAL',
          size: { x: 100, y: 40 },
          counterAxisAlignItems: 'BASELINE',
        }),
        children: [],
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.flexLayout.alignment.horizontal).toBe('center');
    expect(warnings).toEqual([
      expect.stringContaining('vertical flow cannot use Baseline'),
    ]);
  });

  it('keeps imported main-axis Fill and makes its Hug parent Fixed', () => {
    const only = child('only', 0, 20);
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          layoutMode: 'HORIZONTAL',
          primaryAxisSizingMode: 'AUTO',
          size: { x: 100, y: 40 },
        }),
        children: [only],
        sourceByNodeId: new Map([
          [
            only.id,
            nc({
              size: { x: 20, y: 20 },
              transform: {
                m00: 1,
                m01: 0,
                m02: 0,
                m10: 0,
                m11: 1,
                m12: 0,
              },
              layoutSizingHorizontal: 'FILL',
            }),
          ],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.flexLayout.sizing.horizontal).toBe('fixed');
    expect(result?.childLayoutPatches.get(only.id)?.sizing.horizontal).toBe(
      'fill',
    );
    expect(warnings).toEqual([
      expect.stringContaining('main-axis Fill requires a Fixed parent'),
    ]);
  });

  it('hugs along its direction and is fixed across it where the file says nothing', () => {
    expect(convertLayout(nc({}))?.sizing).toEqual({
      horizontal: 'hug',
      vertical: 'fixed',
    });
    expect(convertLayout(nc({ stackMode: 'VERTICAL' }))?.sizing).toEqual({
      horizontal: 'fixed',
      vertical: 'hug',
    });
  });

  it('reads SPACE_EVENLY by where the layers stand', () => {
    const modeWith = (starts: readonly number[]) =>
      normalizeFigmaAutoLayout(
        nc({
          size: { x: 100, y: 20 },
          stackPrimaryAlignItems: 'SPACE_EVENLY',
          stackPrimarySizing: 'FIXED',
          stackHorizontalPadding: 10,
          stackPaddingRight: 10,
        }),
        starts.map((x) => child(`at ${x}`, x, 20)),
      )?.flexLayout.distribution.mode;
    // Free: 40 px. Between leaves all of it in the middle, evenly a third each.
    expect(modeWith([10, 70])).toBe('between');
    expect(modeWith([23.333, 56.667])).toBe('evenly');
    // One layer alone stands in the middle in both.
    expect(modeWith([40])).toBe('evenly');
  });

  it('allows cross Fill under Hug while another flow child supplies intrinsic size', () => {
    const fill = child('fill', 0, 20);
    const fixed = child('fixed', 30, 20);
    const result = normalizeAutoLayoutBoundary({
      kind: 'figma-source',
      nodeChange: nc({
        size: { x: 100, y: 40 },
        counterAxisSizingMode: 'AUTO',
      }),
      children: [fill, fixed],
      sourceByNodeId: new Map([
        [
          fill.id,
          nc({
            size: { x: 20, y: 20 },
            transform: {
              m00: 1,
              m01: 0,
              m02: 0,
              m10: 0,
              m11: 1,
              m12: 0,
            },
            layoutSizingVertical: 'FILL',
          }),
        ],
        [
          fixed.id,
          nc({
            size: { x: 20, y: 20 },
            transform: {
              m00: 1,
              m01: 0,
              m02: 30,
              m10: 0,
              m11: 1,
              m12: 0,
            },
          }),
        ],
      ]),
    });

    expect(result?.flexLayout.sizing.vertical).toBe('hug');
    expect(result?.childLayoutPatches.get(fill.id)?.sizing.vertical).toBe(
      'fill',
    );
  });

  it('makes a cross-axis Hug parent Fixed when every flow child is Fill', () => {
    const only = child('only', 0, 20);
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 40 },
          counterAxisSizingMode: 'AUTO',
        }),
        children: [only],
        sourceByNodeId: new Map([
          [
            only.id,
            nc({
              size: { x: 20, y: 20 },
              transform: {
                m00: 1,
                m01: 0,
                m02: 0,
                m10: 0,
                m11: 1,
                m12: 0,
              },
              layoutSizingVertical: 'FILL',
            }),
          ],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.flexLayout.sizing.vertical).toBe('fixed');
    expect(warnings).toEqual([
      expect.stringContaining('only cross-axis Fill children'),
    ]);
  });

  it('makes a non-empty Auto-distributed Hug main axis Fixed', () => {
    const only = child('only', 0, 20);
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 40 },
          primaryAxisSizingMode: 'AUTO',
          primaryAxisAlignItems: 'SPACE_BETWEEN',
        }),
        children: [only],
        sourceByNodeId: new Map([
          [
            only.id,
            nc({
              size: { x: 20, y: 20 },
              transform: {
                m00: 1,
                m01: 0,
                m02: 0,
                m10: 0,
                m11: 1,
                m12: 0,
              },
            }),
          ],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.flexLayout.sizing.horizontal).toBe('fixed');
    expect(warnings).toEqual([
      expect.stringContaining(
        'automatic distribution requires a Fixed main axis',
      ),
    ]);
  });

  it('materializes wrapped cross-axis Fill as Fixed for flow, hidden, and absolute children', () => {
    const flow = child('flow', 0, 20);
    const hidden = child('hidden', 30, 20);
    hidden.components.appearance.visible = false;
    const absolute = child('absolute', 60, 20);
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 40 },
          layoutWrap: 'WRAP',
        }),
        children: [flow, hidden, absolute],
        sourceByNodeId: new Map([
          [
            flow.id,
            nc({
              size: { x: 20, y: 20 },
              transform: {
                m00: 1,
                m01: 0,
                m02: 0,
                m10: 0,
                m11: 1,
                m12: 0,
              },
              layoutSizingVertical: 'FILL',
            }),
          ],
          [
            hidden.id,
            nc({
              size: { x: 20, y: 20 },
              transform: {
                m00: 1,
                m01: 0,
                m02: 30,
                m10: 0,
                m11: 1,
                m12: 0,
              },
              layoutSizingVertical: 'FILL',
            }),
          ],
          [
            absolute.id,
            nc({
              size: { x: 20, y: 20 },
              transform: {
                m00: 1,
                m01: 0,
                m02: 60,
                m10: 0,
                m11: 1,
                m12: 0,
              },
              layoutSizingVertical: 'FILL',
              layoutPositioning: 'ABSOLUTE',
            }),
          ],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    for (const item of [flow, hidden, absolute]) {
      expect(result?.childLayoutPatches.get(item.id)?.sizing.vertical).toBe(
        'fixed',
      );
    }
    expect(warnings).toEqual([
      expect.stringContaining('wrapped cross-axis Fill'),
    ]);
  });

  it('[AL-IMPORT-012] retains snapshot geometry for mixed deprecated child alignment', () => {
    const first = child('first', 0, 20);
    const second = child('second', 30, 20);
    const warnings: string[] = [];
    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 40 },
          stackPrimaryAlignItems: 'MIN',
        }),
        children: [first, second],
        sourceByNodeId: new Map([
          [first.id, sourceChild(0, 'MIN')],
          [second.id, sourceChild(30, 'MAX')],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(
      [...(result?.childLayoutPatches.values() ?? [])].map(
        (item) => item.participation,
      ),
    ).toEqual(['absolute', 'absolute']);
    expect(warnings).toEqual([
      expect.stringContaining('mixed positional child alignment'),
    ]);
  });

  function resolveNormalized(
    result: NonNullable<ReturnType<typeof normalizeFigmaAutoLayout>>,
    children: ReturnType<typeof child>[],
    width: number,
    height: number,
  ) {
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width, height, rotation: 0 },
      children: { clipContent: false, flexLayout: result.flexLayout },
    });
    for (const childNode of children) {
      const patch = result.childLayoutPatches.get(childNode.id);
      if (patch) childNode.components.layoutChild = patch;
    }
    const authored = createAuthoredFlexState(frame, children, {
      surface: 'fig-import',
      revision: 'test',
    })!;
    return resolveFlexLayout(canonicalizeFlexState(authored).state);
  }

  it('[AL-E2E-IMPORT-002] reduces impossible legacy padding symmetrically to preserve the snapshot frame', () => {
    const warnings: string[] = [];
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 50, y: 20 }, stackJustify: 'MIN', stackPadding: 30 }),
      [],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.flexLayout.padding).toEqual({
      top: 10,
      right: 25,
      bottom: 10,
      left: 25,
    });
    expect(warnings).toEqual([expect.stringContaining('padding')]);
  });

  it('[AL-E2E-IMPORT-003] materializes a legacy negative automatic gap as a legal explicit gap', () => {
    const warnings: string[] = [];
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 100, y: 20 }, stackJustify: 'SPACE_EVENLY' }),
      [child('a', 0, 70), child('b', 30, 70)],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.flexLayout.distribution).toEqual({
      mode: 'packed',
      gap: -40,
    });
    const children = [child('a', 0, 70), child('b', 30, 70)];
    const resolved = resolveNormalized(result!, children, 100, 20);
    expect(resolved.items.get('a')).toMatchObject({ x: 0, width: 70 });
    expect(resolved.items.get('b')).toMatchObject({ x: 30, width: 70 });
    expect(warnings).toEqual([
      expect.stringContaining('negative automatic gap'),
    ]);
  });

  it('measures legacy overlap from transformed reservations, not raw boxes', () => {
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 80, y: 60 }, stackJustify: 'SPACE_EVENLY' }),
      [child('a', -10, 40, 90), child('b', 5, 40, 90)],
    );
    expect(result?.flexLayout.distribution).toEqual({
      mode: 'packed',
      gap: -5,
    });
  });

  it('[AL-E2E-IMPORT-004] maps a lone legacy Between child to Around so its centered snapshot remains centered', () => {
    const warnings: string[] = [];
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 100, y: 20 }, stackJustify: 'SPACE_EVENLY' }),
      [child('only', 40, 20)],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.flexLayout.distribution.mode).toBe('around');
    const resolved = resolveNormalized(
      result!,
      [child('only', 40, 20)],
      100,
      20,
    );
    expect(resolved.items.get('only')).toMatchObject({ x: 40, width: 20 });
    expect(warnings).toEqual([expect.stringContaining('lone legacy Between')]);
  });

  it('excludes non-participating slice nodes from legacy flow decisions', () => {
    const only = child('only', 40, 20);
    const slice = createNode('slice', {
      transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
    });
    slice.id = 'slice';
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 100, y: 20 }, stackJustify: 'SPACE_EVENLY' }),
      [only, slice],
    );

    expect(result?.flexLayout.distribution.mode).toBe('around');
    expect(result?.childLayoutPatches.has(slice.id)).toBe(false);
  });

  it('materializes legacy center/outside stroke participation into current padding', () => {
    const warnings: string[] = [];
    const result = normalizeFigmaAutoLayout(
      nc({
        size: { x: 100, y: 100 },
        stackJustify: 'MIN',
        stackPadding: 10,
        strokesIncludedInLayout: true,
        strokeAlign: 'CENTER',
        strokeWeight: 8,
        strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      }),
      [],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.flexLayout.padding).toEqual({
      top: 14,
      right: 14,
      bottom: 14,
      left: 14,
    });
    expect(result?.flexLayout.strokesIncludedInLayout).toBe(false);
    expect(warnings).toEqual([expect.stringContaining('stroke participation')]);
  });

  it('honors the raw legacy bordersTakeSpace alias during stroke migration', () => {
    const result = normalizeFigmaAutoLayout(
      nc({
        size: { x: 100, y: 100 },
        stackJustify: 'MIN',
        stackPadding: 10,
        bordersTakeSpace: true,
        strokeAlign: 'OUTSIDE',
        strokeWeight: 6,
        strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      }),
      [],
    );

    expect(result?.flexLayout.padding).toEqual({
      top: 16,
      right: 16,
      bottom: 16,
      left: 16,
    });
    expect(result?.flexLayout.strokesIncludedInLayout).toBe(false);
  });

  it('materializes each legacy center-stroke side into its physical padding', () => {
    const result = normalizeFigmaAutoLayout(
      nc({
        size: { x: 100, y: 100 },
        stackJustify: 'MIN',
        stackPadding: 10,
        strokesIncludedInLayout: true,
        strokeAlign: 'CENTER',
        strokeWeight: 1,
        borderStrokeWeightsIndependent: true,
        borderTopWeight: 2,
        borderRightWeight: 4,
        borderBottomWeight: 6,
        borderLeftWeight: 8,
        strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      }),
      [],
    );

    expect(result?.flexLayout.padding).toEqual({
      top: 11,
      right: 12,
      bottom: 13,
      left: 14,
    });
    expect(result?.flexLayout.strokesIncludedInLayout).toBe(false);
  });

  it('reduces legacy padding against a participating current Inside stroke', () => {
    const result = normalizeFigmaAutoLayout(
      nc({
        size: { x: 100, y: 100 },
        stackJustify: 'MIN',
        stackPadding: 48,
        strokesIncludedInLayout: true,
        strokeAlign: 'INSIDE',
        strokeWeight: 5,
        strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      }),
      [],
    );
    expect(result?.flexLayout.padding).toEqual({
      top: 45,
      right: 45,
      bottom: 45,
      left: 45,
    });
    expect(result?.flexLayout.strokesIncludedInLayout).toBe(true);
  });

  it('does not rewrite layout for a fully transparent gradient stroke', () => {
    const warnings: string[] = [];
    const result = normalizeFigmaAutoLayout(
      nc({
        size: { x: 100, y: 100 },
        stackJustify: 'MIN',
        stackPadding: 10,
        strokesIncludedInLayout: true,
        strokeAlign: 'OUTSIDE',
        strokeWeight: 8,
        strokePaints: [
          {
            type: 'GRADIENT_LINEAR',
            stops: [
              { position: 0, color: { r: 0, g: 0, b: 0, a: 0 } },
              { position: 1, color: { r: 1, g: 1, b: 1, a: 0 } },
            ],
          },
        ],
      }),
      [],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.flexLayout.padding).toEqual({
      top: 10,
      right: 10,
      bottom: 10,
      left: 10,
    });
    expect(warnings).toEqual([]);
  });

  it('retains snapshot geometry when legacy flow inherited a child outside stroke', () => {
    const warnings: string[] = [];
    const first = child('first', 0, 20);
    const second = child('second', 40, 20);
    const identityAt = (x: number): FigmaNodeChange =>
      nc({
        size: { x: 20, y: 20 },
        transform: { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: 0 },
      });
    const stroked = identityAt(0);
    stroked.strokeAlign = 'OUTSIDE';
    stroked.strokeWeight = 4;
    stroked.strokePaints = [
      { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } },
    ];

    const result = normalizeAutoLayoutBoundary(
      {
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 20 },
          stackJustify: 'MIN',
          strokesIncludedInLayout: true,
        }),
        children: [first, second],
        sourceByNodeId: new Map([
          [first.id, stroked],
          [second.id, identityAt(40)],
        ]),
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(result?.childLayoutPatches.get(first.id)?.participation).toBe(
      'absolute',
    );
    expect(result?.childLayoutPatches.get(second.id)?.participation).toBe(
      'absolute',
    );
    expect(warnings).toEqual([
      expect.stringContaining('legacy child stroke participation'),
    ]);
  });

  it('freezes unequal-inset legacy Fill children at their snapshot outer sizes', () => {
    const warnings: string[] = [];
    const first = fillFrame('first', 0);
    const second = fillFrame('second', 10);
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 100, y: 20 }, stackJustify: 'MIN' }),
      [first, second],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.childLayoutPatches.get(first.id)?.sizing.horizontal).toBe(
      'fixed',
    );
    expect(result?.childLayoutPatches.get(second.id)?.sizing.horizontal).toBe(
      'fixed',
    );
    expect(warnings).toEqual([expect.stringContaining('equal-outer Fill')]);
  });

  it('keeps legacy Fill children that differ only by an Inside stroke as Fill', () => {
    const warnings: string[] = [];
    const first = fillFrame('first', 10);
    const second = fillFrame('second', 10);
    second.components.children!.flexLayout = {
      ...second.components.children!.flexLayout!,
      strokesIncludedInLayout: true,
    };
    second.components.strokes = {
      strokes: [
        {
          ...createDefaultStroke(),
          position: 'inside',
          weight: uniformValue(4),
        },
      ],
    };
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 100, y: 20 }, stackJustify: 'MIN' }),
      [first, second],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(
      result?.childLayoutPatches.get(first.id)?.sizing.horizontal,
    ).not.toBe('fixed');
    expect(
      result?.childLayoutPatches.get(second.id)?.sizing.horizontal,
    ).not.toBe('fixed');
    expect(warnings).not.toContainEqual(
      expect.stringContaining('equal-outer Fill'),
    );
  });

  it('falls back to absolute snapshot geometry for an unknown future alignment', () => {
    const warnings: string[] = [];
    const first = child('first', 7, 20);
    const second = child('second', 71, 20);
    const result = normalizeFigmaAutoLayout(
      nc({ size: { x: 100, y: 20 }, stackPrimaryAlignItems: 'SPACE_FUTURE' }),
      [first, second],
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );
    expect(result?.flexLayout.distribution.mode).toBe('packed');
    expect(result?.flexLayout.sizing).toEqual({
      horizontal: 'fixed',
      vertical: 'fixed',
    });
    expect(result?.childLayoutPatches.get(first.id)?.participation).toBe(
      'absolute',
    );
    expect(result?.childLayoutPatches.get(second.id)?.participation).toBe(
      'absolute',
    );
    expect(warnings).toEqual([
      expect.stringContaining('unknown alignment SPACE_FUTURE'),
    ]);
  });

  it('rejects partial child source geometry before producing persisted state', () => {
    const only = child('only', 0, 20);
    expect(() =>
      normalizeAutoLayoutBoundary({
        kind: 'figma-source',
        nodeChange: nc({ size: { x: 100, y: 20 }, stackJustify: 'MIN' }),
        children: [only],
        sourceByNodeId: new Map([
          [only.id, nc({ size: { x: 20, y: 20 }, transform: undefined })],
        ]),
      }),
    ).toThrow('size and transform are required');
  });

  it('rejects a missing container transform before producing persisted state', () => {
    expect(() =>
      normalizeAutoLayoutBoundary({
        kind: 'figma-source',
        nodeChange: nc({
          size: { x: 100, y: 20 },
          transform: undefined,
          stackJustify: 'MIN',
        }),
        children: [],
      }),
    ).toThrow('container transform');
  });

  it('[AL-E2E-IMPORT-001] accepts an already-current state byte-for-byte without repeating degradations', () => {
    const first = normalizeFigmaAutoLayout(
      nc({ size: { x: 50, y: 20 }, stackJustify: 'MIN', stackPadding: 30 }),
      [],
    )!;
    const warnings: string[] = [];
    const second = normalizeAutoLayoutBoundary(
      {
        kind: 'current-authored',
        flexLayout: first.flexLayout,
      },
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    )!;
    expect(JSON.stringify(second.flexLayout)).toBe(
      JSON.stringify(first.flexLayout),
    );
    expect(warnings).toEqual([]);
  });
});

describe('convertLayout: baseline cross-align (L3-baseline)', () => {
  it('maps Figma BASELINE counter-align to our baseline', () => {
    expect(
      convertLayout(nc({ stackCounterAlignItems: 'BASELINE' }))?.alignment
        .vertical,
    ).toBe('baseline');
  });

  it('keeps mapping the positional cross-align modes', () => {
    expect(
      convertLayout(nc({ stackCounterAlignItems: 'MIN' }))?.alignment.vertical,
    ).toBe('start');
    expect(
      convertLayout(nc({ stackCounterAlignItems: 'CENTER' }))?.alignment
        .vertical,
    ).toBe('center');
    expect(
      convertLayout(nc({ stackCounterAlignItems: 'MAX' }))?.alignment.vertical,
    ).toBe('end');
  });
});

describe('convertLayoutChild: min/max sizing (L3-minmax)', () => {
  it('[AL-IMPORT-026] decodes raw Kiwi minSize/maxSize vectors onto physical bounds', () => {
    expect(
      convertLayoutChild(
        nc({
          minSize: { x: 12, y: 3 },
          maxSize: { x: 60, y: 40 },
        }),
        'horizontal',
      ),
    ).toMatchObject({
      bounds: {
        horizontal: { min: 12, max: 60 },
        vertical: { min: 3, max: 40 },
      },
    });
  });

  it('reads a NaN raw Kiwi vector axis as no bound on that axis', () => {
    // Figma writes an unclamped axis as a non-finite number.
    const child = convertLayoutChild(
      nc({
        minSize: { value: { x: Number.NaN, y: 24 } },
        maxSize: { value: { x: 840, y: Number.POSITIVE_INFINITY } },
      }),
      'horizontal',
    );
    expect(child?.bounds.horizontal).toEqual({ max: 840 });
    expect(child?.bounds.vertical).toEqual({ min: 24 });
  });

  it('carries Figma min/max width/height 1:1', () => {
    const child = convertLayoutChild(
      nc({
        stackChildPrimaryGrow: 1,
        minWidth: 40,
        maxWidth: 200,
        minHeight: 10,
        maxHeight: 80,
      }),
      'horizontal',
    );
    expect(child?.bounds.horizontal).toEqual({ min: 40, max: 200 });
    expect(child?.bounds.vertical).toEqual({ min: 10, max: 80 });
  });

  it('treats null clamps as absent (no field)', () => {
    const child = convertLayoutChild(
      nc({
        stackChildPrimaryGrow: 1,
        minWidth: null,
        maxWidth: null,
        minHeight: null,
        maxHeight: null,
      }),
      'horizontal',
    );
    expect(child?.bounds.horizontal).toEqual({});
    expect(child?.bounds.vertical).toEqual({});
  });

  it('persists the component for a fixed/fixed child that only has a clamp', () => {
    // Without the clamp this would be null (all defaults); the clamp forces it.
    const child = convertLayoutChild(nc({ maxWidth: 120 }), 'horizontal');
    expect(child).not.toBeNull();
    expect(child?.sizing.horizontal).toBe('fixed');
    expect(child?.bounds.horizontal.max).toBe(120);
  });

  it('canonicalizes an inverted bound pair before it reaches persisted state', () => {
    const warnings: string[] = [];
    const child = convertLayoutChild(
      nc({ minWidth: 80, maxWidth: 20 }),
      'horizontal',
      (feature, reason) => warnings.push(`${feature}: ${reason}`),
    );

    expect(child?.bounds.horizontal).toEqual({ min: 80, max: 80 });
    expect(warnings).toEqual([
      expect.stringContaining('horizontal max 20 was raised to min 80'),
    ]);
  });
});
