import { describe, expect, it } from 'vitest';
import { createNode, readPlainText } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { encodeNativeSceneSnapshot } from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createDefaultStroke, solidFill, type ColorStop } from '@repo/paint';
import { perCornerValue, uniformValue } from '@repo/shared';
import {
  ATTR_BY_NAME,
  ATTR_SPECS,
  SUMMARY_ATTRS,
  attrsFromComponents,
  componentsFromAttrs,
  summaryAttrs,
  type AttrSpec,
} from '../../src/model/attrs';
import { nodeTypeForTag, tagForNode } from '../../src/model/tags';
import type { CrystalAttrValue } from '../../src/model/types';

describe('attrsFromComponents', () => {
  it('always prints name, geometry and fill, omits other type defaults', () => {
    const node = createNode('frame', {
      transform: { x: 10, y: 20, width: 300, height: 200 },
    });
    const attrs = attrsFromComponents('frame', 'Hero', node.components);
    expect(Object.keys(attrs).slice(0, 5)).toEqual([
      'name',
      'x',
      'y',
      'w',
      'h',
    ]);
    expect(attrs).toMatchObject({ name: 'Hero', x: 10, y: 20, w: 300, h: 200 });
    expect(attrs.fill).toBe('#ffffff');
    expect(attrs).not.toHaveProperty('opacity');
    expect(attrs).not.toHaveProperty('clip');
  });

  it('round-trips the optional interactive instance variants flag without adding it to ordinary instances', () => {
    for (const interactiveVariants of [true, false]) {
      const source = createNode('frame', {
        instance: {
          componentSetId: 'family',
          variantId: 'first',
          interactiveVariants,
        },
      });
      const attrs = attrsFromComponents('frame', 'Story', source.components);
      expect(attrs.interactiveVariants).toBe(interactiveVariants);
      const { components, diagnostics } = componentsFromAttrs(
        'frame',
        attrs,
        null,
      );
      expect(diagnostics).toEqual([]);
      expect(components.instance).toEqual({
        componentSetId: 'family',
        variantId: 'first',
        interactiveVariants,
      });
      expect(attrsFromComponents('frame', 'Story', components)).toEqual(attrs);
    }
    const ordinary = createNode('frame', {
      instance: { componentSetId: 'family', variantId: 'first' },
    });
    expect(
      attrsFromComponents('frame', 'Ordinary', ordinary.components),
    ).not.toHaveProperty('interactiveVariants');
    const malformed = componentsFromAttrs(
      'frame',
      { of: 'first', ofSet: 'family', interactiveVariants: 'yes' },
      null,
    );
    expect(malformed.diagnostics).toEqual([
      expect.objectContaining({
        code: 'invalid-attr',
        attr: 'interactiveVariants',
      }),
    ]);
  });

  it('prints default text fill and empty fills, without inventing fills for groups', () => {
    expect(
      attrsFromComponents('text', 'Text', createNode('text').components).fill,
    ).toBe('#000000');
    expect(
      attrsFromComponents(
        'frame',
        'Frame',
        createNode('frame', { fills: { fills: [] } }).components,
      ).fill,
    ).toEqual([]);
    expect(
      attrsFromComponents('group', 'Group', createNode('group').components),
    ).not.toHaveProperty('fill');
  });

  it('prints a single opaque solid fill as a hex string and anything else as JSON', () => {
    const solid = createNode('rect', {
      fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
    });
    expect(attrsFromComponents('rect', 'R', solid.components).fill).toBe(
      '#ff0000',
    );

    // 0.8 * 255 = 204 exactly, so the hex8 shorthand round-trips losslessly.
    const translucent = createNode('rect', {
      fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 0.8 })] },
    });
    expect(attrsFromComponents('rect', 'R', translucent.components).fill).toBe(
      '#ff0000cc',
    );

    // 0.5 * 255 = 127.5: no 8-bit hex byte maps back to exactly 0.5, so the
    // shorthand would silently change the node's color on the next parse.
    // Falls back to the full JSON representation instead of losing precision.
    const imprecise = createNode('rect', {
      fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 0.5 })] },
    });
    expect(
      Array.isArray(
        attrsFromComponents('rect', 'R', imprecise.components).fill,
      ),
    ).toBe(true);

    const two = createNode('rect', {
      fills: {
        fills: [
          solidFill({ r: 1, g: 0, b: 0, a: 1 }),
          solidFill({ r: 0, g: 0, b: 1, a: 1 }),
        ],
      },
    });
    expect(
      Array.isArray(attrsFromComponents('rect', 'R', two.components).fill),
    ).toBe(true);

    const none = createNode('rect', { fills: { fills: [] } });
    expect(attrsFromComponents('rect', 'R', none.components).fill).toEqual([]);
  });

  it('decides the hex shorthand from the canonicalized color, not the raw one, so the read is a fixed point', () => {
    // 0.2 + Number.EPSILON is a few ulps off 0.2: canonicalized to 4 decimals it IS
    // exactly 0.2, which round-trips through 8-bit hex (0.2 * 255 = 51 exactly), but the
    // RAW value does not survive that same round trip (51 / 255 !== 0.2 + Number.EPSILON).
    // Deciding from the raw color would print an array here and only collapse to hex on a
    // later read of the (by-then-canonicalized) value: a spurious diff on every sync.
    const perturbed = createNode('rect', {
      fills: {
        fills: [solidFill({ r: 0.2 + Number.EPSILON, g: 0.4, b: 0.6, a: 1 })],
      },
    });
    const attrs1 = attrsFromComponents('rect', 'R', perturbed.components);
    expect(attrs1.fill).toBe('#336699');

    const { components } = componentsFromAttrs('rect', attrs1, null);
    const attrs2 = attrsFromComponents('rect', 'R', components);
    expect(attrs2).toEqual(attrs1);
  });

  it('prints corner radius as a number or a 4-tuple', () => {
    const uniform = createNode('rect', {
      cornerRadius: { cornerRadius: uniformValue(8) },
    });
    expect(attrsFromComponents('rect', 'R', uniform.components).radius).toBe(8);
    const per = createNode('rect', {
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 1,
          topRight: 2,
          bottomRight: 3,
          bottomLeft: 4,
        }),
      },
    });
    expect(attrsFromComponents('rect', 'R', per.components).radius).toEqual([
      1, 2, 3, 4,
    ]);
  });

  // NOTE: adapted from the task brief. `@repo/engine`'s `ChildrenComponent` stores auto
  // layout as `flexLayout: FlexLayout | null` (direction/sizing/alignment/distribution/
  // counterAxis/stacking/padding/strokesIncludedInLayout): not the flat `layout:
  // LayoutConfig` shape (`primaryAxisAlign`/`crossAxisAlign`/`paddingTop`.../
  // `itemReverseZIndex`/`widthSizing`/`heightSizing`) the brief assumed. See
  // task-2-report.md for the full mapping and rationale.
  it('flattens auto layout into layout / gap / padding / justify / align', () => {
    const node = createNode('frame', {
      children: {
        clipContent: true,
        flexLayout: {
          mode: 'flex',
          direction: 'vertical',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'center' },
          distribution: { mode: 'packed', gap: 24 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 48, right: 48, bottom: 48, left: 48 },
          strokesIncludedInLayout: true,
        },
      },
    });
    const attrs = attrsFromComponents('frame', 'F', node.components);
    expect(attrs).toMatchObject({
      layout: 'column',
      gap: 24,
      padding: 48,
      justify: 'center',
      wSizing: 'fixed',
    });
    expect(attrs).not.toHaveProperty('align'); // 'start' is the layout default (both axes)
    expect(attrs).not.toHaveProperty('hSizing'); // 'hug' is the layout default for both axes
    expect(attrs).not.toHaveProperty('distribute'); // 'packed' is the default
    expect(attrs).not.toHaveProperty('wrap'); // false is the default
    expect(attrs).not.toHaveProperty('reverseZ'); // 'last-on-top' is the default
  });

  // The engine's gap and padding default to 10, which a reader cannot guess: a layout
  // frame states both, so the agent sees the spacing it would otherwise miscount.
  it('states gap and padding on every layout frame, even at the layout default', () => {
    const node = createNode('frame', {
      children: { clipContent: true, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    const attrs = attrsFromComponents('frame', 'F', node.components);
    expect(attrs).toMatchObject({
      layout: 'row',
      gap: DEFAULT_FLEX_LAYOUT.distribution.gap,
      padding: DEFAULT_FLEX_LAYOUT.padding.top,
    });
    expect(attrs).not.toHaveProperty('justify');
    expect(attrs).not.toHaveProperty('wSizing');
  });

  it('round-trips layoutChild sizing, bounds, and absolute placement', () => {
    const source = createNode('frame', {
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'hug' },
        participation: 'absolute',
        bounds: { horizontal: { min: 10, max: 200 }, vertical: {} },
      },
    });
    const attrs = attrsFromComponents('frame', 'Child', source.components);
    expect(attrs).toMatchObject({
      sizeW: 'fill',
      sizeH: 'hug',
      absolute: true,
      minW: 10,
      maxW: 200,
    });
    expect(attrs).not.toHaveProperty('minH');
    expect(attrs).not.toHaveProperty('maxH');
    const { components, diagnostics } = componentsFromAttrs(
      'frame',
      attrs,
      null,
    );
    expect(diagnostics).toEqual([]);
    expect(attrsFromComponents('frame', 'Child', components)).toEqual(attrs);
  });

  // Wrapped Fill line membership is decided by these two fields. Dropping them
  // turns a settled wrapped layout into one whose lines depend on the previous
  // solve, which the renderer's Auto Layout projection can never settle.
  it('round-trips equal wrap tracks and the wrap basis of a Fill item', () => {
    const container = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          wrap: true,
          wrapTrackSizing: 'equal',
        },
      },
    });
    const item = createNode('frame', {
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'hug' },
        wrapBasis: 118,
      },
    });
    for (const source of [container, item]) {
      const attrs = attrsFromComponents('frame', 'F', source.components);
      const { components, diagnostics } = componentsFromAttrs(
        'frame',
        attrs,
        null,
      );
      expect(diagnostics).toEqual([]);
      expect(components.children?.flexLayout).toEqual(
        source.components.children?.flexLayout,
      );
      expect(components.layoutChild).toEqual(source.components.layoutChild);
    }
    expect(
      attrsFromComponents('frame', 'F', container.components),
    ).toMatchObject({ wrapTracks: 'equal' });
    expect(attrsFromComponents('frame', 'F', item.components)).toMatchObject({
      wrapBasis: 118,
    });
  });

  it('refuses equal wrap tracks without wrapping and a negative wrap basis', () => {
    expect(
      componentsFromAttrs(
        'frame',
        { layout: 'row', wrapTracks: 'equal' },
        null,
      ).diagnostics.map((d) => `${d.code}:${d.attr}`),
    ).toEqual(['invalid-attr:wrapTracks']);
    expect(
      componentsFromAttrs('frame', { wrapBasis: -1 }, null).diagnostics.map(
        (d) => `${d.code}:${d.attr}`,
      ),
    ).toEqual(['invalid-attr:wrapBasis']);
  });
});

