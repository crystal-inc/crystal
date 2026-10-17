import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../src/testing';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import { createBehaviorEntry } from '../../src/nodes/behavior';
import type { BaseNode } from '../../src/nodes/types';
import {
  collectNavigateClosure,
  serializeNodesToHtml,
  type HtmlBehaviorOptions,
  type HtmlSerializationResult,
} from '../../src/html-export';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function ok(result: HtmlSerializationResult) {
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

function manifestOf(html: string) {
  const match = html.match(
    /<script type="application\/json" id="crystal-behavior">([^]*?)<\/script>/,
  );
  return match ? JSON.parse(match[1]!) : null;
}

function frame(graph: Graph, parentId?: string): BaseNode {
  const node = createNode('frame', {
    transform: { width: 320, height: 200 },
  });
  graph.addNode(node, parentId);
  return node;
}

function navigator(graph: Graph, parentId: string, frameId: string): BaseNode {
  const node = createNode('rect', {
    behavior: {
      entries: [
        createBehaviorEntry({
          kind: 'navigate',
          navigate: { frameId },
          js: `el.addEventListener('click', () => crystal.navigate(${JSON.stringify(frameId)}))`,
        }),
      ],
    },
  });
  graph.addNode(node, parentId);
  return node;
}

function fixture() {
  const graph = createStandaloneSceneGraph();
  const A = frame(graph);
  const B = frame(graph);
  frame(graph); // never reached
  const child = frame(graph, A.id);
  navigator(graph, A.id, B.id);
  navigator(graph, B.id, A.id);
  return { graph, A, B, child };
}

const pageRe = (id: string) =>
  new RegExp(`<main data-crystal-root="${id}" style="[^"]*"( hidden)?>`);

describe('standalone pages', () => {
  it('renders the navigate closure as hidden pages with their own models', () => {
    const { graph, A, B } = fixture();
    const roots = collectNavigateClosure(graph, [A.id]);
    expect(roots).toEqual([B.id]);
    const result = ok(
      serializeNodesToHtml(graph, [A.id], {
        layout: 'responsive',
        behavior: { host: 'standalone', additionalRoots: roots },
      }),
    );
    const { html } = result;
    expect(html).toContain(`<main data-crystal-root="${A.id}" style=`);
    expect(html.match(pageRe(A.id))![1]).toBeUndefined();
    expect(html).toMatch(
      new RegExp(`<main data-crystal-root="${B.id}" style="[^"]*" hidden>`),
    );
    expect(html).toContain('id="crystal-layout"');
    expect(html).toContain(`data-crystal-layout-root="${B.id}"`);
    const manifest = manifestOf(html);
    expect(manifest.host).toBe('standalone');
    expect(manifest.roots).toEqual([A.id, B.id]);
    // A's navigator renders only on A's page, B's only on B's.
    expect(manifest.entries).toHaveLength(2);
    expect(
      result.warnings.filter((w) => w.code === 'behavior-root-unavailable'),
    ).toEqual([]);
  });

  it('gives each page its own layout model rooted at its frame', () => {
    const { graph, A, B } = fixture();
    const { html } = ok(
      serializeNodesToHtml(graph, [A.id], {
        layout: 'responsive',
        behavior: { host: 'standalone', additionalRoots: [B.id] },
      }),
    );
    const model = html.match(
      new RegExp(`data-crystal-layout-root="${B.id}">([^]*?)</script>`),
    )![1]!;
    expect(JSON.parse(model)).toMatchObject({
      roots: [B.id],
      width: 320,
      height: 200,
    });
  });

  it('keeps snapshot pages sized to their own frame', () => {
    const { graph, A, B } = fixture();
    const { html } = ok(
      serializeNodesToHtml(graph, [A.id], {
        behavior: { host: 'standalone', additionalRoots: [B.id] },
      }),
    );
    expect(html).toContain(
      `<main data-crystal-root="${B.id}" style="width:320px;height:200px;overflow:hidden" hidden>`,
    );
    expect(html).not.toContain(
      '<script type="application/json" data-crystal-layout-root',
    );
  });

  it('skips unavailable additional roots with a warning', () => {
    const { graph, A, B, child } = fixture();
    const slice = createNode('slice');
    graph.addNode(slice);
    const result = ok(
      serializeNodesToHtml(graph, [A.id], {
        behavior: {
          host: 'standalone',
          additionalRoots: ['missing', slice.id, child.id, A.id, B.id, B.id],
        },
      }),
    );
    const unavailable = result.warnings.filter(
      (w) => w.code === 'behavior-root-unavailable',
    );
    expect(unavailable.map((w) => w.nodeId)).toEqual([
      'missing',
      slice.id,
      A.id,
      child.id,
    ]);
    expect(manifestOf(result.html).roots).toEqual([A.id, B.id]);
    expect(result.html.match(/<main /g)).toHaveLength(2);
  });

  it('skips a page nested in another page or containing the selection', () => {
    const graph = createStandaloneSceneGraph();
    const outer = frame(graph);
    const A = frame(graph, outer.id);
    const B = frame(graph);
    const inB = frame(graph, B.id);
    const result = ok(
      serializeNodesToHtml(graph, [A.id], {
        behavior: {
          host: 'standalone',
          additionalRoots: [outer.id, inB.id, B.id],
        },
      }),
    );
    expect(
      result.warnings
        .filter((w) => w.code === 'behavior-root-unavailable')
        .map((w) => w.nodeId),
    ).toEqual([outer.id, inB.id]);
    expect(manifestOf(result.html).roots).toEqual([A.id, B.id]);
  });

  it('ignores additional roots, with one warning, when more than one root is selected', () => {
    const { graph, A, B } = fixture();
    const C = frame(graph);
    const result = ok(
      serializeNodesToHtml(graph, [A.id, C.id], {
        behavior: { host: 'standalone', additionalRoots: [B.id, 'missing'] },
      }),
    );
    expect(
      result.warnings.filter((w) => w.code === 'behavior-root-unavailable'),
    ).toHaveLength(1);
    expect(result.html.match(/<main /g)).toHaveLength(1);
  });

  it.each<HtmlBehaviorOptions>([
    { host: 'twin', additionalRoots: ['x'] },
    { host: 'standalone', enabled: false, additionalRoots: ['x'] },
  ])('ignores additional roots under %j', (behavior) => {
    const { graph, A, B } = fixture();
    const result = ok(
      serializeNodesToHtml(graph, [A.id], {
        behavior: { ...behavior, additionalRoots: [B.id] },
      }),
    );
    expect(result.html.match(/<main /g)).toHaveLength(1);
    expect(
      result.warnings.filter((w) => w.code === 'behavior-root-unavailable'),
    ).toEqual([]);
  });

  it('charges additional pages against the byte budget exactly', () => {
    const { graph, A, B } = fixture();
    const behavior = { host: 'standalone', additionalRoots: [B.id] } as const;
    const { html } = ok(serializeNodesToHtml(graph, [A.id], { behavior }));
    const size = new TextEncoder().encode(html).byteLength;
    expect(
      serializeNodesToHtml(graph, [A.id], { behavior, maxBytes: size }).ok,
    ).toBe(true);
    expect(
      serializeNodesToHtml(graph, [A.id], { behavior, maxBytes: size - 1 }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'resource-limit', limit: 'bytes' },
    });
  });

  it('records the node id each page stands for, so an instance page is reachable by its node id', () => {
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
    graph.addNode(set);
    graph.addNode(variant, set.id);
    const A = frame(graph);
    const instance = createInstanceNode({
      transform: { x: 0, y: 400, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(instance);
    const manifest = manifestOf(
      ok(
        serializeNodesToHtml(graph, [A.id], {
          scene: {
            pageId: 'page',
            components: createTestComponentIndex(graph),
          },
          behavior: { host: 'standalone', additionalRoots: [instance.id] },
        }),
      ).html,
    );
    expect(manifest.roots[1]).not.toBe(instance.id);
    expect(manifest.pageNodes).toEqual([A.id, instance.id]);
  });
});
