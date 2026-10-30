import { solidFill, hexToRgba } from '@repo/paint';
import { describe, expect, it } from 'vitest';
import {
  createTestComponentIndex,
  createStandaloneSceneGraph,
} from '../../src/testing';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import { createStandaloneTextFragment } from '../../src/nodes/text/textDocFragment';
import { serializeNodesToHtml } from '../../src/html-export';
import { componentLayerId } from '../../src/scene/componentIdentity';
import { perCornerValue, perSideValue, uniformValue } from '@repo/shared';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout';
import { nodeLocalAffine } from '../../src/geometry';

function fixture() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 200, y: 300, width: 300, height: 200, rotation: 30 },
    children: { clipContent: true },
  });
  graph.addNode(root);
  return { graph, root };
}

describe('HTML snapshot export', () => {
  it('exports a standalone upright root, nested DOM and selectable styled text', () => {
    const { graph, root } = fixture();
    const text = createNode('text', {
      transform: { x: 12.5, y: 20.25, width: 180, height: 60, rotation: 0 },
      text: {
        ...createNode('text').components.text!,
        doc: createStandaloneTextFragment({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              attrs: { textAlign: 'center' },
              content: [
                {
                  type: 'text',
                  text: '<Hello & world>',
                  marks: [
                    { type: 'fontSize', attrs: { value: 24 } },
                    { type: 'fontWeight', attrs: { value: 700 } },
                    {
                      type: 'fills',
                      attrs: { value: [solidFill(hexToRgba('#ff0000'))] },
                    },
                  ],
                },
              ],
            },
          ],
        }),
      },
    });
    text.components.transform = {
      ...text.components.transform,
      x: 12.5,
      y: 20.25,
    };
    graph.addNode(text, root.id, undefined, {
      preserveFractionalTransform: true,
    });
    const result = serializeNodesToHtml(graph, [root.id], {
      title: 'Hello <world>',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('export failed');
    expect(result.viewport).toEqual({ width: 300, height: 200 });
    expect(result.html).toContain('<!doctype html>');
    expect(result.html).toContain('<title>Hello &lt;world&gt;</title>');
    expect(result.html).toContain('&lt;Hello &amp; world&gt;');
    expect(result.html).toContain('font-size:24px');
    expect(result.html).toContain('font-weight:700');
    expect(result.html).toContain('text-align:center');
    expect(result.html).toContain('12.5,20.25');
    expect(result.html).toContain('overflow:clip');
    expect(result.html).not.toContain('<script');
    expect(graph.getNode(root.id)?.components.transform.x).toBe(200);
  });

  it('deduplicates selected descendants and prunes hidden subtrees', () => {
    const { graph, root } = fixture();
    const child = createNode('rect');
    graph.addNode(child, root.id);
    const hidden = createNode('frame', { appearance: { visible: false } });
    graph.addNode(hidden, root.id);
    const hiddenChild = createNode('rect');
    graph.addNode(hiddenChild, hidden.id);
    const result = serializeNodesToHtml(graph, [child.id, root.id, root.id]);
    if (!result.ok) throw new Error('export failed');
    expect(result.viewport).toEqual({ width: 300, height: 200 });
    expect(result.html.split(`data-crystal-id="${child.id}"`)).toHaveLength(2);
    expect(result.html).not.toContain(hiddenChild.id);
  });

  it('uses the canonical local affine transform including skew and reflection', () => {
    const { graph, root } = fixture();
    const child = createNode('rect', {
      transform: {
        x: 30,
        y: 40,
        width: 80,
        height: 60,
        rotation: 23,
        skew: 19,
        flipHorizontal: true,
      },
    });
    graph.addNode(child, root.id);
    const result = serializeNodesToHtml(graph, [root.id]);
    if (!result.ok) throw new Error('export failed');
    const affine = nodeLocalAffine(child);
    const matrix = /data-crystal-id="[^"]+"[^>]*style="[^"]*matrix\(([^)]+)\)/g;
    const values = [...result.html.matchAll(matrix)]
      .at(-1)![1]!
      .split(',')
      .map(Number);
    [affine.a, affine.b, affine.c, affine.d, affine.tx, affine.ty].forEach(
      (value, i) => expect(values[i]).toBeCloseTo(value, 5),
    );
  });

  it('embeds referenced images and font bytes without an external dependency', () => {
    const { graph, root } = fixture();
    const image = createNode('image', {
      image: { src: 'image-hash', fit: 'cover' },
    });
    graph.addNode(image, root.id);
    const text = createNode('text', {
      text: {
        ...createNode('text').components.text!,
        doc: createStandaloneTextFragment({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Font',
                  marks: [
                    { type: 'fontFamily', attrs: { value: 'Source Font' } },
                  ],
                },
              ],
            },
          ],
        }),
      },
    });
    graph.addNode(text, root.id);
    const result = serializeNodesToHtml(graph, [root.id], {
      resources: {
        image: (id) =>
          id === 'image-hash' ? 'data:image/png;base64,iVBORw==' : null,
        font: () => [{ dataUrl: 'data:font/ttf;base64,AAEAAA==' }],
      },
    });
    if (!result.ok) throw new Error('export failed');
    expect(result.html).toContain('data:image/png;base64,iVBORw==');
    expect(result.html).toContain('object-fit:cover');
    expect(result.html).toContain('@font-face');
    expect(result.html).toContain('data:font/ttf;base64,AAEAAA==');
    expect(result.warnings).toEqual([]);
  });

  it('reports unresolved resources and rejects active resource URLs', () => {
    const { graph, root } = fixture();
    const image = createNode('image', {
      image: { src: 'javascript:alert(1)', fit: 'cover' },
    });
    graph.addNode(image, root.id);
    const result = serializeNodesToHtml(graph, [root.id], {
      resources: { image: () => 'https://example.com/image.png' },
    });
    if (!result.ok) throw new Error('export failed');
    expect(result.html).not.toContain('javascript:');
    expect(result.html).not.toContain('https://example.com');
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ nodeId: image.id, code: 'image-unavailable' }),
    );
  });

  it('keeps lists and safe links while removing executable links', () => {
    const { graph, root } = fixture();
    const text = createNode('text', {
      text: {
        ...createNode('text').components.text!,
        doc: createStandaloneTextFragment({
          type: 'doc',
          content: [
            {
              type: 'ordered_list',
              attrs: { order: 3 },
              content: [
                {
                  type: 'list_item',
                  content: [
                    {
                      type: 'paragraph',
                      content: [
                        {
                          type: 'text',
                          text: 'Safe',
                          marks: [
                            {
                              type: 'hyperlink',
                              attrs: {
                                value: {
                                  type: 'url',
                                  value: 'https://example.com/?x=1&y=2',
                                },
                              },
                            },
                          ],
                        },
                        {
                          type: 'text',
                          text: 'Unsafe',
                          marks: [
                            {
                              type: 'hyperlink',
                              attrs: {
                                value: {
                                  type: 'url',
                                  value: 'javascript:alert(1)',
                                },
                              },
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        }),
      },
    });
    graph.addNode(text, root.id);
    const result = serializeNodesToHtml(graph, [root.id]);
    if (!result.ok) throw new Error('export failed');
    expect(result.html).toContain('<ol start="3"');
    expect(result.html).toContain('href="https://example.com/?x=1&amp;y=2"');
    expect(result.html).not.toContain('javascript:');
  });

  it('fails atomically for missing roots and output budgets', () => {
    const { graph, root } = fixture();
    expect(serializeNodesToHtml(graph, ['missing'])).toMatchObject({
      ok: false,
      html: '',
      error: { kind: 'failed' },
    });
    expect(
      serializeNodesToHtml(graph, [root.id], { maxBytes: 100 }),
    ).toMatchObject({ ok: false, html: '', error: { kind: 'resource-limit' } });
    expect(
      serializeNodesToHtml(graph, [root.id], { maxNodes: 0 }),
    ).toMatchObject({ ok: false, html: '', error: { kind: 'resource-limit' } });
  });
});

describe('HTML paint contracts', () => {
  it('retains canvas paint order regardless of selection click order', () => {
    const { graph, root } = fixture();
    const first = createNode('rect');
    const second = createNode('rect');
    graph.addNode(first, root.id);
    graph.addNode(second, root.id);
    const result = serializeNodesToHtml(graph, [second.id, first.id]);
    if (!result.ok) throw new Error(result.error.kind);
    expect(result.html.indexOf(`data-crystal-id="${first.id}"`)).toBeLessThan(
      result.html.indexOf(`data-crystal-id="${second.id}"`),
    );
  });

  it('honors first-on-top auto-layout stacking', () => {
    const { graph, root } = fixture();
    graph.updateComponent(root.id, 'children', {
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, stacking: 'first-on-top' },
    });
    const first = createNode('rect');
    const second = createNode('rect');
    graph.addNode(first, root.id);
    graph.addNode(second, root.id);
    const result = serializeNodesToHtml(graph, [root.id]);
    if (!result.ok) throw new Error(result.error.kind);
    expect(result.html.indexOf(`data-crystal-id="${second.id}"`)).toBeLessThan(
      result.html.indexOf(`data-crystal-id="${first.id}"`),
    );
  });

  it('uses canonically reduced radii rather than browser global corner scaling', () => {
    const { graph, root } = fixture();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      cornerRadius: {
        cornerRadius: perCornerValue({
          topLeft: 100,
          topRight: 100,
          bottomRight: 10,
          bottomLeft: 10,
        }),
      },
    });
    graph.addNode(rect, root.id);
    const result = serializeNodesToHtml(graph, [root.id]);
    if (!result.ok) throw new Error(result.error.kind);
    const look = result.html.match(
      /<style data-crystal-look>([^]*?)<\/style>/,
    )![1]!;
    expect(look).toContain(
      'border-radius:var(--crystal-radius,50px 50px 9.090909px 9.090909px)',
    );
  });

  it('paints image borders after the image and inner shadows above descendants', () => {
    const { graph, root } = fixture();
    const image = createNode('image', {
      image: { src: 'data:image/png;base64,iVBORw==', fit: 'fill' },
      fills: {
        fills: [
          {
            visible: true,
            opacity: 0.5,
            paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
          },
        ],
      },
      strokes: {
        strokes: [
          {
            visible: true,
            opacity: 1,
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            weight: uniformValue(4),
            position: 'inside',
          },
        ],
      },
      effects: {
        effects: [
          {
            type: 'innerShadow',
            visible: true,
            radius: 6,
            color: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      },
    });
    graph.addNode(image, root.id);
    const result = serializeNodesToHtml(graph, [root.id]);
    if (!result.ok) throw new Error(result.error.kind);
    expect(result.html.indexOf('<img ')).toBeLessThan(
      result.html.indexOf('<svg '),
    );
    const body = result.html.slice(
      result.html.indexOf(`data-crystal-id="${image.id}"`),
    );
    expect(body.indexOf('<img ')).toBeLessThan(
      body.indexOf('background:var(--crystal-fill,rgba'),
    );
    expect(result.html.indexOf('box-shadow:inset')).toBeGreaterThan(
      result.html.indexOf('<img '),
    );
  });

  it('expands component instances using their variant and component text property', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        componentPropertyDefs: {
          definitions: [
            {
              id: 'label',
              name: 'Label',
              type: 'text',
              defaultValue: 'Default',
            },
          ],
        },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        componentVariant: { coordinates: {} },
        fills: {
          fills: [
            {
              visible: true,
              opacity: 1,
              paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
            },
          ],
        },
      }),
      id: 'variant',
    };
    const label = createNode('text', {
      componentLayer: { id: componentLayerId('label-layer') },
      componentPropertyRefs: { characters: 'label' },
      text: {
        ...createNode('text').components.text!,
        doc: createStandaloneTextFragment({
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Default' }] },
          ],
        }),
      },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: 'variant',
    });
    instance.components.componentProperties = {
      values: { label: 'Exported instance' },
    };
    graph.addNode(instance);
    const result = serializeNodesToHtml(graph, [instance.id], {
      scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    });
    if (!result.ok) throw new Error(result.error.kind);
    expect(result.html).toContain('rgba(0,0,255,1)');
    expect(result.html).toContain('Exported instance');
    expect(result.html).not.toContain('>Default<');
    expect(
      result.warnings.some(
        (warning) => warning.code === 'instance-unavailable',
      ),
    ).toBe(false);
  });
});

it('fails without a partial document for corrupt child cycles and traversal budgets', () => {
  const { graph, root } = fixture();
  const cyclic = new Proxy(graph, {
    get(target, key) {
      if (key === 'getChildIds') return () => [root.id];
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  expect(serializeNodesToHtml(cyclic, [root.id])).toMatchObject({
    ok: false,
    html: '',
    error: { kind: 'failed' },
  });
  graph.addNode(createNode('rect'), root.id);
  expect(serializeNodesToHtml(graph, [root.id], { maxNodes: 1 })).toMatchObject(
    { ok: false, html: '', error: { kind: 'resource-limit', limit: 'scene' } },
  );
});

it('serializes a deep scene without relying on the JavaScript stack', () => {
  const graph = createStandaloneSceneGraph();
  let parent: string | undefined;
  for (let i = 0; i < 1500; i++) {
    const node = createNode('frame');
    graph.addNode(node, parent);
    parent = node.id;
  }
  const result = serializeNodesToHtml(graph, graph.getRootIds());
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.kind);
  expect(result.html.match(/data-crystal-id=/g)).toHaveLength(1500);
});

it('does not share SVG gradient IDs between multiple vector paint layers', () => {
  const { graph, root } = fixture();
  for (let i = 0; i < 2; i++)
    graph.addNode(
      createNode('rect', {
        fills: {
          fills: [
            {
              opacity: 1,
              visible: true,
              paint: {
                type: 'linear-gradient',
                angle: 0,
                stops: [
                  { id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                  { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                ],
              },
            },
          ],
        },
      }),
      root.id,
    );
  const result = serializeNodesToHtml(graph, [root.id]);
  if (!result.ok) throw new Error(result.error.kind);
  const ids = [...result.html.matchAll(/<linearGradient id="([^"]+)"/g)].map(
    (match) => match[1],
  );
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  for (const id of ids) expect(result.html).toContain(`url(#${id})`);
});

it('emits a responsive model with safe occurrence keys and charges the complete runtime against byte limits', () => {
  const graph = createStandaloneSceneGraph();
  const root = {
    ...createNode('frame'),
    id: '</script><script>alert(1)</script>',
    name: '<Unsafe>',
  };
  graph.addNode(root);
  const result = serializeNodesToHtml(graph, [root.id], {
    layout: 'responsive',
  });
  if (!result.ok) throw new Error(result.error.kind);
  const json = result.html.match(
    /<script type="application\/json" id="crystal-layout">([^]*?)<\/script>/,
  )?.[1];
  expect(json).toBeDefined();
  expect(JSON.parse(json!).roots).toEqual([root.id]);
  expect(json).not.toContain('<');
  const size = new TextEncoder().encode(result.html).byteLength;
  expect(
    serializeNodesToHtml(graph, [root.id], {
      layout: 'responsive',
      maxBytes: size,
    }).ok,
  ).toBe(true);
  expect(
    serializeNodesToHtml(graph, [root.id], {
      layout: 'responsive',
      maxBytes: size - 1,
    }),
  ).toMatchObject({
    ok: false,
    html: '',
    error: { kind: 'resource-limit', limit: 'bytes' },
  });
});

it('keeps responsive layout order independent from first-on-top paint stacking', () => {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 50, rotation: 0 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        stacking: 'first-on-top',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
      },
    },
  });
  graph.addNode(root);
  const a = createNode('rect', {
    transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
  });
  const b = createNode('rect', {
    transform: { x: 70, y: 10, width: 50, height: 30, rotation: 0 },
  });
  graph.addNode(a, root.id);
  graph.addNode(b, root.id);
  const result = serializeNodesToHtml(graph, [root.id], {
    layout: 'responsive',
  });
  if (!result.ok) throw new Error(result.error.kind);
  const json = result.html.match(
    /<script type="application\/json" id="crystal-layout">([^]*?)<\/script>/,
  )![1]!;
  const model = JSON.parse(json);
  expect(model.nodes[0].children).toEqual([a.id, b.id]);
  expect(result.html.indexOf(`data-crystal-id="${b.id}"`)).toBeLessThan(
    result.html.indexOf(`data-crystal-id="${a.id}"`),
  );
});

it('keys repeated virtual component nodes by their occurrence', () => {
  const graph = createStandaloneSceneGraph();
  const set = {
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createNode('frame', { componentVariant: { coordinates: {} } }),
    id: 'variant',
  };
  const label = createNode('text', {
    componentLayer: { id: componentLayerId('label-layer') },
  });
  graph.addNode(set);
  graph.addNode(variant, set.id);
  graph.addNode(label, variant.id);
  const root = createNode('frame');
  graph.addNode(root);
  for (const x of [0, 120]) {
    const instance = createInstanceNode({
      transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance, root.id);
  }
  const result = serializeNodesToHtml(graph, [root.id], {
    layout: 'responsive',
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
  });
  if (!result.ok) throw new Error(result.error.kind);
  const json = result.html.match(
    /<script type="application\/json" id="crystal-layout">([^]*?)<\/script>/,
  )![1]!;
  const model = JSON.parse(json);
  expect(model.nodes).toHaveLength(5);
  expect(
    new Set(model.nodes.map((node: { key: string }) => node.key)).size,
  ).toBe(5);
});

it('keeps responsive border descriptors aligned with painted per-side strokes', () => {
  const { graph, root } = fixture();
  const stroke = {
    opacity: 1,
    visible: true,
    position: 'inside' as const,
    paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
  };
  graph.addNode(
    createNode('rect', {
      strokes: {
        strokes: [
          {
            ...stroke,
            weight: perSideValue({ top: 0, right: 0, bottom: 0, left: 0 }),
          },
          {
            ...stroke,
            weight: perSideValue({ top: 2, right: 3, bottom: 4, left: 5 }),
          },
        ],
      },
    }),
    root.id,
  );
  const result = serializeNodesToHtml(graph, [root.id], {
    layout: 'responsive',
  });
  if (!result.ok) throw new Error(result.error.kind);
  const model = JSON.parse(
    result.html.match(
      /<script type="application\/json" id="crystal-layout">([^]*?)<\/script>/,
    )![1]!,
  );
  expect(model.nodes[1].paint.borders).toHaveLength(1);
  expect(model.nodes[1].paint.borders[0].weight.values.left).toBe(5);
});