describe('componentsFromAttrs', () => {
  it('normalises gradient stops so the parsed node passes the scene snapshot', () => {
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const blue = { r: 0, g: 0, b: 1, a: 1 };
    const gradient = {
      type: 'linear-gradient',
      angle: 0,
      stops: [
        { position: 1.5, color: blue },
        { position: 0, color: red },
      ],
    };
    const { components, diagnostics } = componentsFromAttrs(
      'rect',
      {
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        fill: [{ paint: gradient, opacity: 1, visible: true }],
        stroke: [
          {
            ...createDefaultStroke(),
            paint: gradient,
          },
        ],
      } as never,
      null,
    );
    expect(diagnostics).toEqual([]);
    const fill = components.fills!.fills[0]!.paint;
    const stroke = components.strokes!.strokes[0]!.paint;
    for (const paint of [fill, stroke]) {
      expect(paint.type).toBe('linear-gradient');
      const stops = (paint as { stops: ColorStop[] }).stops;
      expect(stops.map((stop) => stop.position)).toEqual([0, 1]);
      expect(stops.map((stop) => stop.color)).toEqual([red, blue]);
      expect(stops.every((stop) => stop.id.length > 0)).toBe(true);
    }
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', components);
    graph.addNode(node);
    expect(() => encodeNativeSceneSnapshot(graph, [node.id])).not.toThrow();
  });

  it('round-trips through attrsFromComponents for a decorated rect', () => {
    // g: 0.5 does not survive the 8-bit hex shorthand exactly (0.5 * 255 =
    // 127.5), so this also exercises the JSON-array fallback: comparing
    // COMPONENTS (not attrs-to-attrs) is what catches a lossy round trip.
    const source = createNode('rect', {
      transform: { x: 1.5, y: 2, width: 30, height: 40, rotation: 15 },
      appearance: { opacity: 0.5 },
      fills: { fills: [solidFill({ r: 0, g: 0.5, b: 1, a: 1 })] },
      cornerRadius: { cornerRadius: uniformValue(6) },
    });
    const attrs = attrsFromComponents('rect', 'Box', source.components);
    const { components, name, diagnostics } = componentsFromAttrs(
      'rect',
      attrs,
      null,
    );
    expect(diagnostics).toEqual([]);
    expect(name).toBe('Box');
    expect(components).toEqual(source.components);
  });

  it('keeps stroke color, width, and alignment together across a full round trip', () => {
    // The stroke's color is left at the type default (black); only weight and
    // position differ. `stroke` must still print alongside its companions;
    // otherwise strokeWidth/strokeAlign parse back with no primary to attach to.
    const source = createNode('line', {
      strokes: {
        strokes: [
          {
            ...createDefaultStroke(),
            weight: uniformValue(3),
            position: 'inside',
          },
        ],
      },
    });
    const attrs = attrsFromComponents('line', 'L', source.components);
    expect(attrs).toMatchObject({
      stroke: '#000000',
      strokeWidth: 3,
      strokeAlign: 'inside',
    });
    const { components, diagnostics } = componentsFromAttrs(
      'line',
      attrs,
      null,
    );
    expect(diagnostics).toEqual([]);
    expect(components.strokes).toEqual(source.components.strokes);
  });

  it('builds a solid stroke from stroke / strokeWidth / strokeAlign', () => {
    const { components } = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        stroke: '#00ff00',
        strokeWidth: 2,
        strokeAlign: 'inside',
      },
      null,
    );
    expect(components.strokes?.strokes).toHaveLength(1);
    expect(components.strokes?.strokes[0]).toMatchObject({
      paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
      weight: { kind: 'uniform', value: 2 },
      position: 'inside',
    });
  });

  it('reports unknown and invalid attributes without throwing', () => {
    const { diagnostics } = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        bogus: 1,
        opacity: 'high',
        gap: 8,
      },
      null,
    );
    expect(diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'opacity'],
      ['invalid-attr', 'gap'],
      ['unknown-attr', 'bogus'],
    ]);
  });

  it('reports an invalid layout or stroke companion under its own name and keeps the primary', () => {
    const layout = componentsFromAttrs(
      'frame',
      { name: 'F', x: 0, y: 0, w: 10, h: 10, layout: 'column', gap: 'big' },
      null,
    );
    expect(layout.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'gap'],
    ]);
    expect(layout.components.children?.flexLayout?.direction).toBe('vertical');
    const stroke = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        stroke: '#ff0000',
        strokeWidth: -2,
        strokeAlign: 'inside',
      },
      null,
    );
    expect(stroke.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'strokeWidth'],
    ]);
    expect(stroke.components.strokes?.strokes[0]).toMatchObject({
      position: 'inside',
      weight: uniformValue(1),
    });
  });

  describe('grids', () => {
    const frame = (grids: CrystalAttrValue) =>
      componentsFromAttrs(
        'frame',
        { name: 'F', x: 0, y: 0, w: 100, h: 100, grids },
        null,
      );

    it('completes the fields a grid leaves out, so every stored grid can be drawn', () => {
      const complete = {
        pattern: 'columns',
        visible: true,
        color: { r: 1, g: 0, b: 0, a: 0.1 },
        count: 12,
        size: 0,
        gutter: 0,
        margin: 0,
        alignment: 'stretch',
      };
      const { components, diagnostics } = frame([
        { pattern: 'columns', count: 12 },
        { pattern: 'columns', count: 12, color: null },
        // What copying a frame made of a missing colour.
        { pattern: 'columns', count: 12, color: {} },
        { pattern: 'columns', count: 12, color: '#0000ff' },
        { pattern: 'columns', count: 12, color: { r: 0, g: 1, b: 0 } },
        { ...complete, visible: false },
      ]);
      expect(diagnostics).toEqual([]);
      expect(components.layoutGrids?.grids).toEqual([
        complete,
        complete,
        complete,
        { ...complete, color: { r: 0, g: 0, b: 1, a: 1 } },
        { ...complete, color: { r: 0, g: 1, b: 0, a: 1 } },
        { ...complete, visible: false },
      ]);
    });

    it('still reads files whose grids hold values no grid can have', () => {
      const { components, diagnostics } = frame([
        { pattern: 'column' },
        {
          pattern: 'grid',
          color: { r: 255, g: 0, b: 0, a: 1 },
          size: 8,
          count: '12',
          alignment: 'left',
        },
      ]);
      expect(diagnostics).toEqual([]);
      expect(components.layoutGrids?.grids).toEqual([
        {
          pattern: 'grid',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 1 },
          count: 0,
          size: 8,
          gutter: 0,
          margin: 0,
          alignment: 'stretch',
        },
      ]);
    });

    it('refuses what is not a list of grids', () => {
      for (const grids of ['columns', [12], [null]] as CrystalAttrValue[])
        expect(frame(grids).diagnostics).toMatchObject([
          { code: 'invalid-attr', attr: 'grids' },
        ]);
    });
  });

  it('rejects malformed paints, unknown blend modes and unknown effect types (minimal shape check)', () => {
    const bad = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        fill: [{ foo: 1 }],
        blend: 'nope',
        stroke: [
          {
            paint: { type: 'plaid' },
            opacity: 1,
            visible: true,
            weight: { kind: 'uniform', value: 1 },
            position: 'center',
          },
        ],
        effects: [{ type: 'glow', visible: true, radius: 4 }],
      },
      null,
    );
    expect(bad.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'blend'],
      ['invalid-attr', 'fill'],
      ['invalid-attr', 'stroke'],
      ['invalid-attr', 'effects'],
    ]);
    const gradient = {
      paint: {
        type: 'linear-gradient',
        angle: 90,
        stops: [
          { id: 's0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { id: 's1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
      opacity: 1,
      visible: true,
    };
    const good = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        fill: [gradient],
        blend: 'multiply',
        effects: [
          {
            type: 'dropShadow',
            visible: true,
            radius: 4,
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 2 },
            spread: 0,
          },
        ],
      },
      null,
    );
    expect(good.diagnostics).toEqual([]);
  });

  it('parses and prints a program fill', () => {
    const fill = [
      {
        paint: {
          type: 'program',
          programId: 'p1',
          inputs: { speed: 1.23456, on: true, pt: [0.5, 0.25] },
        },
        opacity: 1,
        visible: true,
      },
    ];
    const parsed = componentsFromAttrs(
      'rect',
      { name: 'R', x: 0, y: 0, w: 10, h: 10, fill },
      null,
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.components.fills?.fills[0]?.paint).toEqual(fill[0]!.paint);
    const printed = attrsFromComponents('rect', 'R', parsed.components).fill;
    expect(Array.isArray(printed)).toBe(true);
    expect(printed).toEqual([
      {
        ...fill[0],
        paint: {
          ...fill[0]!.paint,
          inputs: { speed: 1.2346, on: true, pt: [0.5, 0.25] },
        },
      },
    ]);
  });

  it('strict parse rejects a program fill without programId', () => {
    const bad = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        fill: [
          { paint: { type: 'program', inputs: {} }, opacity: 1, visible: true },
        ],
      },
      null,
    );
    expect(bad.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'fill'],
    ]);
  });

  it('rejects a program fill with a bad input value or an extra key', () => {
    const attempt = (paint: unknown) =>
      componentsFromAttrs(
        'rect',
        {
          name: 'R',
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          fill: [{ paint, opacity: 1, visible: true }] as never,
        },
        null,
      ).diagnostics.length;
    expect(
      attempt({ type: 'program', programId: 'p', inputs: { a: 'x' } }),
    ).toBe(1);
    expect(
      attempt({ type: 'program', programId: 'p', inputs: { a: [1] } }),
    ).toBe(1);
    expect(
      attempt({
        type: 'program',
        programId: 'p',
        inputs: { a: [1, 2, 3, 4, 5] },
      }),
    ).toBe(1);
    expect(
      attempt({ type: 'program', programId: 'p', inputs: {}, extra: 1 }),
    ).toBe(1);
    expect(
      attempt({
        type: 'program',
        programId: 'p',
        inputs: { a: [1, 2], b: 3, c: false },
      }),
    ).toBe(0);
  });

  it('refuses a program usage whose input name no definition could declare', () => {
    const fill = [
      {
        paint: { type: 'program', programId: 'p', inputs: { 'my speed': 1 } },
        opacity: 1,
        visible: true,
      },
    ];
    const filled = componentsFromAttrs(
      'rect',
      { name: 'R', x: 0, y: 0, w: 10, h: 10, fill } as never,
      null,
    );
    expect(filled.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'fill'],
    ]);
    expect(filled.diagnostics[0]!.message).toMatch(/my speed/);
    const effects = [
      {
        type: 'program',
        programId: 'p',
        inputs: { 'my speed': 1 },
        visible: true,
      },
    ];
    const fx = componentsFromAttrs(
      'rect',
      { name: 'R', x: 0, y: 0, w: 10, h: 10, effects } as never,
      null,
    );
    expect(fx.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'effects'],
    ]);
  });

  it('parses and prints a program effect (no radius)', () => {
    const effects = [
      { type: 'program', programId: 'p1', inputs: { k: 2 }, visible: true },
    ];
    const parsed = componentsFromAttrs(
      'rect',
      { name: 'R', x: 0, y: 0, w: 10, h: 10, effects },
      null,
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(attrsFromComponents('rect', 'R', parsed.components).effects).toEqual(
      effects,
    );
    const bad = componentsFromAttrs(
      'rect',
      {
        name: 'R',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        effects: [{ type: 'program', inputs: {}, visible: true }],
      },
      null,
    );
    expect(bad.diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'effects'],
    ]);
  });

  it('hydrates a text node document from the text argument', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
      ],
    };
    const { components } = componentsFromAttrs(
      'text',
      { name: 'T', x: 0, y: 0, w: 100, h: 20 },
      doc,
    );
    const other = componentsFromAttrs('text', {}, doc).components;
    expect(components.text!.doc.doc).not.toBe(other.text!.doc.doc);
    expect(components.transform).not.toBe(other.transform);
    components.text!.doc.delete(0, components.text!.doc.length);
    expect(readPlainText(other.text?.doc)).toBe('Hello');
  });
});

