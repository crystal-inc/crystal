import { describe, expect, it } from 'vitest';
import {
  createTestComponentIndex,
  createStandaloneSceneGraph,
} from '../../src/testing';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import {
  createBehaviorEntry,
  type BehaviorEntry,
} from '../../src/nodes/behavior';
import { componentLayerId } from '../../src/scene/componentIdentity';
import {
  serializeNodesToHtml,
  type HtmlSerializationResult,
  type SerializeHtmlOptions,
} from '../../src/html-export';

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

function fixture(entries: readonly BehaviorEntry[]) {
  const graph = createStandaloneSceneGraph();
  const F = createNode('frame', { behavior: { entries } });
  graph.addNode(F);
  const R = createNode('rect');
  graph.addNode(R, F.id);
  return { graph, F, R };
}

function exportHtml(
  entries: readonly BehaviorEntry[],
  options: SerializeHtmlOptions = {},
) {
  const { graph, F, R } = fixture(entries);
  const result = ok(serializeNodesToHtml(graph, [F.id], options));
  return { ...result, F, R };
}

describe('HTML behavior emission', () => {
  it('emits behavior CSS after the look sheet and behavior HTML inside the node children, after child nodes', () => {
    const e1 = createBehaviorEntry({
      kind: 'hover',
      css: '&:hover{scale:1.08}',
      html: '<span>Hi</span>',
    });
    const { html, F, R } = exportHtml([e1]);
    expect(html.indexOf('<style data-crystal-behavior>')).toBeGreaterThan(
      html.indexOf('<style data-crystal-look>'),
    );
    expect(html.indexOf('<style data-crystal-behavior>')).toBeLessThan(
      html.indexOf('</head>'),
    );
    expect(html).toContain(
      `[data-crystal-id="${F.id}"]>.crystal-body{&:hover{scale:1.08}}`,
    );
    const children = html.slice(html.indexOf(`data-crystal-id="${R.id}"`));
    expect(children).toMatch(
      new RegExp(
        `</div></div><div data-crystal-behavior="${e1.id}"><span>Hi</span></div></div>`,
      ),
    );
  });

  it('omits disabled entries from the CSS and HTML', () => {
    const off = createBehaviorEntry({
      kind: 'hover',
      enabled: false,
      css: '&:hover{scale:2}',
      html: '<b>x</b>',
      js: 'el.remove()',
    });
    const { html } = exportHtml([off]);
    expect(html).not.toContain('scale:2');
    expect(html).not.toContain('data-crystal-behavior');
    expect(html).not.toContain('<script');
  });

  it('writes entries to the manifest with their enabled flag, no raw < in it, and turns on the runtime + script-src', () => {
    const e1 = createBehaviorEntry({
      kind: 'load',
      js: 'el.dataset.x="</script>"',
    });
    const off = createBehaviorEntry({ kind: 'press', enabled: false });
    const { html, F } = exportHtml([e1, off]);
    const raw = html.match(
      /<script type="application\/json" id="crystal-behavior">([^]*?)<\/script>/,
    )![1]!;
    expect(raw).not.toContain('<');
    expect(manifestOf(html)).toEqual({
      host: 'standalone',
      roots: [F.id],
      pageNodes: [F.id],
      entries: [
        {
          entryId: e1.id,
          nodeId: F.id,
          js: 'el.dataset.x="</script>"',
          enabled: true,
        },
        { entryId: off.id, nodeId: F.id, js: '', enabled: false },
      ],
    });
    expect(html).toContain("script-src 'unsafe-inline'");
    expect(html.indexOf('id="crystal-behavior"')).toBeLessThan(
      html.lastIndexOf('<script>'),
    );
  });

  it('keeps a CSS/HTML-only standalone export script-free', () => {
    const { html } = exportHtml([
      createBehaviorEntry({
        kind: 'hover',
        css: 'color:red',
        html: '<i>a</i>',
      }),
    ]);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('script-src');
  });

  it('emits an empty behavior style and the runtime for the twin host', () => {
    const { html, F } = exportHtml([], { behavior: { host: 'twin' } });
    expect(html).toContain('<style data-crystal-behavior></style>');
    expect(manifestOf(html)).toEqual({
      host: 'twin',
      roots: [F.id],
      pageNodes: [F.id],
      entries: [],
    });
    expect(html).toContain('<script>');
    expect(html).toContain("script-src 'unsafe-inline'");
  });

  it('emits nothing behavioral for a standalone export when behavior.enabled is false', () => {
    const { html } = exportHtml(
      [
        createBehaviorEntry({
          kind: 'load',
          css: 'color:red',
          html: '<i>a</i>',
          js: 'x()',
        }),
      ],
      { behavior: { host: 'standalone', enabled: false } },
    );
    expect(html).not.toContain('data-crystal-behavior');
    expect(html).not.toContain('crystal-behavior');
    expect(html).not.toContain('<script');
  });

  it('gives a disabled twin only an empty twin manifest and the runtime, so it can still take patches', () => {
    const { html, F } = exportHtml(
      [
        createBehaviorEntry({
          kind: 'load',
          css: 'color:red',
          html: '<i>a</i>',
          js: 'x()',
        }),
      ],
      { behavior: { host: 'twin', enabled: false } },
    );
    // The runtime script names these selectors itself; the markup must not.
    expect(html).not.toContain('<div data-crystal-behavior=');
    expect(html).not.toContain('<style data-crystal-behavior');
    expect(html).not.toContain('color:red');
    expect(html).not.toContain('<i>a</i>');
    expect(manifestOf(html)).toEqual({
      host: 'twin',
      entries: [],
      roots: [F.id],
      pageNodes: [F.id],
    });
    expect(html).toContain('<script>');
  });

  it('warns and omits rejected CSS and unsafe HTML', () => {
    const bad = createBehaviorEntry({
      kind: 'custom',
      css: '} body{display:none',
      html: '<script>x</script>',
    });
    const result = exportHtml([bad]);
    expect(result.html).not.toContain('display:none');
    expect(result.html).not.toContain('data-crystal-behavior');
    expect(result.warnings.map((w) => w.code)).toEqual([
      'behavior-css-rejected',
      'behavior-html-rejected',
    ]);
  });

  it('charges behavior output against the byte budget', () => {
    const big = createBehaviorEntry({
      kind: 'hover',
      css: `color:red;${'a:b;'.repeat(3000)}`,
    });
    const { graph, F } = fixture([big]);
    const plain = ok(
      serializeNodesToHtml(graph, [F.id], {
        behavior: { host: 'standalone', enabled: false },
      }),
    );
    const size = new TextEncoder().encode(plain.html).byteLength;
    const result = serializeNodesToHtml(graph, [F.id], {
      maxBytes: size + 1000,
    });
    expect(result.ok).toBe(false);
  });

  it('styles every instance occurrence once and appends HTML per occurrence', () => {
    const graph = createStandaloneSceneGraph();
    const entry = createBehaviorEntry({
      kind: 'hover',
      css: 'color:red',
      html: '<em>i</em>',
      js: 'el.focus()',
    });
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
    const layer = createNode('rect', {
      componentLayer: { id: componentLayerId('label-layer') },
      behavior: { entries: [entry] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(layer, variant.id);
    const root = createNode('frame');
    graph.addNode(root);
    for (const x of [0, 120]) {
      graph.addNode(
        createInstanceNode({
          transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
          componentSetId: set.id,
          variantId: variant.id,
        }),
        root.id,
      );
    }
    const { html } = ok(
      serializeNodesToHtml(graph, [root.id], {
        scene: { pageId: 'page', components: createTestComponentIndex(graph) },
      }),
    );
    const layerId = layer.id;
    expect(
      html.split(`[data-crystal-id="${layerId}"]>.crystal-body{`),
    ).toHaveLength(2);
    expect(html.split(`data-crystal-behavior="${entry.id}"`)).toHaveLength(3);
    const manifest = manifestOf(html);
    expect(
      manifest.entries.filter(
        (e: { entryId: string }) => e.entryId === entry.id,
      ),
    ).toHaveLength(1);
  });

  it('drops a duplicate entry id seen on a second node', () => {
    const entry = createBehaviorEntry({
      kind: 'hover',
      css: 'color:red',
      js: 'a()',
    });
    const graph = createStandaloneSceneGraph();
    const F = createNode('frame', { behavior: { entries: [entry] } });
    graph.addNode(F);
    const R = createNode('rect', { behavior: { entries: [entry] } });
    graph.addNode(R, F.id);
    const result = ok(serializeNodesToHtml(graph, [F.id]));
    expect(result.warnings.map((w) => [w.nodeId, w.code])).toEqual([
      [R.id, 'behavior-entry-duplicate'],
    ]);
    expect(result.html).not.toContain(
      `[data-crystal-id="${R.id}"]>.crystal-body{`,
    );
    expect(manifestOf(result.html).entries).toHaveLength(1);
  });
});

/** A component whose variant ROOT carries `entries`, placed twice in a frame. */
function variantRootFixture(
  entries: readonly BehaviorEntry[],
  ownEntries?: readonly BehaviorEntry[],
) {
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
      behavior: { entries },
    }),
    id: 'variant',
  };
  graph.addNode(set);
  graph.addNode(variant, set.id);
  graph.addNode(
    createNode('rect', { componentLayer: { id: componentLayerId('label') } }),
    variant.id,
  );
  const root = createNode('frame');
  graph.addNode(root);
  const instances = [0, 120].map((x, index) => {
    const instance = createInstanceNode({
      transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    if (index === 1 && ownEntries)
      instance.components = {
        ...instance.components,
        behavior: { entries: ownEntries },
      };
    graph.addNode(instance, root.id);
    return instance;
  });
  const exportRoots = (
    rootIds: readonly string[],
    options: SerializeHtmlOptions = {},
  ) =>
    ok(
      serializeNodesToHtml(graph, rootIds, {
        ...options,
        scene: { pageId: 'page', components: createTestComponentIndex(graph) },
      }),
    );
  return { set, root, instances, exportRoots };
}

/** The opening tag of each `.crystal-node` for `nodeId`. */
function nodeTags(html: string, nodeId: string): string[] {
  return (
    html.match(
      new RegExp(
        `<div class="crystal-node" data-crystal-id="${nodeId}"[^>]*>`,
        'g',
      ),
    ) ?? []
  );
}

describe('HTML behavior emission — a variant root on every instance', () => {
  const hover = () =>
    createBehaviorEntry({
      kind: 'hover',
      css: '&:hover{scale:1.05}',
      html: '<em>i</em>',
      js: 'el.focus()',
    });

  it('binds the variant behavior on both instances under the variant as owner', () => {
    const entry = hover();
    const { root, instances, exportRoots } = variantRootFixture([entry]);
    const { html, warnings } = exportRoots([root.id]);
    expect(warnings.filter((w) => w.code.startsWith('behavior'))).toEqual([]);
    for (const instance of instances)
      expect(nodeTags(html, instance.id)).toEqual([
        expect.stringContaining('data-crystal-behavior-owner="variant"'),
      ]);
    expect(html).toContain(
      '[data-crystal-id="variant"]>.crystal-body,[data-crystal-behavior-owner="variant"]>.crystal-body{&:hover{scale:1.05}}',
    );
    expect(html.split('.crystal-body{&:hover')).toHaveLength(2);
    expect(html.split(`data-crystal-behavior="${entry.id}"`)).toHaveLength(3);
    expect(manifestOf(html).entries).toEqual([
      expect.objectContaining({ entryId: entry.id, nodeId: 'variant' }),
    ]);
  });

  it('admits the entry once when the component set is exported alongside', () => {
    const entry = hover();
    const { set, root, exportRoots } = variantRootFixture([entry]);
    const { html, warnings } = exportRoots([set.id, root.id]);
    expect(warnings.filter((w) => w.code.startsWith('behavior'))).toEqual([]);
    expect(nodeTags(html, 'variant')).toEqual([
      expect.not.stringContaining('data-crystal-behavior-owner'),
    ]);
    expect(html.split('.crystal-body{&:hover')).toHaveLength(2);
    expect(html.split(`data-crystal-behavior="${entry.id}"`)).toHaveLength(4);
    expect(manifestOf(html).entries).toHaveLength(1);
  });

  it('keeps an instance that carries its own behavior on its own entries', () => {
    const inherited = hover();
    const own = createBehaviorEntry({ kind: 'hover', css: 'color:red' });
    const { root, instances, exportRoots } = variantRootFixture(
      [inherited],
      [own],
    );
    const { html } = exportRoots([root.id]);
    expect(nodeTags(html, instances[1]!.id)).toEqual([
      expect.not.stringContaining('data-crystal-behavior-owner'),
    ]);
    expect(html).toContain(
      `[data-crystal-id="${instances[1]!.id}"]>.crystal-body{color:red}`,
    );
    expect(
      manifestOf(html).entries.map((e: { nodeId: string }) => e.nodeId),
    ).toEqual(['variant', instances[1]!.id]);
  });

  it('carries no owner attribute when behavior is off', () => {
    const { root, exportRoots } = variantRootFixture([hover()]);
    const { html } = exportRoots([root.id], {
      behavior: { host: 'standalone', enabled: false },
    });
    expect(html).not.toContain('data-crystal-behavior-owner');
  });
});

describe('HTML behavior emission — colour variables', () => {
  const solid = (r: number, g: number, b: number) => ({
    visible: true,
    opacity: 1,
    paint: { type: 'solid' as const, color: { r, g, b, a: 1 } },
  });

  it('lets behavior CSS recolour the topmost solid box fill through --crystal-fill', () => {
    const hover = createBehaviorEntry({
      kind: 'hover',
      css: '&:hover{--crystal-fill:#222222}',
    });
    const graph = createStandaloneSceneGraph();
    const F = createNode('frame', {
      fills: { fills: [solid(1, 0, 0), solid(0, 0, 1)] },
      behavior: { entries: [hover] },
    });
    graph.addNode(F);
    const child = createNode('rect', { fills: { fills: [solid(0, 1, 0)] } });
    graph.addNode(child, F.id);
    const { html } = ok(serializeNodesToHtml(graph, [F.id]));
    expect(html).toContain(
      `[data-crystal-id="${F.id}"]>.crystal-body{&:hover{--crystal-fill:#222222}}`,
    );
    expect(html).toContain('background:rgba(255,0,0,1);');
    expect(html).toContain('background:var(--crystal-fill,rgba(0,0,255,1));');
    expect(html).toContain('background:var(--crystal-fill,rgba(0,255,0,1));');
    // Every node resets both variables, so one set on a body reaches only
    // that node's own paint and glyphs, never a descendant's.
    expect(html).toContain(
      '.crystal-node{position:absolute;left:0;top:0;transform-origin:0 0;--crystal-fill:initial;--crystal-text-color:initial}',
    );
    expect(html).toContain('color:var(--crystal-text-color,#000)');
  });

  it('leaves a vector shape fill to its SVG paint', () => {
    const graph = createStandaloneSceneGraph();
    const E = createNode('ellipse', { fills: { fills: [solid(1, 0, 0)] } });
    graph.addNode(E);
    const { html } = ok(serializeNodesToHtml(graph, [E.id]));
    expect(html.slice(html.indexOf('<main'))).not.toContain('--crystal-fill');
  });
});
