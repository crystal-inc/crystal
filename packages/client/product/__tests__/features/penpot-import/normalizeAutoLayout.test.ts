import { describe, expect, it } from 'vitest';
import { createAuthoredFlexState } from '@repo/engine/layout';
import { SOURCE_IMPORT_LIMITS } from '@repo/engine/import';
import {
  createNode,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  normalizePenpotAutoLayout,
  type PenpotAutoLayoutSource,
  type PenpotChildSource,
} from '@/features/penpot-import/normalizeAutoLayout';

function namedNode(
  type: 'frame' | 'rect' | 'text' | 'slice',
  id: string,
): BaseNode {
  const node = createNode(type, {
    transform: { x: 91, y: 92, width: 93, height: 94 },
  });
  node.id = id;
  return node;
}

function source(
  overrides: Partial<PenpotAutoLayoutSource> = {},
): PenpotAutoLayoutSource {
  return {
    bounds: { x: 10, y: 20, width: 320, height: 180 },
    direction: 'row',
    wrap: 'nowrap',
    justifyContent: 'start',
    alignItems: 'start',
    alignContent: 'start',
    horizontalSizing: 'fix',
    verticalSizing: 'auto',
    padding: { top: -4, right: 12, bottom: 16, left: -8 },
    gap: { row: -3, column: 7.5 },
    ...overrides,
  };
}

function child(
  node: BaseNode,
  overrides: Partial<Omit<PenpotChildSource, 'node'>> = {},
): PenpotChildSource {
  return {
    node,
    bounds: { x: 30, y: 40, width: 50, height: 60 },
    horizontalSizing: 'fill',
    verticalSizing: 'fix',
    alignSelf: 'auto',
    absolute: false,
    hidden: false,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
    ...overrides,
  };
}

