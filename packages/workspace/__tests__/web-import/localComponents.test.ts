// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { validateSourceIR } from '@repo/engine/import';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import type { BaseNode } from '@repo/engine/nodes';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';

const bounds = { x: 0, y: 0, width: 300, height: 100 };
const controlWarning =
  'Control handlers and alternate UI states were not captured';

function carousel(left = 300, loop = true) {
  return WebImportLayerTreeSchema.parse({
    root: {
      kind: 'frame',
      name: 'page',
      rect: { ...bounds, height: 1800 },
      children: [
        {
          kind: 'frame',
          name: 'carousel',
          rect: bounds,
          clipsContent: true,
          interaction: {
            sourceKey: 1,
            scrollContainer: {
              left,
              top: 0,
              width: 900,
              height: 100,
              initialIndex: 1,
              loop,
              stops: [0, 300, 600].map((value) => ({
                left: left < 0 ? -value : value,
                top: 0,
              })),
              controls: [
                { sourceKey: 10, action: 'previous' },
                { sourceKey: 11, action: 'next' },
                { sourceKey: 12, action: 'select', index: 2 },
              ],
              selectionStyles: [
                {
                  sourceKey: 12,
                  states: [
                    { index: 0, opacity: 0.3 },
                    { index: 1, opacity: 0.3 },
                    {
                      index: 2,
                      opacity: 1,
                      backgroundColor: { r: 1, g: 0, b: 0, a: 1 },
                    },
                  ],
                },
              ],
            },
          },
          children: [0, 1, 2].map((index) => ({
            kind: 'rect',
            name: `slide ${index}`,
            rect: {
              ...bounds,
              x: (left < 0 ? -index * 300 : index * 300) - left,
            },
            interaction: { sourceKey: index + 2 },
          })),
        },
        ...['previous', 'next', 'dot'].map((name, index) => ({
          kind: 'rect',
          name,
          rect: { ...bounds, y: 120, width: 20, height: 20 },
          fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }],
          interaction: {
            sourceKey: index + 10,
            opaqueControl: true,
            unsupported: [controlWarning],
          },
        })),
        {
          kind: 'rect',
          name: 'unrelated control',
          rect: { ...bounds, y: 300 },
          interaction: {
            sourceKey: 20,
            opaqueControl: true,
            unsupported: [controlWarning],
          },
        },
      ],
    },
  });
}

it('imports no behaviors: scroll areas, scenes and their controls stay plain layers', async () => {
  for (const captured of [carousel(), pinnedScene()]) {
    const ir = await convertWebLayersToSourceIR(captured, {
      inferAutoLayout: false,
    });
    expect(
      ir.pages[0]!.nodes.filter((node) => node.components.behavior),
    ).toEqual([]);
  }
});

function pinnedScene() {
  return WebImportLayerTreeSchema.parse({
    root: {
      kind: 'frame',
      name: 'page',
      rect: { ...bounds, width: 900, height: 4000 },
      children: [
        {
          kind: 'frame',
          name: 'story',
          rect: { ...bounds, y: 800, height: 500 },
          interaction: {
            sourceKey: 100,
            scrollScene: {
              start: 780,
              activeEnd: 1980,
              end: 2600,
              top: 20,
              initialIndex: 0,
              states: [
                { sourceKey: 101, from: 0 },
                { sourceKey: 201, from: 1100 },
                { sourceKey: 301, from: 1600 },
              ],
              controls: [
                { sourceKey: 110, action: 'next' },
                { sourceKey: 210, action: 'previous' },
                { sourceKey: 310, action: 'exit' },
              ],
            },
          },
          children: [101, 201, 301].map((sourceKey, index) => ({
            kind: 'frame',
            name: `scene ${index + 1}`,
            rect: { ...bounds, height: 500 },
            interaction: { sourceKey },
            children: [
              {
                kind: 'frame',
                name: `content ${index + 1}`,
                rect: bounds,
                interaction: { sourceKey: sourceKey + 1, originSourceKey: 999 },
                children: [
                  { kind: 'rect', name: `nested ${index + 1}`, rect: bounds },
                ],
              },
              {
                kind: 'rect',
                name: `control ${index + 1}`,
                rect: { ...bounds, y: 400 },
                interaction: {
                  sourceKey: sourceKey + 9,
                  opaqueControl: true,
                  unsupported: [controlWarning],
                },
              },
            ],
          })),
        },
        { kind: 'rect', name: 'continuation', rect: { ...bounds, y: 3000 } },
      ],
    },
  });
}

const named = (nodes: readonly BaseNode[], name: string) =>
  nodes.find((node) => node.name === name)!;

