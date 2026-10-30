// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';

const documentUrl = 'https://example.test/page?view=full';
const rect = { x: 0, y: 0, width: 300, height: 40 };

function tree(href: string, targetId = 'target') {
  return WebImportLayerTreeSchema.parse({
    root: {
      kind: 'frame',
      name: 'page',
      rect: { ...rect, height: 2000 },
      children: [
        {
          kind: 'rect',
          name: 'link',
          rect,
          interaction: { sourceKey: 1, href, documentUrl },
        },
        {
          kind: 'rect',
          name: 'target',
          rect: { ...rect, y: 1000 },
          interaction: { sourceKey: 2, domId: targetId },
        },
      ],
    },
  });
}

it.each([
  ['https://other.test/page#target', 'External or cross-page'],
  ['https://example.test/other#target', 'External or cross-page'],
  ['https://example.test/page?view=other#target', 'External or cross-page'],
  ['javascript:alert(1)', 'Unsafe or unsupported'],
  ['data:text/html,<script>alert(1)</script>', 'Unsafe or unsupported'],
  ['mailto:hello@example.test', 'Unsafe or unsupported'],
  ['not a URL', 'Malformed or unsafe'],
  [documentUrl, 'without a fragment'],
  [`${documentUrl}#missing`, 'target was not captured'],
  [`${documentUrl}#%FF`, 'Malformed or unsafe'],
])('keeps %s inert and reports its imported node', async (href, message) => {
  const ir = await convertWebLayersToSourceIR(tree(href));
  const link = ir.pages[0]!.nodes.find((node) => node.name === 'link')!;
  expect(link.components.behavior).toBeUndefined();
  expect(ir.warnings).toContainEqual({
    nodeId: link.id,
    feature: 'Interaction',
    reason: expect.stringContaining(message),
  });
});

it('resolves encoded IDs and duplicate targets by capture order after painter reordering', async () => {
  const captured = tree(`${documentUrl}#price%20list`, 'price list');
  if (captured.root.kind !== 'frame') throw new Error('fixture root');
  captured.root.children.unshift({
    ...captured.root.children[1]!,
    name: 'later duplicate in front of painter list',
    interaction: { domId: 'price list', sourceKey: 30 },
  });
  const ir = await convertWebLayersToSourceIR(captured);
  const nodes = ir.pages[0]!.nodes;
  const link = nodes.find((node) => node.name === 'link')!;
  const target = nodes.find((node) => node.name === 'target')!;
  expect(link.components.behavior?.entries[0]?.nodeRefs).toEqual({
    target: target.id,
  });
  expect(link.components.behavior?.entries[0]?.js).toContain(
    'crystal.el(crystal.refs.target)',
  );
});

it('does not replay pinning on unfolded scene copies with intermediate clipping', async () => {
  const captured = WebImportLayerTreeSchema.parse({
    root: {
      kind: 'frame',
      name: 'page',
      rect: { ...rect, height: 2000 },
      clipsContent: true,
      children: [
        {
          kind: 'frame',
          name: 'unfolded scene',
          rect: { ...rect, height: 600 },
          clipsContent: true,
          children: [
            {
              kind: 'rect',
              name: 'header',
              rect,
              interaction: {
                sourceKey: 1,
                position: { kind: 'fixed', top: 0 },
              },
            },
          ],
        },
      ],
    },
  });
  const ir = await convertWebLayersToSourceIR(captured);
  const header = ir.pages[0]!.nodes.find((node) => node.name === 'header')!;
  expect(header.components.behavior).toBeUndefined();
  expect(ir.warnings).toContainEqual({
    nodeId: header.id,
    feature: 'Interaction',
    reason: expect.stringContaining('unfolded content'),
  });
});

it('preserves a plain anchor when an unrelated source position has a limitation', async () => {
  const captured = tree(`${documentUrl}#target`);
  if (captured.root.kind !== 'frame') throw new Error('fixture root');
  captured.root.children[0]!.interaction!.unsupported = [
    'Complex fixed positioning kept at its captured position',
  ];
  const ir = await convertWebLayersToSourceIR(captured);
  const link = ir.pages[0]!.nodes.find((node) => node.name === 'link')!;
  expect(link.components.behavior?.entries).toHaveLength(1);
  expect(ir.warnings).toContainEqual(
    expect.objectContaining({ nodeId: link.id, feature: 'Interaction' }),
  );
});