describe('normalizePenpotAutoLayout', () => {
  it('[AL-E2E-IMPORT-005] losslessly maps the common subset and leaves nested/text/component payloads intact', () => {
    const container = namedNode('frame', 'container');
    container.components.valueSources = {
      sources: {
        'layout:gap': { source: '{stale.gap}' },
        'appearance:opacity': { source: '{opacity.muted}' },
      },
    };
    const nested = namedNode('frame', 'nested');
    nested.components.componentProperties = { values: { density: 'compact' } };
    const text = namedNode('text', 'text');
    const originalText = textFragmentToPmJson(text.components.text!.doc);

    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container,
      source: source({ justifyContent: 'evenly', alignItems: 'center' }),
      order: ['nested', 'text'],
      children: [
        child(nested, {
          minWidth: {
            kind: 'binding',
            source: '{size.card.min}',
            resolvedValue: 11,
          },
          maxWidth: 222,
          minHeight: 9,
          maxHeight: 99,
        }),
        child(text, {
          horizontalSizing: 'auto',
          verticalSizing: 'auto',
          hidden: true,
        }),
      ],
    });

    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.diagnostics).toEqual([]);
    expect(result.container.components.children).toMatchObject({
      flexLayout: {
        direction: 'horizontal',
        distribution: { mode: 'evenly', gap: 7.5 },
        padding: { top: -4, right: 12, bottom: 16, left: -8 },
        strokesIncludedInLayout: false,
      },
    });
    expect(result.container.components.valueSources?.sources).toEqual({
      'appearance:opacity': { source: '{opacity.muted}' },
    });
    expect(result.children[0]?.components.layoutChild).toMatchObject({
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: {
        horizontal: { min: 11, max: 222 },
        vertical: { min: 9, max: 99 },
      },
    });
    expect(result.children[0]?.components.componentProperties).toEqual({
      values: { density: 'compact' },
    });
    expect(result.children[0]?.components.valueSources?.sources).toMatchObject({
      'transform:minWidth': { source: '{size.card.min}' },
    });
    expect(result.children[1]?.components.appearance.visible).toBe(false);
    expect(
      textFragmentToPmJson(result.children[1]!.components.text!.doc),
    ).toEqual(originalText);
    expect(container.components.children?.flexLayout).toBeUndefined();
    expect(nested.components.layoutChild).toBeUndefined();
    expect(
      result.children.every((entry) => entry.parentId === container.id),
    ).toBe(true);
  });

  it.each(['row-reverse', 'column-reverse'] as const)(
    '[AL-IMPORT-014] materializes %s identity order exactly once',
    (direction) => {
      const result = normalizePenpotAutoLayout({
        kind: 'penpot-source',
        container: namedNode('frame', 'container'),
        source: source({ direction }),
        order: ['a', 'b', 'c'],
        children: [
          child(namedNode('rect', 'a')),
          child(namedNode('rect', 'b')),
          child(namedNode('rect', 'c')),
        ],
      });
      expect(result.status).toBe('normalized');
      if (result.status !== 'normalized') return;
      expect(result.children.map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
      expect(result.container.components.children?.flexLayout?.direction).toBe(
        direction === 'row-reverse' ? 'horizontal' : 'vertical',
      );

      const second = normalizePenpotAutoLayout({
        kind: 'current-authored',
        normalized: result,
      });
      expect(second).not.toBe(result);
      expect(
        second.status === 'normalized' &&
          second.children.map((entry) => entry.id),
      ).toEqual(['c', 'b', 'a']);
      expect(second.diagnostics).toEqual([]);
      expect(second.status === 'normalized' && second.container).toBe(
        result.container,
      );
    },
  );

  it('[AL-E2E-IMPORT-006][AL-IMPORT-012][AL-IMPORT-015][AL-IMPORT-016][AL-IMPORT-017] diagnoses every lossy child field and retains snapshot geometry deterministically', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        direction: 'column',
        wrap: 'wrap',
        alignContent: 'around',
      }),
      order: ['a', 'b'],
      children: [
        child(namedNode('rect', 'a'), {
          alignSelf: 'start',
          verticalGrow: 0.5,
          margin: { top: -1, right: 2, bottom: 0, left: 3 },
        }),
        child(namedNode('rect', 'b'), { alignSelf: 'end' }),
      ],
    });

    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.container.components.children?.flexLayout).toMatchObject({
      mode: 'flex',
      direction: 'vertical',
      wrap: false,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    expect(
      result.children.every(
        (entry) => entry.components.layoutChild?.participation === 'absolute',
      ),
    ).toBe(true);
    expect(result.children[0]?.components.layoutChild).not.toHaveProperty(
      'primaryGrow',
    );
    expect(result.diagnostics.map((entry) => entry.field)).toEqual(
      expect.arrayContaining([
        'layout.wrap',
        'layout.alignContent',
        'children.alignSelf',
        'children[a].verticalGrow',
        'children[a].margin.top',
        'children[a].margin.right',
        'children[a].margin.left',
      ]),
    );

    const second = normalizePenpotAutoLayout({
      kind: 'current-authored',
      normalized: result,
    });
    expect(second.diagnostics).toEqual([]);
    expect(second.status === 'normalized' && second.container).toBe(
      result.container,
    );
  });

  it('rejects invalid expressions and non-finite numbers at their exact field without mutation', () => {
    const container = namedNode('frame', 'container');
    const item = namedNode('rect', 'a');
    const before = structuredClone({ container, item });
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container,
      source: source({
        padding: {
          top: { kind: 'expression', source: '1 + nope' },
          right: 2,
          bottom: 3,
          left: 4,
        },
      }),
      order: ['a'],
      children: [child(item, { minWidth: Number.POSITIVE_INFINITY })],
    });

    expect(result).toMatchObject({
      status: 'rejected',
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ field: 'layout.padding.top' }),
        expect.objectContaining({ field: 'children[a].minWidth' }),
      ]),
    });
    expect({ container, item }).toEqual(before);
  });

  it('produces no authored state for partial bounds and settles the fuller revision', () => {
    const input = {
      kind: 'penpot-source' as const,
      container: namedNode('frame', 'container'),
      source: source({ bounds: undefined }),
      order: ['a'],
      children: [child(namedNode('rect', 'a'), { bounds: undefined })],
    };
    const partial = normalizePenpotAutoLayout(input);
    expect(partial).toMatchObject({ status: 'pending' });
    expect(partial).not.toHaveProperty('container');

    const complete = normalizePenpotAutoLayout({
      ...input,
      source: source({ gap: { row: 0, column: 13 } }),
      children: [child(input.children[0]!.node)],
    });
    expect(complete.status).toBe('normalized');
    if (complete.status !== 'normalized') return;
    expect(
      complete.container.components.children?.flexLayout?.distribution.gap,
    ).toBe(13);
    expect(complete.children[0]?.components.transform).toMatchObject({
      x: 30,
      y: 40,
      width: 50,
      height: 60,
    });
  });

  it('preserves valid token binding identity and never redirects an unavailable binding', () => {
    const valid = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        gap: {
          row: 0,
          column: {
            kind: 'binding',
            source: '{spacing.card}',
            resolvedValue: 24,
          },
        },
      }),
      order: [],
      children: [],
    });
    expect(valid.status).toBe('normalized');
    if (valid.status !== 'normalized') return;
    expect(
      valid.container.components.children?.flexLayout?.distribution.gap,
    ).toBe(24);
    expect(valid.container.components.valueSources?.sources).toEqual({
      'layout:gap': { source: '{spacing.card}' },
    });

    const unavailable = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        padding: {
          top: 1,
          right: 2,
          bottom: 3,
          left: {
            kind: 'binding',
            source: '{spacing.missing}',
          },
        },
      }),
      order: [],
      children: [],
    });
    expect(unavailable).toMatchObject({
      status: 'rejected',
      diagnostics: [expect.objectContaining({ field: 'layout.padding.left' })],
    });
  });

  it('diagnoses an unsupported zero-margin binding without redirecting it', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source(),
      order: ['a'],
      children: [
        child(namedNode('rect', 'a'), {
          margin: {
            top: {
              kind: 'binding',
              source: '{spacing.margin}',
              resolvedValue: 0,
            },
            right: 0,
            bottom: 0,
            left: 0,
          },
        }),
      ],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        field: 'children[a].margin.top',
        strategy: 'canonicalize',
      }),
    );
    expect(result.children[0]?.components.valueSources).toBeUndefined();
  });

  it('rejects duplicate or unknown insertion-order identities explicitly', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source(),
      order: ['a', 'a'],
      children: [child(namedNode('rect', 'a')), child(namedNode('rect', 'b'))],
    });
    expect(result).toMatchObject({
      status: 'rejected',
      diagnostics: [expect.objectContaining({ field: 'children.order' })],
    });
  });

  it('[AL-IMPORT-011] canonicalizes uniform align-self and stretch without legacy item fields', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({ alignItems: 'stretch' }),
      order: ['a', 'b'],
      children: [
        child(namedNode('rect', 'a')),
        child(namedNode('rect', 'b'), { alignSelf: 'center' }),
      ],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(
      result.container.components.children?.flexLayout?.alignment.vertical,
    ).toBe('center');
    expect(result.children[0]?.components.layoutChild).toMatchObject({
      sizing: { vertical: 'fill' },
    });
    for (const item of result.children) {
      expect(item.components.layoutChild).not.toHaveProperty('alignSelf');
      expect(item.components.layoutChild).not.toHaveProperty('primaryGrow');
    }
  });

  it('maps row wrap cross-gap and exact align-content subset', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({ wrap: 'wrap', alignContent: 'between' }),
      order: [],
      children: [],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.container.components.children?.flexLayout).toMatchObject({
      distribution: { gap: 7.5 },
      wrap: true,
      counterAxis: { gap: -3, mode: 'space-between' },
    });
  });

  it('preserves a dormant cross-gap and binding before wrap is enabled', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        gap: {
          row: {
            kind: 'binding',
            source: '{spacing.rows}',
            resolvedValue: 9,
          },
          column: 4,
        },
      }),
      order: [],
      children: [],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.container.components.children?.flexLayout).toMatchObject({
      wrap: false,
      counterAxis: { gap: 9 },
    });
    expect(result.container.components.valueSources?.sources).toMatchObject({
      'layout:counterAxisSpacing': { source: '{spacing.rows}' },
    });
  });

  it('retains parent-facing container Fill as settlement handoff data', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({ horizontalSizing: 'fill' }),
      order: [],
      children: [],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(
      result.container.components.children?.flexLayout?.sizing.horizontal,
    ).toBe('fixed');
    expect(result.containerSizing.horizontal).toBe('fill');
    expect(result.diagnostics).toEqual([]);
  });

  it('makes snapshot fallback durable for currently hidden children', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source(),
      order: ['hidden'],
      children: [
        child(namedNode('rect', 'hidden'), {
          hidden: true,
          margin: { top: 1, right: 0, bottom: 0, left: 0 },
        }),
      ],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.children[0]?.components.layoutChild?.participation).toBe(
      'absolute',
    );
  });

  it('rejects an over-budget child collection before inspecting entries', () => {
    const one = child(namedNode('rect', 'a'));
    // The container itself consumes one node from the configured page cap.
    const children = Array.from(
      { length: SOURCE_IMPORT_LIMITS.maxNodesPerPage },
      () => one,
    );
    Object.defineProperty(children, '0', {
      get() {
        throw new Error('over-budget entries must not be inspected');
      },
    });
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source(),
      order: [],
      children,
    });
    expect(result).toMatchObject({
      status: 'rejected',
      diagnostics: [
        expect.objectContaining({ code: 'resource-limit', field: 'children' }),
      ],
    });
  });

  it('canonicalizes Hug/Fill conflicts onto the current solver contract', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        horizontalSizing: 'auto',
        verticalSizing: 'auto',
        alignItems: 'stretch',
      }),
      order: ['a'],
      children: [child(namedNode('rect', 'a'))],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(result.container.components.children?.flexLayout).toMatchObject({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'layout.horizontalSizing' }),
        expect.objectContaining({ field: 'layout.verticalSizing' }),
      ]),
    );
    expect(
      createAuthoredFlexState(result.container, result.children, {
        surface: 'penpot-import',
        revision: 'test',
      }),
    ).not.toBeNull();
  });

  it('canonicalizes automatic distribution with flow content onto a Fixed main axis', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        horizontalSizing: 'auto',
        justifyContent: 'between',
      }),
      order: ['a'],
      children: [child(namedNode('rect', 'a'), { horizontalSizing: 'fix' })],
    });

    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(
      result.container.components.children?.flexLayout?.sizing.horizontal,
    ).toBe('fixed');
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        field: 'layout.horizontalSizing',
        reason: expect.stringContaining('automatic distribution'),
      }),
    );
  });

  it('materializes wrapped cross-axis Fill as Fixed for flow, hidden, and absolute children', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({ wrap: 'wrap', verticalSizing: 'fix' }),
      order: ['flow', 'hidden', 'absolute'],
      children: [
        child(namedNode('rect', 'flow'), {
          horizontalSizing: 'fix',
          verticalSizing: 'fill',
        }),
        child(namedNode('rect', 'hidden'), {
          horizontalSizing: 'fix',
          verticalSizing: 'fill',
          hidden: true,
        }),
        child(namedNode('rect', 'absolute'), {
          horizontalSizing: 'fix',
          verticalSizing: 'fill',
          absolute: true,
        }),
      ],
    });

    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    for (const item of result.children) {
      expect(item.components.layoutChild?.sizing.vertical).toBe('fixed');
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          field: `children[${item.id}].verticalSizing`,
          reason: expect.stringContaining('wrapped cross-axis Fill'),
        }),
      );
    }
  });

  it('excludes non-participating slice nodes from Hug/Fill canonicalization', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({ horizontalSizing: 'auto' }),
      order: ['slice'],
      children: [child(namedNode('slice', 'slice'))],
    });

    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    expect(
      result.container.components.children?.flexLayout?.sizing.horizontal,
    ).toBe('hug');
    expect(result.diagnostics).not.toContainEqual(
      expect.objectContaining({ field: 'layout.horizontalSizing' }),
    );
  });

  it('canonicalizes direct and bound negative zero before authoring', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({
        bounds: { x: -0, y: -0, width: -0, height: -0 },
        padding: { top: -0, right: -0, bottom: -0, left: -0 },
        gap: {
          row: -0,
          column: {
            kind: 'binding',
            source: '{spacing.zero}',
            resolvedValue: -0,
          },
        },
      }),
      order: [],
      children: [],
    });
    expect(result.status).toBe('normalized');
    if (result.status !== 'normalized') return;
    const values = [
      result.container.components.transform.x,
      result.container.components.transform.y,
      result.container.components.transform.width,
      result.container.components.transform.height,
      result.container.components.children?.flexLayout?.padding.top,
      result.container.components.children?.flexLayout?.padding.right,
      result.container.components.children?.flexLayout?.padding.bottom,
      result.container.components.children?.flexLayout?.padding.left,
      result.container.components.children?.flexLayout?.distribution.gap,
      result.container.components.children?.flexLayout?.counterAxis?.gap,
    ];
    expect(values.every((value) => !Object.is(value, -0))).toBe(true);
  });

  it('rejects future enum values and conflicting min/max at the exact field', () => {
    const result = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container: namedNode('frame', 'container'),
      source: source({ alignItems: 'future-align' as never }),
      order: ['a'],
      children: [child(namedNode('rect', 'a'), { minWidth: 20, maxWidth: 10 })],
    });
    expect(result).toMatchObject({
      status: 'rejected',
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ field: 'layout.alignItems' }),
        expect.objectContaining({ field: 'children[a].maxWidth' }),
      ]),
    });
  });
});