it('lowers a pinned owner to one editable instance of its screens, beside the page and level with it', async () => {
  const ir = await convertWebLayersToSourceIR(pinnedScene(), {
    inferAutoLayout: false,
  });
  const page = ir.pages[0]!;
  const root = named(page.nodes, 'page');
  const owner = named(page.nodes, 'story');
  expect(owner.components.instance?.interactiveVariants).toBeUndefined();
  const family = page.nodes.find(
    (node) => node.id === owner.components.instance!.componentSetId,
  )!;
  const variants = page.nodes.filter((node) => node.parentId === family.id);
  expect(family.parentId).toBeNull();
  expect(family.components.componentSet).toMatchObject({
    variantAxes: [],
    defaultVariantId: variants[0]!.id,
  });
  // Beside the page; its screens level with the scene, inside the set's inset.
  expect(family.components.transform).toMatchObject({
    x: 1060,
    y: 780,
    width: 1100,
    height: 540,
  });
  expect(variants.map((node) => node.components.transform)).toMatchObject([
    { x: 20, y: 20 },
    { x: 400, y: 20 },
    { x: 780, y: 20 },
  ]);
  expect(variants).toHaveLength(3);
  expect(variants.every((node) => node.components.componentVariant)).toBe(true);
  expect(page.rootIds).toEqual([root.id]);
  // The 1200 px the scene stayed pinned for are gone from the page.
  expect(owner.components.transform).toMatchObject({ y: 800, height: 500 });
  expect(named(page.nodes, 'continuation').components.transform.y).toBe(1800);
  expect(root.components.transform).toMatchObject({ width: 900, height: 2800 });
  expect(page.nodes.filter((node) => node.parentId === owner.id)).toEqual([]);
  const contents = page.nodes.filter((node) => node.name.startsWith('content'));
  expect(
    new Set(contents.map((node) => node.components.componentLayer?.id)).size,
  ).toBe(1);
  expect(contents[0]!.components.componentLayer?.id).toBeDefined();
  expect(validateSourceIR(ir)).toEqual({ ok: true });
  const graph = createStandaloneSceneGraph();
  page.nodes.forEach((node) => graph.addNode(node, node.parentId));
  const exported = serializeNodesToHtml(graph, [root.id], {
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    behavior: { host: 'standalone' },
  });
  expect(exported.ok).toBe(true);
  if (!exported.ok) throw new Error(exported.error.kind);
  // The preview shows the first screen only.
  expect(exported.html).toContain('nested 1');
  expect(exported.html).not.toContain('nested 2');
});

/** The scene in a track inside a section, with siblings at every level. */
function nestedScene(
  extra: Record<string, unknown>[] = [],
  backgroundChildren: Record<string, unknown>[] = [],
) {
  const captured = pinnedScene();
  if (captured.root.kind !== 'frame') throw new Error('fixture');
  const story = captured.root.children[0]!;
  story.rect = { ...story.rect, y: 100 };
  captured.root.children = [
    {
      kind: 'frame',
      name: 'section',
      rect: { ...bounds, width: 900, y: 600, height: 2000 },
      children: [
        { kind: 'rect', name: 'heading', rect: { ...bounds, y: 0 } },
        {
          kind: 'frame',
          name: 'track',
          rect: { ...bounds, width: 900, y: 100, height: 1800 },
          children: [story, ...extra],
        },
        { kind: 'rect', name: 'section footer', rect: { ...bounds, y: 1900 } },
        {
          kind: 'frame',
          name: 'section background',
          rect: { ...bounds, width: 900, y: 0, height: 2000 },
          children: backgroundChildren,
        },
      ],
    },
    { kind: 'rect', name: 'continuation', rect: { ...bounds, y: 2600 } },
  ] as typeof captured.root.children;
  return WebImportLayerTreeSchema.parse(captured);
}

it('takes the pinned distance out at every level up to the page', async () => {
  const ir = await convertWebLayersToSourceIR(nestedScene(), {
    inferAutoLayout: false,
  });
  const nodes = ir.pages[0]!.nodes;
  const box = (name: string) => named(nodes, name).components.transform;
  expect(box('story')).toMatchObject({ y: 100, height: 500 });
  expect(box('track').height).toBe(600);
  expect(box('heading').y).toBe(0);
  expect(box('section footer').y).toBe(700);
  // A plain frame spanning the band is shortened with it.
  expect(box('section background').height).toBe(800);
  expect(box('section').height).toBe(800);
  expect(box('continuation').y).toBe(1400);
  expect(box('page').height).toBe(2800);
  expect(
    ir.warnings.filter((w) => w.reason.includes('Scroll distance')),
  ).toEqual([]);
});

