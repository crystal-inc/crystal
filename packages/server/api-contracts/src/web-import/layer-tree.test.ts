import { describe, expect, it } from 'vitest';
import { WebImportLayerTreeSchema } from './layer-tree';

describe('WebImportLayerTreeSchema', () => {
  it('retains bounded local scroll and pinned scene facts without adding document bands', () => {
    const interaction = {
      sourceKey: 1,
      originSourceKey: 1,
      position: { kind: 'fixed', top: 450, bottom: 24 },
      scrollContainer: {
        left: 400,
        top: 0,
        width: 1200,
        height: 200,
        initialIndex: 1,
        loop: true,
        stops: [
          { left: 0, top: 0 },
          { left: 400, top: 0 },
        ],
        controls: [{ sourceKey: 3, action: 'next' }],
        selectionStyles: [
          { sourceKey: 4, states: [{ index: 1, opacity: 0.5 }] },
        ],
      },
      scrollScene: {
        start: 0,
        end: 2400,
        activeEnd: 1800,
        top: -10,
        initialIndex: 0,
        states: [
          { sourceKey: 9, from: 0 },
          { sourceKey: 10, from: 1 },
        ],
        controls: [{ sourceKey: 11, action: 'select', index: 1 }],
      },
    };
    const parsed = WebImportLayerTreeSchema.parse({
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 800, height: 2400 },
        interaction,
        children: [],
      },
    });
    expect(parsed.root.interaction).toEqual(interaction);
  });

  it.each([
    { left: Infinity },
    { height: -1 },
    { initialIndex: -1 },
    { stops: Array.from({ length: 25 }, () => ({ left: 0, top: 0 })) },
    { controls: [{ sourceKey: 2, action: 'submit' }] },
    { initialIndex: 1 },
    { controls: [{ sourceKey: 2, action: 'select', index: 1 }] },
    { selectionStyles: [{ sourceKey: 2, states: [{ index: 1, opacity: 1 }] }] },
  ])('rejects invalid local scroll facts: %j', (patch) => {
    expect(
      WebImportLayerTreeSchema.safeParse({
        root: {
          kind: 'frame',
          name: 'page',
          rect: { x: 0, y: 0, width: 800, height: 2400 },
          interaction: {
            scrollContainer: {
              left: 0,
              top: 0,
              width: 800,
              height: 200,
              initialIndex: 0,
              loop: false,
              stops: [{ left: 0, top: 0 }],
              controls: [],
              ...patch,
            },
          },
        },
      }).success,
    ).toBe(false);
  });
  it('accepts a minimal frame with a text child', () => {
    const tree = {
      root: {
        kind: 'frame',
        name: 'Body',
        rect: { x: 0, y: 0, width: 1440, height: 800 },
        fills: [{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }],
        children: [
          {
            kind: 'text',
            name: 'h1',
            rect: { x: 0, y: 0, width: 200, height: 40 },
            text: {
              characters: 'Hello',
              fontSize: 32,
              fontFamily: 'Inter',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
          },
        ],
      },
      assets: [],
    };
    expect(() => WebImportLayerTreeSchema.parse(tree)).not.toThrow();
  });

  it('accepts every node kind (guards schema drift)', () => {
    const base = { name: 'n', rect: { x: 0, y: 0, width: 10, height: 10 } };
    const roots = [
      { ...base, kind: 'rect' },
      { ...base, kind: 'ellipse' },
      { ...base, kind: 'image', assetId: 'a1' },
      { ...base, kind: 'svg', svg: '<svg/>' },
      { ...base, kind: 'frame', children: [] },
    ];
    for (const root of roots) {
      expect(() =>
        WebImportLayerTreeSchema.parse({ root, assets: [] }),
      ).not.toThrow();
    }
  });

  it('rejects an unknown node kind', () => {
    const bad = {
      root: {
        kind: 'wormhole',
        name: 'x',
        rect: { x: 0, y: 0, width: 1, height: 1 },
      },
      assets: [],
    };
    expect(() => WebImportLayerTreeSchema.parse(bad)).toThrow();
  });

  it.each([
    { domId: 'x'.repeat(1025) },
    { href: 'x'.repeat(8193) },
    { sourceKey: -1 },
    { unsupported: Array(9).fill('unsupported') },
    { position: { kind: 'fixed', top: -1 } },
    { position: { kind: 'fixed', top: 0, bottom: -1 } },
    { position: { kind: 'sticky', top: Infinity } },
    {
      states: Array.from({ length: 8 }, () => ({
        hover: true,
        active: false,
        focusVisible: false,
        opacity: 0.5,
      })),
    },
  ])(
    'rejects interaction metadata outside its transport budget: %j',
    (interaction) => {
      expect(
        WebImportLayerTreeSchema.safeParse({
          root: {
            kind: 'rect',
            name: 'Link',
            rect: { x: 0, y: 0, width: 20, height: 20 },
            interaction,
          },
        }).success,
      ).toBe(false);
    },
  );
});
