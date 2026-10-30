import { describe, expect, it } from 'vitest';
import {
  createTestComponentIndex,
  createStandaloneSceneGraph,
} from '../../src/testing';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import { serializeNodesToHtml } from '../../src/html-export';
import { componentLayerId } from '../../src/scene/componentIdentity';
import { uniformValue } from '@repo/shared';
import type { HtmlSerializationResult } from '../../src/html-export';

function ok(result: HtmlSerializationResult): { html: string } {
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

function lookSheet(html: string): string {
  return html.match(/<style data-crystal-look>([^]*?)<\/style>/)![1]!;
}

function styledFixture() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 200, y: 300, width: 300, height: 200, rotation: 30 },
    children: { clipContent: true },
  });
  graph.addNode(root);
  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    appearance: { opacity: 0.5, blendMode: 'multiply' },
    cornerRadius: { cornerRadius: uniformValue(8) },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          radius: 4,
          offset: { x: 0, y: 2 },
          color: { r: 0, g: 0, b: 0, a: 0.5 },
        },
        { type: 'blur', visible: true, radius: 6 },
      ],
    },
  });
  graph.addNode(rect, root.id);
  return { graph, root, rect };
}

function componentFixture() {
  const graph = createStandaloneSceneGraph();
  const set = {
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  };
  const variant = {
    ...createNode('frame', {
      componentVariant: { coordinates: {} },
      appearance: { opacity: 0.8 },
    }),
    id: 'variant',
  };
  const label = createNode('rect', {
    componentLayer: { id: componentLayerId('label-layer') },
    appearance: { opacity: 0.5 },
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
    instance.components.appearance = {
      ...instance.components.appearance,
      opacity: 0.4,
    };
    graph.addNode(instance, root.id);
  }
  return {
    graph,
    root,
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
  };
}

describe('HTML node markup: geometry shell and stylesheet-styled body', () => {
  it('keeps only geometry inline on the outer node, in every layout mode', () => {
    const { graph, root, rect } = styledFixture();
    for (const layout of ['snapshot', 'responsive'] as const) {
      const html = ok(serializeNodesToHtml(graph, [root.id], { layout })).html;
      const outer = html.match(
        new RegExp(
          `<div class="crystal-node" data-crystal-id="${rect.id}"[^>]*>`,
        ),
      )![0];
      expect(outer).toContain(`data-crystal-key="${rect.id}"`);
      expect(outer).toMatch(
        /style="width:100px;height:100px;transform:matrix\([^)]*\)"/,
      );
      expect(outer).not.toMatch(
        /opacity|border-radius|box-shadow|filter|mix-blend/,
      );
      expect(html).toContain(`${outer}<div class="crystal-body">`);
    }
  });

  it('emits look as keyed rules in <style data-crystal-look>', () => {
    const { graph, root, rect } = styledFixture();
    const html = ok(serializeNodesToHtml(graph, [root.id])).html;
    const look = lookSheet(html);
    expect(look).toContain(
      `[data-crystal-key="${rect.id}"]>.crystal-body{opacity:0.5;border-radius:var(--crystal-radius,8px 8px 8px 8px);box-shadow:`,
    );
    expect(look).toContain('filter:blur(');
    expect(look).toContain(
      `[data-crystal-key="${rect.id}"]{mix-blend-mode:multiply;}`,
    );
    expect(look).toContain(
      `[data-crystal-key="${root.id}"]>.crystal-body>.crystal-children{overflow:clip;border-radius:var(--crystal-radius,0)}`,
    );
    expect(html.indexOf('<style data-crystal-look>')).toBeGreaterThan(
      html.indexOf('<style>'),
    );
    expect(html.indexOf('<style data-crystal-look>')).toBeLessThan(
      html.indexOf('</head>'),
    );
    expect(html).not.toMatch(/<div class="crystal-children" style=/);
  });

  it('drops a stored blend mode outside the BlendMode union instead of writing it', () => {
    const hostile = 'x}</style><img src=x onerror=alert(1)>"';
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame');
    graph.addNode(root);
    const rect = createNode('rect', {
      appearance: { opacity: 1, blendMode: hostile as never },
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
            blendMode: hostile as never,
          },
        ],
      },
    });
    graph.addNode(rect, root.id);
    const result = serializeNodesToHtml(graph, [root.id]);
    const { html } = ok(result);
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('mix-blend-mode');
    expect(lookSheet(html)).not.toContain('</style');
    expect(html).toMatch(/<div class="crystal-paint" style="[^"]*background:/);
    expect(
      result.warnings.filter((w) => w.code === 'blend-mode-invalid'),
    ).toEqual([
      expect.objectContaining({ nodeId: rect.id }),
      expect.objectContaining({ nodeId: rect.id }),
    ]);
  });

  it('omits default look declarations and rules that would be empty', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame');
    graph.addNode(root);
    const plain = createNode('rect');
    graph.addNode(plain, root.id);
    const look = lookSheet(ok(serializeNodesToHtml(graph, [root.id])).html);
    expect(look).not.toContain(`[data-crystal-key="${plain.id}"]`);
    expect(look).not.toContain('{}');
  });

  it('escapes virtual occurrence keys inside selectors', () => {
    const { graph, root, scene } = componentFixture();
    const html = ok(serializeNodesToHtml(graph, [root.id], { scene })).html;
    const look = lookSheet(html);
    // Raw JSON quotes never reach a selector; cssString escapes `"` as `\22 `.
    expect(look).not.toContain('data-crystal-key="["');
    expect(look).toContain('[data-crystal-key="[\\22 ');
    // The attribute itself carries the HTML-escaped occurrence key.
    expect(html).toContain('data-crystal-key="[&quot;');
  });

  it('moves the instance wrapper look onto .crystal-variant', () => {
    const { graph, root, scene } = componentFixture();
    const html = ok(serializeNodesToHtml(graph, [root.id], { scene })).html;
    const look = lookSheet(html);
    expect(html).toContain(
      `<div class="crystal-body"><div class="crystal-variant">`,
    );
    expect(look).toContain(`>.crystal-body{opacity:0.4;`);
    expect(look).toContain(`>.crystal-body>.crystal-variant{opacity:0.8;`);
    expect(html).not.toMatch(/<div class="crystal-node" style=/);
  });

  it('charges the assembled document exactly against maxBytes', () => {
    const { graph, root } = styledFixture();
    const html = ok(serializeNodesToHtml(graph, [root.id])).html;
    const size = new TextEncoder().encode(html).byteLength;
    expect(serializeNodesToHtml(graph, [root.id], { maxBytes: size }).ok).toBe(
      true,
    );
    expect(
      serializeNodesToHtml(graph, [root.id], { maxBytes: size - 1 }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'resource-limit', limit: 'bytes' },
    });
  });
});