it('lets what paints nothing in the pinned distance move with it', async () => {
  const ir = await convertWebLayersToSourceIR(
    nestedScene([
      // An empty, 1 px element at the bottom (a route announcer).
      {
        kind: 'frame',
        name: 'announcer',
        rect: { ...bounds, y: 1799, height: 1 },
        children: [],
      },
    ]),
    { inferAutoLayout: false },
  );
  const nodes = ir.pages[0]!.nodes;
  expect(named(nodes, 'track').components.transform.height).toBe(600);
  expect(named(nodes, 'announcer').components.transform.y).toBe(600);
  expect(named(nodes, 'continuation').components.transform.y).toBe(1400);
});

it('keeps the page as captured when content sits in the pinned distance', async () => {
  const ir = await convertWebLayersToSourceIR(
    nestedScene([
      { kind: 'rect', name: 'scrolls over', rect: { ...bounds, y: 900 } },
    ]),
    { inferAutoLayout: false },
  );
  const nodes = ir.pages[0]!.nodes;
  expect(named(nodes, 'track').components.transform.height).toBe(1800);
  expect(named(nodes, 'continuation').components.transform.y).toBe(2600);
  expect(
    ir.warnings.some((w) => w.reason.includes('Scroll distance kept')),
  ).toBe(true);
  // Its screens still stand level with it.
  const story = named(nodes, 'story');
  const family = nodes.find(
    (node) => node.id === story.components.instance!.componentSetId,
  )!;
  expect(family.components.transform.y).toBe(780);
});

it('moves what a shortened frame spanning the distance holds below it', async () => {
  const ir = await convertWebLayersToSourceIR(
    nestedScene(
      [],
      [
        { kind: 'rect', name: 'background top', rect: { ...bounds, y: 50 } },
        { kind: 'rect', name: 'background note', rect: { ...bounds, y: 1950 } },
        {
          kind: 'frame',
          name: 'background wrapper',
          rect: { ...bounds, width: 900, y: 600, height: 1350 },
          children: [
            {
              kind: 'rect',
              name: 'wrapper note',
              rect: { ...bounds, y: 1310, height: 40 },
            },
          ],
        },
      ],
    ),
    { inferAutoLayout: false },
  );
  const nodes = ir.pages[0]!.nodes;
  const box = (name: string) => named(nodes, name).components.transform;
  expect(box('section background').height).toBe(800);
  expect(box('background top').y).toBe(50);
  expect(box('background note').y).toBe(750);
  // A frame nested in it spans the distance too, and is shortened in turn.
  expect(box('background wrapper').height).toBe(150);
  expect(box('wrapper note').y).toBe(110);
  expect(
    ir.warnings.filter((w) => w.reason.includes('Scroll distance')),
  ).toEqual([]);
});

it('keeps the page as captured when a frame spanning the distance paints inside it', async () => {
  const ir = await convertWebLayersToSourceIR(
    nestedScene(
      [],
      [{ kind: 'rect', name: 'painted in band', rect: { ...bounds, y: 1000 } }],
    ),
    { inferAutoLayout: false },
  );
  const nodes = ir.pages[0]!.nodes;
  const box = (name: string) => named(nodes, name).components.transform;
  expect(box('track').height).toBe(1800);
  expect(box('section background').height).toBe(2000);
  expect(box('painted in band').y).toBe(1000);
  expect(box('continuation').y).toBe(2600);
  expect(
    ir.warnings.some((w) => w.reason.includes('Scroll distance kept')),
  ).toBe(true);
});

it('stacks the sets of scenes close together so they never overlap', async () => {
  const captured = pinnedScene();
  if (captured.root.kind !== 'frame') throw new Error('fixture');
  const second = structuredClone(captured.root.children[0]!);
  second.name = 'second story';
  second.rect = { ...second.rect, y: 3100 };
  const shift = (node: {
    interaction?: { sourceKey?: number; originSourceKey?: number };
    children?: unknown[];
  }) => {
    if (node.interaction?.sourceKey !== undefined)
      node.interaction.sourceKey += 1000;
    for (const child of (node.children ?? []) as (typeof node)[]) shift(child);
  };
  shift(second as never);
  const scene = second.interaction!.scrollScene!;
  for (const state of scene.states) state.sourceKey += 1000;
  for (const control of scene.controls) control.sourceKey += 1000;
  Object.assign(scene, { start: 3080, activeEnd: 3180, end: 3700 });
  captured.root.children.push(second);
  captured.root.rect = { ...captured.root.rect, height: 4200 };
  const ir = await convertWebLayersToSourceIR(
    WebImportLayerTreeSchema.parse(captured),
    { inferAutoLayout: false },
  );
  const nodes = ir.pages[0]!.nodes;
  const setOf = (name: string) =>
    nodes.find(
      (node) =>
        node.id === named(nodes, name).components.instance!.componentSetId,
    )!.components.transform;
  const first = setOf('story');
  const next = setOf('second story');
  expect(first.y).toBe(780);
  // Its scene moved up to 1900; its set stands level with it, inset above,
  // unless the first set (and the gap after it) reaches further.
  expect(named(nodes, 'second story').components.transform.y).toBe(1900);
  expect(next.y).toBe(Math.max(1900 - 20, first.y + first.height + 160));
});

