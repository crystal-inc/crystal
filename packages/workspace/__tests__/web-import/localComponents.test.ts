// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { validateSourceIR } from '@repo/engine/import';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import { MAX_BEHAVIOR_CODE_BYTES } from '@repo/engine/nodes';
import { prepareDuplicateForest } from '@repo/engine/operations';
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

afterEach(() => {
  document.body.innerHTML = '';
});

it('keeps a full set of observed selection endpoints within existing native behavior limits', async () => {
  const captured = carousel();
  if (captured.root.kind !== 'frame') throw new Error('fixture');
  const owner = captured.root.children[0]!;
  const data = owner.interaction!.scrollContainer!;
  data.stops = Array.from({ length: 24 }, (_, index) => ({
    left: index * 300,
    top: 0,
  }));
  data.selectionStyles = Array.from({ length: 24 }, (_, index) => ({
    sourceKey: index + 100,
    states: Array.from({ length: 24 }, (_, selected) => ({
      index: selected,
      opacity: index === selected ? 1 : 0.7,
      backgroundColor: {
        r: index / 24,
        g: selected / 24,
        b: 0.3333333333333333,
        a: 1,
      },
    })),
  }));
  captured.root.children.push(
    ...data.selectionStyles.map((style) => ({
      kind: 'rect' as const,
      name: `endpoint ${style.sourceKey}`,
      rect: bounds,
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      interaction: { sourceKey: style.sourceKey },
    })),
  );
  const ir = await convertWebLayersToSourceIR(captured, {
    inferAutoLayout: false,
  });
  for (const node of ir.pages[0]!.nodes)
    for (const entry of node.components.behavior?.entries ?? [])
      expect(
        new TextEncoder().encode(entry.js ?? '').byteLength,
      ).toBeLessThanOrEqual(MAX_BEHAVIOR_CODE_BYTES);
  const graph = createStandaloneSceneGraph();
  expect(() =>
    ir.pages[0]!.nodes.forEach((node) => graph.addNode(node, node.parentId)),
  ).not.toThrow();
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

it('lowers a pinned owner to one editable native instance with same-page component definitions', async () => {
  const captured = pinnedScene();
  if (
    captured.root.kind !== 'frame' ||
    captured.root.children[0]?.kind !== 'frame'
  )
    throw new Error('fixture');
  for (const variant of captured.root.children[0].children) {
    variant.interaction!.position = {
      kind: 'sticky',
      top: 20,
      containerSourceKey: 100,
    };
  }
  const ir = await convertWebLayersToSourceIR(captured, {
    inferAutoLayout: false,
  });
  const page = ir.pages[0]!;
  const root = page.nodes.find((node) => node.name === 'page')!;
  const owner = page.nodes.find((node) => node.name === 'story')!;
  expect(owner.components.instance).toMatchObject({
    interactiveVariants: true,
  });
  const family = page.nodes.find(
    (node) => node.id === owner.components.instance!.componentSetId,
  )!;
  const variants = page.nodes.filter((node) => node.parentId === family.id);
  expect(family.parentId).toBeNull();
  expect(family.components.componentSet).toMatchObject({
    variantAxes: [],
    defaultVariantId: variants[0]!.id,
  });
  expect(family.components.transform.x).toBe(1060);
  expect(variants).toHaveLength(3);
  expect(variants.every((node) => node.components.componentVariant)).toBe(true);
  expect(
    variants.every(
      (node) =>
        !node.components.behavior?.entries.some(
          (entry) => entry.title === 'Imported sticky header',
        ),
    ),
  ).toBe(true);
  expect(page.rootIds).toEqual([root.id]);
  expect(root.components.transform).toMatchObject({ width: 900, height: 4000 });
  expect(page.nodes.filter((node) => node.parentId === owner.id)).toEqual([]);
  const contents = page.nodes.filter((node) => node.name.startsWith('content'));
  expect(
    new Set(contents.map((node) => node.components.componentLayer?.id)).size,
  ).toBe(1);
  expect(contents[0]!.components.componentLayer?.id).toBeDefined();
  const nested = page.nodes.filter((node) => node.name.startsWith('nested'));
  expect(
    new Set(nested.map((node) => node.components.componentLayer?.id)).size,
  ).toBe(1);
  expect(nested[0]!.components.componentLayer?.id).toBeDefined();
  expect(validateSourceIR(ir)).toEqual({ ok: true });
  const graph = createStandaloneSceneGraph();
  page.nodes.forEach((node) => graph.addNode(node, node.parentId));
  const exported = serializeNodesToHtml(graph, [root.id], {
    scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    behavior: { host: 'standalone' },
  });
  expect(exported.ok).toBe(true);
  if (!exported.ok) throw new Error(exported.error.kind);
  expect(exported.html).toContain('nested 1');
  expect(exported.html).toContain('nested 2');
  expect(exported.html).toContain('nested 3');
  expect(
    ir.warnings.filter((warning) => warning.reason.includes(controlWarning)),
  ).toEqual([]);
});

it('reverses pinned variants and rebinds controls as each scene becomes active', async () => {
  const ir = await convertWebLayersToSourceIR(pinnedScene(), {
    inferAutoLayout: false,
  });
  const nodes = ir.pages[0]!.nodes;
  const owner = nodes.find((node) => node.name === 'story')!;
  const variants = nodes.filter(
    (node) => node.parentId === owner.components.instance!.componentSetId,
  );
  const controls = nodes
    .filter((node) => node.name.startsWith('control '))
    .map((node) => ({ id: node.id, element: document.createElement('div') }));
  const placement = document.createElement('div');
  placement.style.height = '500px';
  placement.setAttribute('data-crystal-id', 'duplicated-story-instance');
  const body = document.createElement('div');
  body.style.translate = '1px 2px';
  placement.append(body);
  document.body.append(
    placement,
    ...controls.map((control) => control.element),
  );
  const win = Object.assign(new EventTarget(), {
    scrollY: 0,
    scrollTo: vi.fn(({ top }: { top: number }) => {
      win.scrollY = top;
      win.dispatchEvent(new Event('scroll'));
    }),
  });
  placement.getBoundingClientRect = () =>
    ({ top: 1000 - win.scrollY, height: 500 }) as DOMRect;
  let active = 0;
  const sceneBehavior = owner.components.behavior!.entries.find(
    (entry) => entry.title === 'Imported scroll scene',
  )!;
  const crystal = {
    refs: sceneBehavior.nodeRefs!,
    el: vi.fn((id: string) =>
      controls[active]?.id === id ? controls[active]!.element : null,
    ),
    els: (id: string) =>
      controls[active]?.id === id ? [controls[active]!.element] : [],
    setVariant: vi.fn((_id: string, variantId: string) => {
      active = variants.findIndex((variant) => variant.id === variantId);
      return active >= 0;
    }),
  };
  const js = sceneBehavior.js!;
  const cleanup = new Function('el', 'crystal', 'window', 'ResizeObserver', js)(
    body,
    crystal,
    win,
    undefined,
  );
  expect(crystal.el.mock.results.map((result) => result.value)).not.toContain(
    null,
  );
  expect(crystal.setVariant).toHaveBeenLastCalledWith(
    'duplicated-story-instance',
    variants[0]!.id,
  );
  const scroll = (top: number) => {
    win.scrollY = top;
    win.dispatchEvent(new Event('scroll'));
  };
  scroll(1400);
  expect(active).toBe(1);
  expect(body.style.translate).toBe('1px 2px');
  controls[1]!.element.click();
  expect(win.scrollTo).toHaveBeenLastCalledWith({ top: 200, behavior: 'auto' });
  expect(active).toBe(0);
  controls[0]!.element.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true,
      bubbles: true,
    }),
  );
  expect(win.scrollTo).toHaveBeenLastCalledWith({
    top: 1300,
    behavior: 'auto',
  });
  expect(active).toBe(1);
  scroll(2200);
  expect(active).toBe(2);
  expect(body.style.translate).toBe('1px 2px');
  controls[2]!.element.click();
  expect(win.scrollTo).toHaveBeenLastCalledWith({
    top: 2800,
    behavior: 'auto',
  });
  scroll(3500);
  scroll(1400);
  expect(active).toBe(1);
  // An authored variant patch can replace the current transient presentation.
  active = 2;
  scroll(1400);
  expect(active).toBe(1);
  cleanup();
  expect(body.style.translate).toBe('1px 2px');
  expect(
    controls.every((control) => !control.element.hasAttribute('tabindex')),
  ).toBe(true);
  const calls = crystal.setVariant.mock.calls.length;
  scroll(2200);
  expect(crystal.setVariant).toHaveBeenCalledTimes(calls);
});