it.each(['click', 'keydown'])(
  'scrolls the document without touching clipped ancestors on %s and restores its listeners',
  async (type) => {
    const ir = await convertWebLayersToSourceIR(tree(`${documentUrl}#target`));
    const link = ir.pages[0]!.nodes.find((node) => node.name === 'link')!;
    const target = ir.pages[0]!.nodes.find((node) => node.name === 'target')!;
    const attributes = new Map([
      ['role', 'button'],
      ['tabindex', '5'],
    ]);
    const element = Object.assign(new EventTarget(), {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) =>
        attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    });
    const scrollIntoView = vi.fn();
    const scrollTo = vi.fn();
    const resolve = vi.fn((id: string) =>
      id === target.id
        ? { getBoundingClientRect: () => ({ top: 650 }), scrollIntoView }
        : null,
    );
    const cleanup = new Function(
      'crystal',
      'el',
      'window',
      link.components.behavior!.entries[0]!.js!,
    )({ el: resolve, refs: { target: target.id } }, element, {
      scrollY: 200,
      scrollTo,
    });
    const activate = () =>
      element.dispatchEvent(
        Object.assign(new Event(type, { cancelable: true }), {
          button: 0,
          key: 'Enter',
          repeat: false,
        }),
      );

    expect(activate()).toBe(false);
    expect(resolve).toHaveBeenCalledWith(target.id);
    expect(scrollTo).toHaveBeenCalledWith({ top: 850, behavior: 'auto' });
    expect(scrollIntoView).not.toHaveBeenCalled();
    cleanup();
    expect([...attributes]).toEqual([
      ['role', 'button'],
      ['tabindex', '5'],
    ]);
    expect(activate()).toBe(true);
    expect(scrollTo).toHaveBeenCalledTimes(1);
  },
);

it('keeps a bottom-fixed overlay at its viewport inset while scrolling and resizing', async () => {
  const captured = WebImportLayerTreeSchema.parse({
    root: {
      kind: 'frame',
      name: 'page',
      rect: { ...rect, height: 2000 },
      children: [
        {
          kind: 'rect',
          name: 'cookie overlay',
          rect: { ...rect, y: 650, height: 150 },
          interaction: {
            sourceKey: 1,
            position: { kind: 'fixed', top: 650, bottom: 100 },
          },
        },
      ],
    },
  });
  const ir = await convertWebLayersToSourceIR(captured, {
    inferAutoLayout: false,
  });
  const overlay = ir.pages[0]!.nodes.find(
    (node) => node.name === 'cookie overlay',
  )!;
  const win = Object.assign(new EventTarget(), {
    scrollY: 500,
    innerHeight: 900,
  });
  const placement = document.createElement('div');
  placement.style.height = '150px';
  placement.style.minHeight = '10px';
  placement.getBoundingClientRect = () =>
    ({ top: 650 - win.scrollY, height: 150 }) as DOMRect;
  const element = document.createElement('div');
  element.style.translate = '2px 3px';
  element.style.position = 'absolute';
  placement.append(element);
  const js = overlay.components.behavior!.entries.find(
    (entry) => entry.title === 'Imported fixed header',
  )!.js!;
  const cleanup = new Function('el', 'crystal', 'window', 'ResizeObserver', js)(
    element,
    {},
    win,
    undefined,
  );
  expect(element.style.marginTop).toBe('0px');
  expect(element.style.translate).toBe('2px 3px');
  win.innerHeight = 1100;
  win.dispatchEvent(new Event('resize'));
  expect(element.style.marginTop).toBe('200px');
  win.scrollY = 1000;
  win.dispatchEvent(new Event('scroll'));
  expect(element.style.marginTop).toBe('200px');
  cleanup();
  expect(element.style.translate).toBe('2px 3px');
  expect(element.style.position).toBe('absolute');
  expect(element.style.marginTop).toBe('');
  expect(placement.style.minHeight).toBe('10px');
});
