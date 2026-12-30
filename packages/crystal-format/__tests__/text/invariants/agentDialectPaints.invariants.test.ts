import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { sameCanonical } from '../../../src/model/canonical';
import { emptyDocument, withNode } from '../../../src/model/document';
import type {
  CrystalAttrValue,
  CrystalAttrs,
  CrystalDocument,
} from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { PROPERTY_TIMEOUT_MS } from './_arbitraries';

// Model values at the format's precision (4 decimals), as every stored number is.
const unit = fc.integer({ min: 0, max: 10_000 }).map((n) => n / 10_000);
const byte = fc
  .integer({ min: 0, max: 255 })
  .map((n) => Math.round((n / 255) * 1e4) / 1e4);
const channel = fc.oneof(byte, unit);
const color = fc.record({ r: channel, g: channel, b: channel, a: channel });
const blendMode = fc.option(
  fc.constantFrom('multiply', 'screen', 'linear-dodge'),
  {
    nil: undefined,
  },
);
const idArb = fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/);

const stopsArb = fc
  .array(fc.record({ id: idArb, position: unit, color }), {
    minLength: 2,
    maxLength: 4,
  })
  .map((stops) =>
    [...stops]
      .sort((a, b) => a.position - b.position)
      .map((stop, index) => ({ ...stop, id: `${stop.id}${index}` })),
  );