it('remaps every generated scene reference when the website and editable definitions are duplicated together', async () => {
  const ir = await convertWebLayersToSourceIR(pinnedScene(), {
    inferAutoLayout: false,
  });
  const page = ir.pages[0]!;
  const owner = page.nodes.find((node) => node.name === 'story')!;
  const behavior = owner.components.behavior!.entries.find(
    (entry) => entry.title === 'Imported scroll scene',
  )!;
  expect(behavior.nodeRefs?.variant0).toBe(
    owner.components.instance!.variantId,
  );
  expect(behavior.nodeRefs?.control0).toBe(
    page.nodes.find((node) => node.name === 'control 1')!.id,
  );
  const graph = createStandaloneSceneGraph();
  page.nodes.forEach((node) => graph.addNode(node, node.parentId));
  const originalIds = new Set(page.nodes.map((node) => node.id));
  const duplicate = prepareDuplicateForest(
    graph,
    page.nodes.filter((node) => node.parentId === null).map((node) => node.id),
  );
  if (!duplicate.ok) throw new Error(duplicate.error.kind);
  expect(duplicate.prepared.materialize(graph, new Map()).ok).toBe(true);
  const copied = [...graph.getAllNodes().values()].filter(
    (node) => !originalIds.has(node.id),
  );
  const copiedOwner = copied.find(
    (node) => node.components.instance?.interactiveVariants,
  )!;
  const copiedBehavior = copiedOwner.components.behavior!.entries.find(
    (entry) => entry.title === 'Imported scroll scene',
  )!;
  expect(copiedBehavior.js).toBe(behavior.js);
  expect(copiedBehavior.nodeRefs?.variant0).toBe(
    copiedOwner.components.instance!.variantId,
  );
  for (const target of Object.values(copiedBehavior.nodeRefs ?? {})) {
    expect(originalIds.has(target)).toBe(false);
    expect(copied.some((node) => node.id === target)).toBe(true);
  }
});

