import { describe, expect, it, vi } from 'vitest';
import { sameCanonical } from '../../src/model/canonical';
import { emptyDocument, withNode } from '../../src/model/document';
import type {
  CrystalAttrs,
  CrystalDocument,
  CrystalNode,
} from '../../src/model/types';
import * as layerCodec from '../../src/text/agentDialect/paints/layers';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const fragment = { pageId: 'p', parentId: null };

function read(
  text: string,
  options: {
    mode?: 'strict' | 'lenient';
    sources?: readonly CrystalDocument[];
  } = {},
) {
  return parse(text, {
    mode: options.mode ?? 'strict',
    dialect: 'agent',
    fragment,
    ...(options.sources ? { sourceDocuments: options.sources } : {}),
  });
}

function attrsOf(text: string, id = 'n') {
  const result = read(text);
  expect(result.diagnostics).toEqual([]);
  return result.doc.nodes.get(id)!.attrs;
}

function docWith(
  attrs: CrystalAttrs,
  type: CrystalNode['type'] = 'rect',
): CrystalDocument {
  return withNode(
    { ...emptyDocument(), pages: [{ id: 'p', name: 'Page' }] },
    {
      id: 'n',
      type,
      pageId: 'p',
      parentId: null,
      attrs: { name: 'Node', x: 0, y: 0, w: 100, h: 50, ...attrs },
      text: null,
    },
  );
}

/** The agent view of `doc`'s node, its open tag only. */
function agentLine(doc: CrystalDocument): string {
  const line = print(doc, { agentSyntax: 'css', inlineReferences: true })
    .split('\n')
    .find((l) => l.includes("id='n'"));
  return line!.trim();
}

/** Read the agent view back as the agent would: the dialect, with the doc as its source. */
function echo(doc: CrystalDocument): CrystalAttrs {
  const text = print(doc, { agentSyntax: 'css', inlineReferences: true });
  const result = parse(text, {
    mode: 'strict',
    dialect: 'agent',
    sourceDocuments: [doc],
  });
  expect(result.diagnostics).toEqual([]);
  return result.doc.nodes.get('n')!.attrs;
}

const SOLID = (r: number, g: number, b: number, a = 1) => ({
  paint: { type: 'solid', color: { r, g, b, a } },
  opacity: 1,
  visible: true,
});