const point = fc.record({ x: unit, y: unit });
const paintArb: fc.Arbitrary<Record<string, CrystalAttrValue>> = fc.oneof(
  { weight: 3, arbitrary: color.map((c) => ({ type: 'solid', color: c })) },
  {
    weight: 2,
    arbitrary: fc
      .record({
        angle: fc.integer({ min: -180, max: 359 }),
        stops: stopsArb,
      })
      .map((g) => ({ type: 'linear-gradient', ...g })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({
        type: fc.constantFrom('radial-gradient', 'diamond-gradient'),
        center: point,
        radius: point,
        stops: stopsArb,
      })
      .map((g) => ({ ...g })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({
        angle: fc.integer({ min: 0, max: 359 }),
        center: point,
        stops: stopsArb,
      })
      .map((g) => ({ type: 'angular-gradient', ...g })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({
        imageHash: fc.constantFrom(
          'abc123',
          'asset:image/png;sha256=0123456789abcdef01234567;bytes=9',
        ),
        scaleMode: fc.constantFrom('fill', 'fit', 'crop'),
      })
      .map((p) => ({ type: 'image', ...p })),
  },
);
const itemArb = fc
  .record({
    paint: paintArb,
    opacity: fc.oneof(fc.constant(1), unit),
    visible: fc.boolean(),
    blendMode,
  })
  .map(({ blendMode: mode, ...item }) =>
    mode === undefined ? item : { ...item, blendMode: mode },
  );
const weightArb = fc.oneof(
  fc.integer({ min: 0, max: 8 }).map((value) => ({ kind: 'uniform', value })),
  fc
    .tuple(...[0, 1, 2, 3].map(() => fc.integer({ min: 0, max: 4 })))
    .map(([top, right, bottom, left]) => ({
      kind: 'per-side',
      values: { top, right, bottom, left },
    })),
);
const strokesArb = fc
  .record({
    items: fc.array(itemArb, { minLength: 1, maxLength: 2 }),
    weight: weightArb,
    position: fc.constantFrom('inside', 'outside', 'center'),
    dash: fc.option(
      fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 3 }),
      {
        nil: undefined,
      },
    ),
    cap: fc.option(fc.constantFrom('butt', 'round', 'square'), {
      nil: undefined,
    }),
  })
  .map(({ items, weight, position, dash, cap }) =>
    items.map((item) => ({
      ...item,
      weight,
      position,
      ...(dash === undefined ? {} : { dashPattern: dash }),
      ...(cap === undefined ? {} : { dashCap: cap }),
    })),
  );
const offset = fc.integer({ min: -40, max: 40 });
const effectArb = fc.oneof(
  fc
    .record({
      type: fc.constantFrom('dropShadow', 'innerShadow'),
      visible: fc.boolean(),
      color,
      offset: fc.record({ x: offset, y: offset }),
      radius: fc.integer({ min: 0, max: 40 }),
      spread: fc.option(offset, { nil: undefined }),
    })
    .map(({ spread, ...e }) => (spread === undefined ? e : { ...e, spread })),
  fc.record({
    type: fc.constantFrom('blur', 'backgroundBlur'),
    visible: fc.boolean(),
    radius: fc.integer({ min: 0, max: 40 }),
  }),
);

/** Paint attributes with optional bindings: a fill item bound to a token, an effect bound. */
const paintAttrsArb: fc.Arbitrary<CrystalAttrs> = fc
  .record({
    fill: fc.option(fc.array(itemArb, { minLength: 1, maxLength: 3 }), {
      nil: undefined,
    }),
    stroke: fc.option(strokesArb, { nil: undefined }),
    effects: fc.option(fc.array(effectArb, { maxLength: 3 }), {
      nil: undefined,
    }),
    bindFill: fc.boolean(),
    bindEffect: fc.boolean(),
  })
  .map(({ fill, stroke, effects, bindFill, bindEffect }) => {
    const attrs: Record<string, CrystalAttrValue> = {};
    const bind: Record<string, CrystalAttrValue> = {};
    if (fill) {
      attrs.fill = fill.map((item, index) =>
        bindFill && index === 0 ? { ...item, referenceId: 'brand' } : item,
      );
      if (bindFill) bind['fill:brand:paint'] = { source: '{color.brand}' };
    }
    if (stroke) attrs.stroke = stroke as unknown as CrystalAttrValue;
    if (effects) {
      attrs.effects = effects.map((effect, index) =>
        bindEffect && index === 0 ? { ...effect, referenceId: 'lift' } : effect,
      );
      if (bindEffect && effects.length > 0)
        bind['effect:lift:radius'] = { source: '{blur.lift}' };
    }
    if (Object.keys(bind).length > 0) attrs.bind = bind;
    return attrs;
  });

function docWith(attrs: CrystalAttrs): CrystalDocument {
  return withNode(
    { ...emptyDocument(), pages: [{ id: 'p', name: 'Page' }] },
    {
      id: 'n',
      type: 'rect',
      pageId: 'p',
      parentId: null,
      attrs: { name: 'Node', x: 0, y: 0, w: 100, h: 50, ...attrs },
      text: null,
    },
  );
}

// P1 for paints: the agent view, read back through the dialect with the node it was printed
// from, is the node, whichever attributes printed as CSS and whichever kept JSON.
it.prop([paintAttrsArb], { numRuns: 300 })(
  'reading the agent view of fills, strokes and effects back changes nothing',
  (attrs) => {
    const doc = docWith(attrs);
    const text = print(doc, { agentSyntax: 'css', inlineReferences: true });
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(
      sameCanonical(back.doc.nodes.get('n')!.attrs, doc.nodes.get('n')!.attrs),
    ).toBe(true);
    // The agent view is a fixed point.
    expect(
      print(back.doc, { agentSyntax: 'css', inlineReferences: true }),
    ).toBe(text);
  },
  PROPERTY_TIMEOUT_MS,
);

// P2 for paints: without the view's sources the agent syntax still reads back exactly; what
// only a source could restore (an identity) keeps its JSON form.
it.prop([paintAttrsArb], { numRuns: 200 })(
  'the agent syntax alone reads back to the same node',
  (attrs) => {
    const doc = docWith(attrs);
    const back = parse(print(doc, { agentSyntax: 'css' }), {
      mode: 'strict',
      dialect: 'agent',
    });
    expect(back.diagnostics).toEqual([]);
    expect(
      sameCanonical(back.doc.nodes.get('n')!.attrs, doc.nodes.get('n')!.attrs),
    ).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

// Everything else a stored paint can hold, which no CSS spelling says: a gradient's
// transform, an image's crop, tile, adjustments, a stroke's dash phase, the fields an effect
// keeps after its type was switched in the inspector. The print must keep each exactly, in
// JSON where CSS cannot say it.
const transformArb = fc
  .tuple(
    ...[0, 1, 2, 3, 4, 5].map(() => fc.integer({ min: -20_000, max: 20_000 })),
  )
  .map((values) => values.map((v) => v / 10_000));
const richPaintArb: fc.Arbitrary<Record<string, CrystalAttrValue>> = fc.oneof(
  fc
    .tuple(paintArb, transformArb)
    .filter(([paint]) => String(paint.type).endsWith('gradient'))
    .map(([paint, transform]) => ({ ...paint, transform })),
  fc
    .record({
      imageHash: fc.constantFrom('abc123', 'a b', "it's"),
      scaleMode: fc.constantFrom('fill', 'fit', 'crop', 'tile'),
      extra: fc.constantFrom(
        {},
        { cropTransform: [1, 0, 0.1, 0, 1, 0.2] },
        { tileScale: 0.5 },
        { scaling: 'pixelated' },
        {
          adjustments: {
            exposure: 0.2,
            contrast: 0,
            saturation: 0,
            temperature: 0,
            tint: 0,
            highlights: 0,
            shadows: 0,
          },
        },
      ),
    })
    .map(({ extra, ...image }): Record<string, CrystalAttrValue> => ({
      type: 'image',
      ...image,
      ...(extra as Record<string, CrystalAttrValue>),
    })),
);
const richItemArb = fc
  .record({ paint: richPaintArb, opacity: unit, visible: fc.boolean() })
  .map((item) => item as Record<string, CrystalAttrValue>);
const richAttrsArb: fc.Arbitrary<CrystalAttrs> = fc
  .record({
    base: paintAttrsArb,
    fill: fc.option(fc.array(richItemArb, { minLength: 1, maxLength: 2 }), {
      nil: undefined,
    }),
    dashOffset: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
    strayEffect: fc.option(
      fc.record({
        type: fc.constantFrom('blur', 'backgroundBlur'),
        visible: fc.constant(true),
        radius: fc.integer({ min: 0, max: 8 }),
        color,
        offset: fc.record({ x: offset, y: offset }),
      }),
      { nil: undefined },
    ),
  })
  .map(({ base, fill, dashOffset, strayEffect }) => {
    const attrs: Record<string, CrystalAttrValue> = { ...base };
    if (fill)
      attrs.fill = [
        ...((Array.isArray(base.fill) ? base.fill : []) as CrystalAttrValue[]),
        ...fill,
      ];
    if (dashOffset !== undefined && Array.isArray(attrs.stroke))
      attrs.stroke = attrs.stroke.map((stroke) => ({
        ...(stroke as Record<string, CrystalAttrValue>),
        dashPattern: [2, 1],
        dashOffset,
      }));
    if (strayEffect)
      attrs.effects = [
        ...((Array.isArray(base.effects)
          ? base.effects
          : []) as CrystalAttrValue[]),
        strayEffect,
      ];
    return attrs;
  });

// P1 and P2 over what CSS cannot say: the agent view, with or without its sources, reads
// back to the very node, never to a near one.
it.prop([richAttrsArb, fc.boolean()], { numRuns: 300 })(
  'the agent view never prints a paint it cannot read back exactly',
  (attrs, inlineReferences) => {
    const doc = docWith(attrs);
    const back = parse(print(doc, { agentSyntax: 'css', inlineReferences }), {
      mode: 'strict',
      dialect: 'agent',
      ...(inlineReferences ? { sourceDocuments: [doc] } : {}),
    });
    expect(back.diagnostics).toEqual([]);
    expect(back.ignored).toBeUndefined();
    expect(
      sameCanonical(back.doc.nodes.get('n')!.attrs, doc.nodes.get('n')!.attrs),
    ).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

const hex2 = fc
  .integer({ min: 0, max: 255 })
  .map((n) => n.toString(16).padStart(2, '0'));
const cssColor = fc.oneof(
  fc.tuple(hex2, hex2, hex2).map(([r, g, b]) => `#${r}${g}${b}`),
  fc.tuple(hex2, hex2, hex2, hex2).map(([r, g, b, a]) => `#${r}${g}${b}${a}`),
  fc
    .tuple(...[0, 1, 2].map(() => fc.integer({ min: 0, max: 255 })))
    .map(([r, g, b]) => `rgb(${r} ${g} ${b})`),
  fc.constantFrom(
    'red',
    'transparent',
    'oklch(70% 0.1 200)',
    'hsl(210 50% 40% / 0.5)',
  ),
);
const cssLayer = fc.oneof(
  cssColor,
  fc
    .tuple(fc.integer({ min: 0, max: 359 }), cssColor, cssColor)
    .map(([deg, a, b]) => `linear-gradient(${deg}deg, ${a}, ${b})`),
  fc
    .tuple(fc.integer({ min: 1, max: 100 }), cssColor, cssColor)
    .map(
      ([r, a, b]) => `radial-gradient(${r}% ${r}% at 25% 75%, ${a}, ${b} 40%)`,
    ),
);
const cssFill = fc
  .array(
    fc
      .tuple(cssLayer, fc.constantFrom('', ' 40%', ' multiply', ' hidden'))
      .map(([l, m]) => l + m),
    { minLength: 1, maxLength: 3 },
  )
  .map((layers) => layers.join(', '));

// P3: a CSS spelling lowers to canonical v1 values: the canonical file prints and reads them
// back unchanged, exactly as it does the JSON a v1 writer would have written.
it.prop(
  [cssFill, fc.constantFrom('', ' strokeWidth="1 2"', ' strokeDash="3 1"')],
  {
    numRuns: 200,
  },
)(
  'CSS fills and strokes lower to the values their JSON form states',
  (fill, companions) => {
    const read = parse(
      `<Rect id="n" x={0} y={0} w={10} h={10} fill='${fill}' stroke='${fill}'${companions} effects='0 2px 4px ${'#00000033'}, blur(2)' />`,
      {
        mode: 'strict',
        dialect: 'agent',
        fragment: { pageId: 'p', parentId: null },
      },
    );
    expect(read.diagnostics).toEqual([]);
    const node = read.doc.nodes.get('n')!;
    const doc = docWith(node.attrs);
    const canonical = print(doc);
    const v1 = parse(canonical, { mode: 'strict' });
    expect(v1.diagnostics).toEqual([]);
    expect(
      sameCanonical(v1.doc.nodes.get('n')!.attrs, doc.nodes.get('n')!.attrs),
    ).toBe(true);
    expect(print(v1.doc)).toBe(canonical);
  },
  PROPERTY_TIMEOUT_MS,
);

const fragmentArb = fc.constantFrom(
  '#fff',
  '#12345678',
  'rgb(',
  'linear-gradient(',
  'radial-gradient(',
  'conic-gradient(',
  '90deg',
  'to right',
  ',',
  ')',
  '(',
  '{a.b}',
  '{',
  '}',
  'url(',
  'cover',
  'contain',
  '50%',
  '1e999%',
  'hidden',
  'multiply',
  'inset',
  'blur(',
  'backdrop-blur(',
  '4px',
  '-3',
  '0',
  'none',
  ' ',
  'at',
  'circle',
  "'",
  '"',
  '\\',
  'nan',
);
const fuzz = fc.oneof(
  fc.string({ maxLength: 30 }),
  fc.array(fragmentArb, { maxLength: 12 }).map((parts) => parts.join('')),
);

// P5: no written value makes the reader throw; a refused one says what was expected and got.
it.prop([fuzz, fuzz, fuzz, fuzz, fc.constantFrom('strict', 'lenient')], {
  numRuns: 400,
})(
  'any fill, stroke, strokeWidth or effects text reads to a value or a structured error',
  (fill, stroke, width, effects, mode) => {
    const attr = (name: string, value: string) =>
      ` ${name}={${JSON.stringify(value)}}`;
    const text = `<Rect id="n" x={0} y={0} w={10} h={10}${attr('fill', fill)}${attr('stroke', stroke)}${attr('strokeWidth', width)}${attr('strokeDash', width)}${attr('effects', effects)} />`;
    const result = parse(text, {
      mode: mode as 'strict' | 'lenient',
      dialect: 'agent',
      fragment: { pageId: 'p', parentId: null },
    });
    for (const d of result.diagnostics) {
      if (d.code !== 'invalid-attr') continue;
      expect(d.message).not.toBe('');
      if (
        ['fill', 'effects', 'strokeDash'].includes(d.attr ?? '') &&
        d.expected !== undefined
      )
        expect(typeof d.got).toBe('string');
    }
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([stopsArb, fc.integer({ min: -180, max: 359 })], { numRuns: 120 })(
  'reusing a gradient spelling never transfers ids between source nodes',
  (stops, angle) => {
    const options = { agentSyntax: 'css', inlineReferences: true } as const;
    for (const prefix of ['first', 'second', 'first']) {
      const doc = docWith({
        fill: [
          {
            paint: {
              type: 'linear-gradient',
              angle,
              stops: stops.map((stop) => ({
                ...stop,
                id: prefix + '-' + stop.id,
              })),
            },
            opacity: 1,
            visible: true,
          },
        ],
      });
      const back = parse(print(doc, options), {
        mode: 'strict',
        dialect: 'agent',
        sourceDocuments: [doc],
      });
      expect(back.diagnostics).toEqual([]);
      expect(back.doc.nodes.get('n')!.attrs.fill).toEqual(
        doc.nodes.get('n')!.attrs.fill,
      );
    }
  },
  PROPERTY_TIMEOUT_MS,
);