it.each([300, -300])(
  'reconstructs a local scrollport at measured offset %s and restores its DOM',
  async (left) => {
    const captured = carousel(left);
    if (captured.root.kind !== 'frame') throw new Error('fixture');
    captured.root.children[0]!.interaction!.scrollContainer!.width = 1200;
    const ir = await convertWebLayersToSourceIR(captured, {
      inferAutoLayout: false,
    });
    const nodes = ir.pages[0]!.nodes;
    const owner = nodes.find((node) => node.name === 'carousel')!;
    const body = document.createElement('div');
    const children = document.createElement('div');
    children.className = 'crystal-children';
    children.style.overflow = 'hidden';
    body.append(children);
    const placement = document.createElement('div');
    placement.className = 'crystal-node';
    placement.style.translate = '2px 3px';
    children.append(placement);
    const ownerPlacement = document.createElement('div');
    ownerPlacement.setAttribute('data-crystal-key', '["ordinary-instance",0]');
    ownerPlacement.append(body);
    document.body.append(ownerPlacement);
    const elements = new Map(
      nodes.map((node) => [node.id, document.createElement('div')]),
    );
    const previous = elements.get(
      nodes.find((node) => node.name === 'previous')!.id,
    )!;
    const next = elements.get(nodes.find((node) => node.name === 'next')!.id)!;
    const dot = elements.get(nodes.find((node) => node.name === 'dot')!.id)!;
    for (const [index, control] of [previous, next, dot].entries()) {
      const wrapper = document.createElement('div');
      wrapper.setAttribute(
        'data-crystal-key',
        JSON.stringify(['ordinary-instance', index + 1]),
      );
      wrapper.append(control);
      document.body.append(wrapper);
    }
    const otherNext = document.createElement('div');
    const otherWrapper = document.createElement('div');
    otherWrapper.setAttribute('data-crystal-key', '["another-instance",1]');
    otherWrapper.append(otherNext);
    document.body.prepend(otherWrapper);
    previous.setAttribute('role', 'link');
    const js = owner.components.behavior?.entries.find(
      (entry) => entry.title === 'Imported local scroll',
    )?.js;
    expect(js).toBeTypeOf('string');
    elements.set(owner.id, body);
    const api = {
      refs: owner.components.behavior!.entries.find(
        (entry) => entry.title === 'Imported local scroll',
      )!.nodeRefs!,
      el: (id: string) => elements.get(id) ?? null,
      els: (id: string) =>
        elements.has(id)
          ? [
              ...(id === nodes.find((node) => node.name === 'next')!.id
                ? [otherNext]
                : []),
              elements.get(id)!,
            ]
          : [],
    };
    const cleanup = new Function('el', 'crystal', js!)(body, api);
    const selectionEntry = nodes
      .find((node) => node.name === 'dot')!
      .components.behavior!.entries.find(
        (entry) => entry.title === 'Imported scroll selection',
      )!;
    const selectionCleanup = new Function(
      'el',
      'crystal',
      nodes
        .find((node) => node.name === 'dot')!
        .components.behavior!.entries.find(
          (entry) => entry.title === 'Imported scroll selection',
        )!.js!,
    )(dot, { ...api, refs: selectionEntry.nodeRefs! });
    expect(children.style.overflow).toBe('auto');
    expect(children.scrollLeft).toBe(left);
    expect(placement.style.translate).toBe(`${left}px 0px`);
    expect(children.lastElementChild?.getAttribute('style')).toContain(
      '1200px',
    );
    expect(dot.style.opacity).toBe('0.3');
    next.click();
    expect(children.scrollLeft).toBe(left < 0 ? -600 : 600);
    expect(dot.style.opacity).toBe('1');
    expect(dot.style.getPropertyValue('--crystal-fill')).toBe(
      'rgba(255,0,0,1)',
    );
    next.click();
    expect(children.scrollLeft).toBe(0);
    previous.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        cancelable: true,
        bubbles: true,
      }),
    );
    expect(children.scrollLeft).toBe(left < 0 ? -600 : 600);
    children.scrollLeft = left;
    children.dispatchEvent(new Event('scroll'));
    expect(dot.style.opacity).toBe('0.3');
    dot.click();
    expect(children.scrollLeft).toBe(left < 0 ? -600 : 600);
    children.scrollLeft = left < 0 ? -900 : 900;
    children.dispatchEvent(new Event('scroll'));
    expect(children.scrollLeft).toBe(0);
    const replacement = document.createElement('div');
    elements.set(nodes.find((node) => node.name === 'next')!.id, replacement);
    next.replaceWith(replacement);
    replacement.click();
    expect(children.scrollLeft).toBe(left < 0 ? -300 : 300);
    next.click();
    expect(children.scrollLeft).toBe(left < 0 ? -300 : 300);
    const added = document.createElement('div');
    added.className = 'crystal-node';
    added.style.translate = '7px';
    children.insertBefore(added, children.lastElementChild);
    await Promise.resolve();
    expect(added.style.translate).toBe(`${left}px 0px`);
    added.remove();
    await Promise.resolve();
    expect(added.style.translate).toBe('7px');
    expect(
      ir.warnings
        .filter((warning) => warning.reason.includes(controlWarning))
        .map((warning) => warning.nodeId),
    ).toEqual([nodes.find((node) => node.name === 'unrelated control')!.id]);
    selectionCleanup();
    cleanup();
    expect(children.style.overflow).toBe('hidden');
    expect(placement.style.translate).toBe('2px 3px');
    expect(children.children).toHaveLength(1);
    expect(previous.getAttribute('role')).toBe('link');
    expect(previous.hasAttribute('tabindex')).toBe(false);
    expect(dot.style.opacity).toBe('');
    next.click();
    expect(children.scrollLeft).toBe(0);
  },
);