describe('agent dialect: fill', () => {
  it('reads a CSS layer list top first into the model, bottom first', () => {
    const attrs = attrsOf(
      `<Frame id="n" x={0} y={0} w={10} h={10} fill="radial-gradient(55% 90% at 85% 95%, #8CA6F7D9, #8CA6F740 55%, #8CA6F700), #1336C4 50% multiply hidden" />`,
    );
    const fill = attrs.fill as readonly Record<string, unknown>[];
    expect(fill).toHaveLength(2);
    expect(fill[0]).toMatchObject({
      paint: { type: 'solid' },
      opacity: 0.5,
      blendMode: 'multiply',
      visible: false,
    });
    expect(fill[1]).toMatchObject({
      paint: {
        type: 'radial-gradient',
        center: { x: 0.85, y: 0.95 },
        radius: { x: 0.55, y: 0.9 },
        // Stored at the format's precision, as every model number is.
        stops: [
          { id: 'n-f1-s0', position: 0, color: { a: 0.851 } },
          { id: 'n-f1-s1', position: 0.55, color: { a: 0.251 } },
          { id: 'n-f1-s2', position: 1, color: { a: 0 } },
        ],
      },
    });
  });

  it('reads a single plain colour as the value v1 holds for its hex', () => {
    const v1 = parse(`<Rect id="n" x={0} y={0} w={1} h={1} fill="#121212" />`, {
      mode: 'strict',
      fragment,
    }).doc.nodes.get('n')!.attrs.fill;
    for (const css of [
      'rgb(18 18 18)',
      '#121212',
      'color(srgb 0.0706 0.0706 0.0706)',
    ])
      expect(
        attrsOf(`<Rect id="n" x={0} y={0} w={1} h={1} fill="${css}" />`).fill,
      ).toBe(v1);
  });

  it('prints hex where v1 does and an exact colour() where hex would be lossy', () => {
    const doc = docWith({
      fill: [SOLID(0.0706, 0.0706, 0.0706), SOLID(0.5, 0.25, 0.1234, 0.5)],
    });
    expect(agentLine(doc)).toContain(
      `fill='color(srgb 0.5 0.25 0.1234 / 0.5), #121212'`,
    );
    expect(sameCanonical(echo(doc), doc.nodes.get('n')!.attrs)).toBe(true);
  });

  it('carries the stop ids of the source gradient back on an echo', () => {
    const gradient = {
      paint: {
        type: 'linear-gradient',
        angle: 0,
        stops: [
          { id: 'stop-a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { id: 'stop-b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
      opacity: 1,
      visible: true,
    };
    const doc = docWith({ fill: [gradient] });
    expect(agentLine(doc)).toContain(
      `fill='linear-gradient(to right, #ff0000, #0000ff)'`,
    );
    expect(echo(doc).fill).toEqual([gradient]);
  });

  it('reads and prints a pixelated image layer', () => {
    const image = 'asset:image/png;sha256=abcabcabcabcabcabcabcabc;bytes=10';
    const fillOf = (fill: string) =>
      attrsOf(`<Rect id="n" x={0} y={0} w={1} h={1} fill="${fill}" />`).fill;
    const layer = (scaleMode: string, rest: object, opacity = 1) => ({
      paint: { type: 'image', imageHash: image, scaleMode, ...rest },
      opacity,
      visible: true,
    });
    const pixelated = { scaling: 'pixelated' };

    expect(fillOf(`url(${image}) contain pixelated 50%`)).toEqual([
      layer('fit', pixelated, 0.5),
    ]);
    expect(fillOf(`url(${image}) pixelated`)).toEqual([
      layer('fill', pixelated),
    ]);
    expect(fillOf(`url(${image}) cover`)).toEqual([layer('fill', {})]);

    const doc = docWith({ fill: [layer('fit', pixelated, 0.5)] });
    expect(agentLine(doc)).toContain(
      `fill='url(${image}) contain pixelated 50%'`,
    );
    expect(echo(doc).fill).toEqual([layer('fit', pixelated, 0.5)]);
  });

  it('refuses a scaling no image has', () => {
    const paint = (scaling: string) =>
      `{"type":"image","imageHash":"abc","scaleMode":"fill","scaling":"${scaling}"}`;
    const rect = (scaling: string) =>
      read(
        `<Rect id="n" x={0} y={0} w={1} h={1} fill={[{"paint":${paint(scaling)},"opacity":1,"visible":true}]} />`,
      );
    expect(rect('pixelated').diagnostics).toEqual([]);
    expect(rect('crisp').diagnostics).toMatchObject([
      { message: expect.stringContaining('smooth | pixelated') },
    ]);
  });

  it('reads {token} and url() layers, the token keeping the identity it was read with', () => {
    const attrs = attrsOf(
      `<Rect id="n" x={0} y={0} w={1} h={1} fill="{brand.accent} 50%, url(asset:image/png;sha256=abcabcabcabcabcabcabcabc;bytes=10) contain" />`,
    );
    expect(attrs.fill).toEqual([
      {
        paint: {
          type: 'image',
          imageHash: 'asset:image/png;sha256=abcabcabcabcabcabcabcabc;bytes=10',
          scaleMode: 'fit',
        },
        opacity: 1,
        visible: true,
      },
      {
        paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        opacity: 0.5,
        visible: true,
        referenceId: 'fill-1',
      },
    ]);
    expect(attrs.bind).toEqual({
      'fill:fill-1:paint': { source: '{brand.accent}' },
    });

    const bound = docWith({
      fill: [
        SOLID(1, 1, 1),
        { ...SOLID(0.2, 0.4, 0.6), referenceId: 'accent' },
      ],
      bind: { 'fill:accent:paint': { source: '{brand.accent}' } },
    });
    expect(agentLine(bound)).toContain(`fill='{brand.accent}, #ffffff'`);
    expect(agentLine(bound)).not.toContain('bind=');
    expect(sameCanonical(echo(bound), bound.nodes.get('n')!.attrs)).toBe(true);
  });

  it('gives a moved {token} layer the identity and paint of the item bound to it', () => {
    const bound = docWith({
      fill: [
        { ...SOLID(1, 0, 0), referenceId: 'plain' },
        { ...SOLID(0, 0, 1), referenceId: 'accent' },
      ],
      bind: { 'fill:accent:paint': { source: '{brand.accent}' } },
    });
    // Read as `{brand.accent}, #ff0000`; the writer moves the token layer to the bottom.
    const moved = read(
      `<Rect id="n" x={0} y={0} w={100} h={50} fill="#ff0000, {brand.accent}" />`,
      { sources: [bound] },
    );
    expect(moved.diagnostics).toEqual([]);
    const attrs = moved.doc.nodes.get('n')!.attrs;
    expect(attrs.fill).toEqual([
      { ...SOLID(0, 0, 1), referenceId: 'accent' },
      SOLID(1, 0, 0),
    ]);
    expect(attrs.bind).toEqual({
      'fill:accent:paint': { source: '{brand.accent}' },
    });
  });

  it('keeps JSON for what CSS does not say exactly', () => {
    const transformed = docWith({
      fill: [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            transform: [1, 0, 0, 1, 0.1, 0],
            stops: [
              { id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ],
    });
    expect(agentLine(transformed)).toContain('fill={[');
    const cropped = docWith({
      fill: [
        {
          paint: {
            type: 'image',
            imageHash: 'abc',
            scaleMode: 'crop',
            cropTransform: [1, 0, 0, 1, 0, 0],
          },
          opacity: 1,
          visible: true,
        },
      ],
    });
    expect(agentLine(cropped)).toContain('fill={[');
  });

  it('stores an out-of-gamut colour clipped and says so in ignored, without refusing it', () => {
    const result = read(
      `<Rect id="n" x={0} y={0} w={1} h={1} fill="#fff, color(display-p3 1 0 0)" stroke="oklch(0.9 0.4 140)" effects="0 1px 2px oklch(0.9 0.4 140)" />`,
    );
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.ignored).toEqual([
      expect.objectContaining({
        code: 'converted',
        nodeId: 'n',
        attr: 'fill',
        detail: 'layer 2',
        message: expect.stringContaining('sRGB gamut'),
      }),
      expect.objectContaining({ attr: 'stroke', detail: 'layer 1' }),
      expect.objectContaining({ attr: 'effects', detail: 'effect 1' }),
    ]);
    expect(
      read(`<Rect id="n" x={0} y={0} w={1} h={1} fill="red" />`).ignored,
    ).toBeUndefined();
  });

  it('reports every refused layer with what it expected and where', () => {
    const result = read(
      `<Rect id="n" x={0} y={0} w={1} h={1} fill="#fff, conic(red), {}" />`,
      { mode: 'lenient' },
    );
    const fill = result.diagnostics.filter((d) => d.attr === 'fill');
    expect(fill.map((d) => d.detail)).toEqual(['layer 2', 'layer 3']);
    expect(fill[0]).toMatchObject({
      expected: expect.stringContaining('conic-gradient()'),
      got: 'conic(red)',
    });
    expect(result.doc.nodes.get('n')!.attrs.fill).toBeUndefined();
  });
});

describe('agent dialect: stroke', () => {
  it('applies strokeWidth, strokeAlign and strokeDash to every layer', () => {
    const attrs = attrsOf(
      `<Rect id="n" x={0} y={0} w={1} h={1} stroke="#FFFFFF1F" strokeWidth="0 0 1 0" strokeAlign="inside" strokeDash="4 2" strokeCap="round" />`,
    );
    expect(attrs.strokeWidth).toBeUndefined();
    expect(attrs.stroke).toEqual([
      {
        paint: {
          type: 'solid',
          color: { r: 1, g: 1, b: 1, a: 0.1216 },
        },
        weight: {
          kind: 'per-side',
          values: { top: 0, right: 0, bottom: 1, left: 0 },
        },
        opacity: 1,
        position: 'inside',
        visible: true,
        dashPattern: [4, 2],
        dashCap: 'round',
      },
    ]);
    const doc = docWith({ stroke: attrs.stroke! });
    expect(agentLine(doc)).toContain(
      `stroke='#ffffff1f' strokeWidth='0 0 1' strokeAlign='inside' strokeDash='4 2' strokeCap='round'`,
    );
    expect(sameCanonical(echo(doc), doc.nodes.get('n')!.attrs)).toBe(true);
  });

  it('reads a plain stroke spelled in CSS as the v1 shorthand', () => {
    expect(
      attrsOf(
        `<Rect id="n" x={0} y={0} w={1} h={1} stroke="rgb(255 0 0)" strokeWidth="2px" />`,
      ),
    ).toMatchObject({ stroke: '#ff0000', strokeWidth: 2 });
  });

  it('keeps the width of a stroke written as a token', () => {
    const attrs = attrsOf(
      `<Rect id="n" x={0} y={0} w={1} h={1} stroke="{line}" strokeWidth={2} strokeDash="3 1" />`,
    );
    expect(attrs.stroke).toMatchObject([
      { weight: { kind: 'uniform', value: 2 }, dashPattern: [3, 1] },
    ]);
    expect(attrs.bind).toEqual({
      'stroke:stroke:paint': { source: '{line}' },
    });
  });

  it('prints a list whose items differ in width as JSON', () => {
    const stroke = (value: number) => ({
      ...SOLID(0, 0, 0),
      weight: { kind: 'uniform', value },
      position: 'center',
    });
    expect(agentLine(docWith({ stroke: [stroke(1), stroke(2)] }))).toContain(
      'stroke={[',
    );
  });

  it('refuses a dialect stroke attribute without a stroke', () => {
    const result = read(
      `<Rect id="n" x={0} y={0} w={1} h={1} strokeDash="4 2" />`,
      { mode: 'lenient' },
    );
    expect(result.diagnostics).toMatchObject([
      { attr: 'strokeDash', message: 'strokeDash: requires stroke' },
    ]);
  });

  it('leaves strokeDash and strokeCap unknown to v1', () => {
    const v1 = parse(
      `<Rect id="n" x={0} y={0} w={1} h={1} stroke="#000000" strokeDash="4 2" />`,
      { mode: 'lenient', fragment },
    );
    expect(v1.diagnostics.map((d) => d.code)).toEqual(['unknown-attr']);
  });
});

describe('agent dialect: effects', () => {
  it('reads box-shadow, blur() and backdrop-blur() with the inspector numbers', () => {
    const attrs = attrsOf(
      `<Rect id="n" x={0} y={0} w={1} h={1} effects="0 12px 32px -8px #0D12212E, inset 0 1px 0 #FFFFFF1A, blur(4), backdrop-blur(8px) hidden" />`,
    );
    expect(attrs.effects).toMatchObject([
      {
        type: 'dropShadow',
        offset: { x: 0, y: 12 },
        radius: 32,
        spread: -8,
      },
      { type: 'innerShadow', offset: { x: 0, y: 1 }, radius: 0 },
      { type: 'blur', radius: 4 },
      { type: 'backgroundBlur', radius: 8, visible: false },
    ]);
    const doc = docWith({ effects: attrs.effects! });
    expect(agentLine(doc)).toContain(
      `effects='0 12px 32px -8px #0d12212e, inset 0 1px #ffffff1a, blur(4px), backdrop-blur(8px) hidden'`,
    );
    expect(sameCanonical(echo(doc), doc.nodes.get('n')!.attrs)).toBe(true);
  });

  it('gives a bound effect its identity back from the source', () => {
    const effect = {
      type: 'blur',
      visible: true,
      radius: 6,
      referenceId: 'soft',
    };
    const doc = docWith({
      effects: [effect],
      bind: { 'effect:soft:radius': { source: '{blur.soft}' } },
    });
    expect(agentLine(doc)).toContain(`effects='blur(6px)'`);
    expect(echo(doc).effects).toEqual([effect]);
    // Without the source nothing could give it back: canonical-only reading keeps JSON.
    expect(
      print(doc, { agentSyntax: 'css' })
        .split('\n')
        .find((l) => l.includes("id='n'")),
    ).toContain('effects={[');
  });

  it('refuses a token inside an effect list, with the way out', () => {
    const result = read(
      `<Rect id="n" x={0} y={0} w={1} h={1} effects="0 1px 2px #000, {shadow.card}" />`,
      { mode: 'lenient' },
    );
    expect(result.diagnostics).toMatchObject([
      {
        attr: 'effects',
        detail: 'effect 2',
        got: '{shadow.card}',
        message: expect.stringContaining('effects="{token}"'),
      },
    ]);
  });
});

describe('source-backed gradient spellings', () => {
  const gradient = (id: string, angle = 45) => ({
    opacity: 1,
    visible: true,
    paint: {
      type: 'linear-gradient',
      angle,
      stops: [
        { id: id + '-a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: id + '-b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    },
  });
  const shadow = (radius: number) =>
    attrsOf(
      `<Rect id="n" x={0} y={0} w={1} h={1} effects="0 4px ${radius}px #00000040" />`,
    ).effects!;

  it('proves once, then reconciles each set of stop ids with its own source', () => {
    const layers = vi.spyOn(layerCodec, 'printLayers');
    try {
      const first = docWith({ fill: [gradient('first')], effects: shadow(12) });
      const second = docWith({
        fill: [gradient('second')],
        effects: shadow(12),
      });
      const line = agentLine(first);
      expect(line).toContain('linear-gradient(');
      expect(agentLine(second)).toBe(line);
      expect(layers).toHaveBeenCalledTimes(1);
      expect(echo(second)).toEqual(second.nodes.get('n')!.attrs);
      expect(echo(first)).toEqual(first.nodes.get('n')!.attrs);
      const changed = docWith({
        fill: [gradient('second')],
        effects: shadow(15),
      });
      expect(agentLine(changed)).not.toBe(line);
      expect(echo(changed)).toEqual(changed.nodes.get('n')!.attrs);
      const rotated = docWith({
        fill: [gradient('third', 50)],
        effects: shadow(12),
      });
      expect(agentLine(rotated)).not.toBe(line);
      expect(echo(rotated)).toEqual(rotated.nodes.get('n')!.attrs);
    } finally {
      layers.mockRestore();
    }
  });

  it('does not lend an earlier proof to bindings, stroke companions or a source-free view', () => {
    const fill = [gradient('base', 15)];
    const doc = docWith({ fill });
    const line = agentLine(doc);
    expect(line).toContain('linear-gradient(');
    const layers = vi.spyOn(layerCodec, 'printLayers');
    try {
      const bound = docWith({
        fill: [{ ...fill[0]!, referenceId: 'color' }],
        bind: { 'fill:color:paint': { source: '{accent}' } },
      });
      expect(agentLine(bound)).toContain('{accent}');
      expect(echo(bound)).toEqual(bound.nodes.get('n')!.attrs);
      const stroke = docWith({ fill, stroke: '#ff00ff', strokeWidth: 3 });
      expect(agentLine(stroke)).toContain('strokeWidth=');
      print(doc, { agentSyntax: 'css' });
      expect(layers.mock.calls.length).toBeGreaterThanOrEqual(4);
    } finally {
      layers.mockRestore();
    }
  });
});