it('writes each set as its auto-fit leaves it, in whole pixels', async () => {
  const captured = pinnedScene();
  if (captured.root.kind !== 'frame') throw new Error('fixture');
  const story = captured.root.children[0]!;
  if (story.kind !== 'frame') throw new Error('fixture');
  story.children.forEach((screen, index) => {
    screen.rect = { ...screen.rect, width: 300.4, height: 500.3 + index };
  });
  const ir = await convertWebLayersToSourceIR(captured);
  const nodes = ir.pages[0]!.nodes;
  const family = nodes.find(
    (node) =>
      node.id === named(nodes, 'story').components.instance!.componentSetId,
  )!;
  const variants = nodes.filter((node) => node.parentId === family.id);
  // Stored sizes are what a write would round them to, so the fit that
  // follows (20 around the union of the variants) changes nothing.
  expect(variants.map((node) => node.components.transform)).toMatchObject([
    { x: 20, y: 20, width: 300, height: 500 },
    { x: 400, y: 20, width: 300, height: 501 },
    { x: 780, y: 20, width: 300, height: 502 },
  ]);
  expect(family.components.transform).toMatchObject({
    x: 1060,
    y: 780,
    width: 1100,
    height: 542,
  });
});

it('a set of one screen hugs it', async () => {
  const captured = pinnedScene();
  if (captured.root.kind !== 'frame') throw new Error('fixture');
  const story = captured.root.children[0]!;
  if (story.kind !== 'frame' || !story.interaction?.scrollScene)
    throw new Error('fixture');
  story.children = story.children.slice(0, 1);
  story.interaction.scrollScene.states =
    story.interaction.scrollScene.states.slice(0, 1);
  const ir = await convertWebLayersToSourceIR(captured, {
    inferAutoLayout: false,
  });
  const nodes = ir.pages[0]!.nodes;
  const family = nodes.find(
    (node) =>
      node.id === named(nodes, 'story').components.instance!.componentSetId,
  )!;
  const [variant] = nodes.filter((node) => node.parentId === family.id);
  expect(variant!.components.transform).toMatchObject({ x: 0, y: 0 });
  expect(family.components.transform).toMatchObject({
    x: 1060,
    y: 800,
    width: 300,
    height: 500,
  });
});

it('gives each scene screen painting no background the one it shows on the page', async () => {
  const dark = { type: 'solid', color: { r: 0.1, g: 0.1, b: 0.2, a: 1 } };
  const red = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } };
  const backgroundsOf = async (
    edit: (root: ReturnType<typeof pinnedScene>['root']) => void,
  ) => {
    const captured = pinnedScene();
    edit(captured.root);
    const ir = await convertWebLayersToSourceIR(captured, {
      inferAutoLayout: false,
    });
    const nodes = ir.pages[0]!.nodes;
    const family = nodes.find(
      (node) =>
        node.id === named(nodes, 'story').components.instance!.componentSetId,
    )!;
    return {
      family,
      screens: nodes
        .filter((node) => node.parentId === family.id)
        .map((node) =>
          (node.components.fills?.fills ?? []).map((fill) => fill.paint),
        ),
    };
  };
  const story = (root: ReturnType<typeof pinnedScene>['root']) =>
    (
      root as {
        children: {
          name: string;
          fills?: unknown[];
          children?: { fills?: unknown[] }[];
        }[];
      }
    ).children.find((node) => node.name === 'story')!;

  const fromPage = await backgroundsOf((root) => {
    (root as { fills?: unknown[] }).fills = [dark];
  });
  for (const paints of fromPage.screens)
    expect(paints).toMatchObject([{ type: 'solid', color: dark.color }]);
  expect(fromPage.family.components.fills).toEqual({ fills: [] });

  const fromOwner = await backgroundsOf((root) => {
    story(root).fills = [red];
    story(root).children![1]!.fills = [dark];
  });
  expect(fromOwner.screens[0]).toMatchObject([{ color: red.color }]);
  expect(fromOwner.screens[1]).toMatchObject([{ color: dark.color }]);
});