describe('tags', () => {
  it('derives component-system tags from attrs and maps back to frame', () => {
    const base = { id: 'n', pageId: 'p', parentId: null, text: null } as const;
    expect(tagForNode({ ...base, type: 'frame', attrs: { name: 'F' } })).toBe(
      'Frame',
    );
    expect(
      tagForNode({
        ...base,
        type: 'frame',
        attrs: { name: 'S', axes: [], defaultVariant: 'v' },
      }),
    ).toBe('ComponentSet');
    expect(
      tagForNode({ ...base, type: 'frame', attrs: { name: 'V', variant: {} } }),
    ).toBe('Variant');
    expect(
      tagForNode({
        ...base,
        type: 'frame',
        attrs: { name: 'I', of: 'v', ofSet: 's' },
      }),
    ).toBe('Instance');
    expect(tagForNode({ ...base, type: 'star', attrs: { name: 'S' } })).toBe(
      'Star',
    );
    expect(nodeTypeForTag('Instance')).toBe('frame');
    expect(nodeTypeForTag('Ellipse')).toBe('ellipse');
    expect(nodeTypeForTag('Nope')).toBeUndefined();
  });
});

describe('behavior attribute', () => {
  const entry = {
    id: 'e1',
    kind: 'hover',
    title: 'Lift',
    enabled: true,
    css: '&:hover{scale:1.08}',
  } as const;

  it('round-trips declared node refs and rejects malformed targets strictly', () => {
    const declared = {
      ...entry,
      nodeRefs: { owner: 'scene', control0: 'next' },
    };
    const node = createNode('rect', { behavior: { entries: [declared] } });
    const attrs = attrsFromComponents('rect', 'R', node.components);
    expect(attrs.behavior).toEqual([declared]);
    const parsed = componentsFromAttrs('rect', attrs, null);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.components.behavior?.entries).toEqual([declared]);
    const malformed = componentsFromAttrs(
      'rect',
      {
        ...attrs,
        behavior: [{ ...declared, nodeRefs: { owner: 1 } }],
      } as never,
      null,
    );
    expect(malformed.diagnostics).toEqual([
      expect.objectContaining({ code: 'invalid-attr', attr: 'behavior' }),
    ]);
  });

  it('round-trips behavior through attrs, printed only when present and non-empty', () => {
    const node = createNode('rect', { behavior: { entries: [entry] } });
    const attrs = attrsFromComponents('rect', 'R', node.components);
    expect(attrs.behavior).toEqual([entry]);
    expect(Object.keys(attrs).indexOf('behavior')).toBeGreaterThan(-1);
    expect(
      componentsFromAttrs('rect', attrs, null).components.behavior,
    ).toEqual({ entries: [entry] });
    expect(
      attrsFromComponents('rect', 'R', createNode('rect').components),
    ).not.toHaveProperty('behavior');
    expect(
      attrsFromComponents(
        'rect',
        'R',
        createNode('rect', { behavior: { entries: [] } }).components,
      ),
    ).not.toHaveProperty('behavior');
  });

  it('orders behavior after bind and before themes', () => {
    const names = ATTR_SPECS.map((s) => s.attr);
    expect(names.indexOf('behavior')).toBe(names.indexOf('bind') + 1);
    expect(names.indexOf('themes')).toBe(names.indexOf('behavior') + 1);
  });

  it.each([
    ['a non-array', { a: 1 }],
    ['an invalid kind', [{ ...entry, kind: 'explode' }]],
    ['a missing id', [{ kind: 'hover', title: '', enabled: true }]],
    ['duplicate ids', [entry, { ...entry }]],
    [
      'more than 32 entries',
      Array.from({ length: 33 }, (_, i) => ({ ...entry, id: `e${i}` })),
    ],
  ])('rejects %s strictly', (_l, value) => {
    const { diagnostics } = componentsFromAttrs(
      'rect',
      { name: 'R', x: 0, y: 0, w: 1, h: 1, behavior: value } as never,
      null,
    );
    expect(diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'behavior'],
    ]);
  });

  it('normalizes behavior={[]} to no component rather than creating an empty one (strict)', () => {
    const { components, diagnostics } = componentsFromAttrs(
      'rect',
      { name: 'R', x: 0, y: 0, w: 1, h: 1, behavior: [] } as never,
      null,
    );
    expect(diagnostics).toEqual([]);
    expect(components.behavior).toBeUndefined();
  });

  it('refuses behavior on a slice', () => {
    const { diagnostics } = componentsFromAttrs(
      'slice',
      { name: 'S', x: 0, y: 0, w: 1, h: 1, behavior: [entry] } as never,
      null,
    );
    expect(diagnostics.map((d) => d.attr)).toEqual(['behavior']);
    expect(diagnostics[0]?.message).toBe(
      'behavior: not supported on Slice nodes',
    );
  });
});

describe('collapsed summary attributes', () => {
  it('never collide with a real attribute name', () => {
    expect(SUMMARY_ATTRS.has('behaviors')).toBe(true);
    for (const name of SUMMARY_ATTRS)
      expect(ATTR_BY_NAME.has(name)).toBe(false);
  });

  it('refuses a summary name that shadows an attribute', () => {
    const shadowing = {
      ...(ATTR_BY_NAME.get('behavior') as AttrSpec),
      collapsedSummary: { attr: 'fill', summarize: () => '1' },
    };
    expect(() => summaryAttrs([shadowing], ATTR_BY_NAME)).toThrow(
      'collapsed summary "fill" collides with an attribute name',
    );
  });
});
