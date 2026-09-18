/// <reference types="@figma/plugin-typings" />
import { describe, it, expect, vi } from 'vitest';
import { createFigmaBackend } from '../../../src/backends/figma';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { nodeId, type Operation } from '../../../src/ir/operation';
import {
  solid,
  linearGradient,
  radialGradient,
  imageFill,
} from '../../../src/paint';
import { stroke } from '../../../src/stroke';
import { effect } from '../../../src/effect';
import { Unavailable } from '../../../src/errors';
import { createFakeFigma, type FakeNode } from './_fakeFigma';
import { flexChildLayout, flexLayout } from '../../../src/flexLayout';
import {
  colorVariable,
  numberVariable,
  variableRef,
  variableSetRef,
} from '../../../src/variable';

const rectsOf = (page: { children: FakeNode[] }) =>
  page.children.filter((c) => c.type === 'RECTANGLE');

describe('createFigmaBackend — op stream → figma.*', () => {
  it('writes private and shared plugin data through distinct native methods', async () => {
    const fake = createFakeFigma();
    const node = fake.makeNode('RECTANGLE');
    await createFigmaBackend(fake.figma).commit('plugin data', [
      {
        kind: 'set-private-plugin-data',
        ref: nodeId(node.id),
        key: 'state',
        value: 'private',
      },
      {
        kind: 'set-shared-plugin-data',
        ref: nodeId(node.id),
        namespace: 'com.example',
        key: 'state',
        value: 'shared',
      },
    ]);
    expect(node.getPluginData?.('state')).toBe('private');
    expect(node.getSharedPluginData?.('com.example', 'state')).toBe('shared');
  });

  it('restores plugin data when a later deferred host write fails', async () => {
    const fake = createFakeFigma();
    const node = fake.makeNode('TEXT');
    node.setPluginData?.('state', 'before');
    fake.figma.loadFontAsync = async () => {
      throw new Error('font failed');
    };

    await expect(
      createFigmaBackend(fake.figma).commit('plugin data rollback', [
        {
          kind: 'set-private-plugin-data',
          ref: nodeId(node.id),
          key: 'state',
          value: 'after',
        },
        { kind: 'set-text', ref: nodeId(node.id), characters: 'changed' },
      ]),
    ).rejects.toThrow('font failed');

    expect(node.getPluginData?.('state')).toBe('before');
  });

  it.each([numberVariable(8), colorVariable('#ff008080')])(
    'creates a Figma collection and variable with its default-mode value',
    async (value) => {
      const fake = createFakeFigma();
      const backend = createFigmaBackend(fake.figma);
      await backend.commit('variable', [
        {
          kind: 'create-variable-set',
          ref: variableSetRef('set'),
          name: 'Core',
        },
        {
          kind: 'create-variable',
          ref: variableRef('variable'),
          set: variableSetRef('set'),
          name: 'brand.primary',
          value,
        },
      ]);

      expect(fake.variableCollections).toHaveLength(1);
      expect(fake.variableCollections[0]!.name).toBe('Core');
      expect(fake.variables).toHaveLength(1);
      expect(fake.variables[0]).toMatchObject({
        name: 'brand.primary',
        resolvedType: value.type === 'number' ? 'FLOAT' : 'COLOR',
      });
      expect(
        fake.variables[0]!.valuesByMode[
          fake.variableCollections[0]!.defaultModeId
        ],
      ).toEqual(
        value.type === 'number'
          ? 8
          : { r: 1, g: 0, b: 128 / 255, a: 128 / 255 },
      );
    },
  );
  it('writes a canonical flex container and child with physical sizing derived from the explicit parent', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    await backend.commit('flex', [
      { kind: 'create', ref: nodeId('frame'), nodeKind: 'frame', config: {} },
      { kind: 'create', ref: nodeId('child'), nodeKind: 'text', config: {} },
      { kind: 'place-node', ref: nodeId('child'), parent: nodeId('frame') },
      {
        kind: 'set-flex-layout',
        ref: nodeId('frame'),
        value: flexLayout({
          direction: 'horizontal',
          alignment: { horizontal: 'start', vertical: 'center' },
          distribution: { mode: 'between', gap: 5 },
          padding: { top: 1, right: 2, bottom: 3, left: 4 },
          stacking: 'first-on-top',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        }),
      },
      {
        kind: 'set-flex-child',
        ref: nodeId('child'),
        parent: nodeId('frame'),
        value: flexChildLayout({
          sizing: { horizontal: 'fill', vertical: 'hug' },
          participation: 'flow',
          bounds: { horizontal: { min: 20 }, vertical: { max: 80 } },
        }),
      },
    ]);

    const frame = page.children[0]!;
    const child = frame.children![0]!;
    expect(frame).toMatchObject({
      layoutMode: 'HORIZONTAL',
      primaryAxisAlignItems: 'SPACE_BETWEEN',
      counterAxisAlignItems: 'CENTER',
      paddingTop: 1,
      paddingRight: 2,
      paddingBottom: 3,
      paddingLeft: 4,
      itemSpacing: 5,
      itemReverseZIndex: true,
      layoutSizingHorizontal: 'FIXED',
      layoutSizingVertical: 'HUG',
    });
    expect(child).toMatchObject({
      layoutSizingHorizontal: 'FILL',
      layoutSizingVertical: 'HUG',
      layoutPositioning: 'AUTO',
      minWidth: 20,
      maxWidth: null,
      minHeight: null,
      maxHeight: 80,
    });
  });

  it.each([
    ['around', 'SPACE_AROUND'],
    ['evenly', 'SPACE_EVENLY'],
  ] as const)(
    '[AL-PROBE-029] writes the current Figma primary-axis %s distribution',
    async (mode, expected) => {
      const { figma, page } = createFakeFigma();
      const backend = createFigmaBackend(figma);
      await backend.commit('current figma distribution', [
        {
          kind: 'create',
          ref: nodeId('frame'),
          nodeKind: 'frame',
          config: {},
        },
        {
          kind: 'set-flex-layout',
          ref: nodeId('frame'),
          value: flexLayout({ distribution: { mode, gap: 0 } }),
        },
      ]);

      expect(page.children[0]).toMatchObject({
        primaryAxisAlignItems: expected,
      });
    },
  );

  it('rejects a negative wrapped-track gap before creating or mutating any Figma node', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);

    await expect(
      backend.commit('invalid figma counter gap', [
        {
          kind: 'create',
          ref: nodeId('frame'),
          nodeKind: 'frame',
          config: {},
        },
        {
          kind: 'set-flex-layout',
          ref: nodeId('frame'),
          value: flexLayout({
            direction: 'horizontal',
            wrap: true,
            counterAxis: { mode: 'auto', gap: -1 },
          }),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(page.children).toEqual([]);
  });

  it('does not touch horizontal wrap-only setters for a vertical layout', async () => {
    const { figma, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    for (const key of [
      'layoutWrap',
      'counterAxisSpacing',
      'counterAxisAlignContent',
    ] as const) {
      Object.defineProperty(frame, key, {
        configurable: true,
        get: () => (key === 'layoutWrap' ? 'NO_WRAP' : null),
        set: () => {
          throw new Error(`${key} is unavailable for vertical Auto Layout`);
        },
      });
    }

    await createFigmaBackend(figma).commit('vertical flex', [
      {
        kind: 'set-flex-layout',
        ref: nodeId(frame.id),
        value: flexLayout({ direction: 'vertical', wrap: false }),
      },
    ]);

    expect(frame.layoutMode).toBe('VERTICAL');
  });

  it('rejects vertical wrapping during preflight', async () => {
    const { figma, page } = createFakeFigma();
    const invalidVerticalWrap = {
      ...flexLayout({ direction: 'vertical' }),
      wrap: true,
    };

    await expect(
      createFigmaBackend(figma).commit('invalid vertical wrap', [
        {
          kind: 'create',
          ref: nodeId('frame'),
          nodeKind: 'frame',
          config: {},
        },
        {
          kind: 'set-flex-layout',
          ref: nodeId('frame'),
          value: invalidVerticalWrap,
        },
      ]),
    ).rejects.toThrow('wrap is supported only for horizontal layout');

    expect(page.children).toEqual([]);
  });

  it('rejects HUG child sizing on a node without intrinsic or auto-layout content', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    await expect(
      backend.commit('invalid hug target', [
        { kind: 'create', ref: nodeId('frame'), nodeKind: 'frame', config: {} },
        { kind: 'create', ref: nodeId('child'), nodeKind: 'rect', config: {} },
        { kind: 'place-node', ref: nodeId('child'), parent: nodeId('frame') },
        { kind: 'set-flex-layout', ref: nodeId('frame'), value: flexLayout() },
        {
          kind: 'set-flex-child',
          ref: nodeId('child'),
          parent: nodeId('frame'),
          value: flexChildLayout({
            sizing: { horizontal: 'fixed', vertical: 'hug' },
          }),
        },
      ]),
    ).rejects.toThrow(Unavailable);
    expect(page.children).toEqual([]);
  });

  it('restores descendants indirectly reflowed by a failed flex-layout transaction', async () => {
    const { figma, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    const descendant = makeNode('RECTANGLE');
    const wrongChild = makeNode('RECTANGLE');
    frame.appendChild!(descendant);
    const originalWidth = descendant.width;
    frame.strokesIncludedInLayout = false;
    frame.layoutWrap = 'NO_WRAP';
    frame.counterAxisSpacing = null;
    frame.counterAxisAlignContent = 'AUTO';
    const backend = createFigmaBackend(figma);

    await expect(
      backend.commit('rollback flex side effects', [
        {
          kind: 'set-flex-layout',
          ref: nodeId(frame.id),
          value: flexLayout({
            direction: 'horizontal',
            wrap: true,
            counterAxis: { mode: 'space-between', gap: 17 },
            strokesIncludedInLayout: true,
          }),
        },
        {
          kind: 'set-flex-child',
          ref: nodeId(wrongChild.id),
          parent: nodeId(frame.id),
          value: flexChildLayout(),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(frame.layoutMode).toBe('NONE');
    expect(frame.strokesIncludedInLayout).toBe(false);
    expect(frame.layoutWrap).toBe('NO_WRAP');
    expect(frame.counterAxisSpacing).toBeNull();
    expect(frame.counterAxisAlignContent).toBe('AUTO');
    expect(descendant.width).toBe(originalWidth);
  });

  it('restores a vertical layout without writing wrap-only properties after the direction', async () => {
    const { figma, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    const wrongChild = makeNode('RECTANGLE');
    frame.layoutMode = 'VERTICAL';
    let wrap: 'NO_WRAP' | 'WRAP' = 'NO_WRAP';
    Object.defineProperty(frame, 'layoutWrap', {
      configurable: true,
      get: () => wrap,
      set: (value: 'NO_WRAP' | 'WRAP') => {
        if (frame.layoutMode !== 'HORIZONTAL') {
          throw new Error(
            'layoutWrap is unavailable outside horizontal Auto Layout',
          );
        }
        wrap = value;
      },
    });

    await expect(
      createFigmaBackend(figma).commit('rollback vertical flex', [
        {
          kind: 'set-flex-layout',
          ref: nodeId(frame.id),
          value: flexLayout({
            direction: 'horizontal',
            wrap: true,
            counterAxis: { mode: 'space-between', gap: 12 },
          }),
        },
        {
          kind: 'set-flex-child',
          ref: nodeId(wrongChild.id),
          parent: nodeId(frame.id),
          value: flexChildLayout(),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(frame.layoutMode).toBe('VERTICAL');
    expect(frame.layoutWrap).toBe('NO_WRAP');
  });

  it('restores Auto Layout-only fields before returning a plain frame to NONE', async () => {
    const { figma, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    const wrongChild = makeNode('RECTANGLE');
    frame.layoutMode = 'NONE';
    let primaryAxisAlignItems: NonNullable<typeof frame.primaryAxisAlignItems> =
      'MAX';
    Object.defineProperty(frame, 'primaryAxisAlignItems', {
      configurable: true,
      get: () => primaryAxisAlignItems,
      set: (value: typeof primaryAxisAlignItems) => {
        if (frame.layoutMode === 'NONE') {
          throw new Error(
            'primaryAxisAlignItems is unavailable outside Auto Layout',
          );
        }
        primaryAxisAlignItems = value;
      },
    });

    await expect(
      createFigmaBackend(figma).commit('rollback plain frame', [
        {
          kind: 'set-flex-layout',
          ref: nodeId(frame.id),
          value: flexLayout({
            direction: 'horizontal',
            alignment: { horizontal: 'start', vertical: 'start' },
          }),
        },
        {
          kind: 'set-flex-child',
          ref: nodeId(wrongChild.id),
          parent: nodeId(frame.id),
          value: flexChildLayout(),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(frame.layoutMode).toBe('NONE');
    expect(frame.primaryAxisAlignItems).toBe('MAX');
  });
  it('materializes a rectangle with position, resize, corner + a linear-gradient fill', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      x: 10,
      width: 200,
      cornerRadius: 8,
      fills: [
        linearGradient({
          angle: 90,
          stops: [
            { color: '#ff0000', position: 0 },
            { color: '#0000ff', position: 1 },
          ],
        }),
      ],
    });

    const rects = rectsOf(page);
    expect(rects.length).toBe(1);
    const node = rects[0]!;
    expect(node.x).toBe(10);
    expect(node.width).toBe(200); // applied via node.resize(w, h)
    expect(node.cornerRadius).toBe(8);

    const fill = node.fills[0]!;
    expect(fill.type).toBe('GRADIENT_LINEAR');
    if (fill.type !== 'GRADIENT_LINEAR')
      throw new Error('expected GRADIENT_LINEAR');
    expect(fill.gradientStops.length).toBe(2);
    expect(fill.gradientStops[0]!.color.r).toBeGreaterThan(0.9); // stop 0 red-ish
    expect(fill.gradientStops[0]!.color.b).toBeLessThan(0.1);
    expect(fill.gradientStops[1]!.color.b).toBeGreaterThan(0.9); // stop 1 blue-ish
    expect(fill.gradientStops[1]!.color.r).toBeLessThan(0.1);
    expect(fill.gradientTransform).toBeDefined();
  });

  it('maps a solid fill to SOLID with opacity 1', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({ fills: [solid('#00ff00')] });

    const node = rectsOf(page)[0]!;
    const fill = node.fills[0]!;
    expect(fill.type).toBe('SOLID');
    if (fill.type !== 'SOLID') throw new Error('expected SOLID');
    expect(fill.color).toEqual({ r: 0, g: 1, b: 0 });
    expect(fill.opacity).toBe(1);
  });

  it('creates an image fill with exact crop and adjustment fields', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));
    await universal.createRectangle({
      fills: [
        imageFill({
          imageHash: 'image-hash',
          scaleMode: 'crop',
          cropTransform: [0.5, 0, 0.25, 0, 0.5, 0.1],
          adjustments: {
            exposure: 0.2,
            contrast: 0,
            saturation: 0,
            temperature: 0,
            tint: 0,
            highlights: 0,
            shadows: 0,
          },
        }),
      ],
    });

    expect(rectsOf(page)[0]!.fills[0]).toMatchObject({
      type: 'IMAGE',
      imageHash: 'image-hash',
      scaleMode: 'CROP',
      filters: { exposure: 0.2 },
      imageTransform: [
        [0.5, 0, 0.25],
        [0, 0.5, 0.1],
      ],
    });
  });

  it('patches existing image-node properties onto the Figma image paint', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    await backend.commit('image patch', [
      {
        kind: 'create',
        ref: nodeId('image'),
        nodeKind: 'rect',
        config: { fills: [imageFill({ imageHash: 'hash', scaleMode: 'fit' })] },
      },
      {
        kind: 'set-image-properties',
        ref: nodeId('image'),
        value: {
          fit: 'cover',
          adjustments: {
            exposure: 0.4,
            contrast: 0,
            saturation: 0,
            temperature: 0,
            tint: 0,
            highlights: 0,
            shadows: 0,
          },
        },
      },
    ]);
    expect(rectsOf(page)[0]!.fills[0]).toMatchObject({
      type: 'IMAGE',
      imageHash: 'hash',
      scaleMode: 'FILL',
      filters: { exposure: 0.4 },
    });
  });

  it('rejects an ambiguous image-node patch when a Figma node has multiple image paints', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    await expect(
      backend.commit('ambiguous image patch', [
        {
          kind: 'create',
          ref: nodeId('image'),
          nodeKind: 'rect',
          config: {
            fills: [
              imageFill({ imageHash: 'first', scaleMode: 'fit' }),
              imageFill({ imageHash: 'second', scaleMode: 'fit' }),
            ],
          },
        },
        {
          kind: 'set-image-properties',
          ref: nodeId('image'),
          value: { fit: 'cover' },
        },
      ]),
    ).rejects.toThrow(Unavailable);
    expect(page.children).toHaveLength(0);
  });

  it('rejects (typed Unavailable) a radial-gradient fill — no faithful figma transform yet', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(
      universal.createRectangle({
        fills: [radialGradient({ stops: [{ color: '#f00', position: 0 }] })],
      }),
    ).rejects.toThrow(Unavailable);
  });

  it('writes a NON-EMPTY solid stroke onto the node-level strokes/weight/align', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      strokes: [stroke({ color: '#000000', width: 2, align: 'outside' })],
    });

    const node = rectsOf(page)[0]!;
    expect(node.strokes.length).toBe(1);
    const paint = node.strokes[0]!;
    expect(paint.type).toBe('SOLID');
    if (paint.type !== 'SOLID') throw new Error('expected SOLID');
    expect(paint.color).toEqual({ r: 0, g: 0, b: 0 });
    expect(node.strokeWeight).toBe(2);
    expect(node.strokeAlign).toBe('OUTSIDE'); // neutral 'outside' → figma uppercase
  });

  it('treats an EMPTY strokes array as a no-op (skip, not throw)', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({ strokes: [] });
    expect(rectsOf(page).length).toBe(1);
  });

  it('leaves NO orphan node when a create degrades on a radial-gradient fill (atomic pre-flight)', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(
      universal.createRectangle({
        fills: [radialGradient({ stops: [{ color: '#f00', position: 0 }] })],
      }),
    ).rejects.toThrow(Unavailable);
    // The whole op stream is validated BEFORE the first figma.* mutation, so the
    // rejected commit never materialized (or appended) the rectangle.
    expect(page.children.length).toBe(0);
  });

  it('leaves NO orphan node when a create degrades on a non-zero-dashPhase stroke (atomic pre-flight)', async () => {
    // figma's dashPattern carries no phase/offset, so a non-zero dashPhase still
    // throws a typed Unavailable at pre-flight — keeps the atomic-rollback coverage
    // now that a plain solid stroke is wired and lands.
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(
      universal.createRectangle({
        strokes: [
          stroke({
            color: '#000000',
            width: 2,
            dashPattern: [4, 2],
            dashPhase: 3,
          }),
        ],
      }),
    ).rejects.toThrow(Unavailable);
    expect(page.children.length).toBe(0);
  });

  it('resolves a hydrated EXTERNAL ref through ctx on commit (edits in place, creates nothing)', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const seed = makeNode('RECTANGLE'); // registered for getNodeByIdAsync, not parented
    seed.x = 1;
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.edit('Move seed', { hydrate: [nodeId(seed.id)] }, (tx) => {
      tx.node(nodeId(seed.id)).x = 42;
    });

    // commit pre-hydrated the external id, put it in ctx, and applyOp resolved
    // the set-scalar against it — no new node created.
    expect(seed.x).toBe(42);
    expect(page.children.length).toBe(0);
  });

  it('round-trips selection() + hydrate() for a pre-existing node', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const seed = makeNode('RECTANGLE');
    seed.x = 5;
    seed.y = 6;
    seed.resize(30, 40);
    seed.rotation = 15;
    seed.name = 'Seed';
    seed.opacity = 0.5;
    seed.visible = false;
    seed.locked = true;
    page.selection = [seed];

    const backend = createFigmaBackend(figma);
    const sel = await backend.selection();
    expect(sel).toEqual([seed.id]);

    const map = await backend.hydrate(sel);
    const snap = map.get(sel[0]!);
    expect(snap).toEqual({
      id: seed.id,
      kind: 'rect',
      x: 5,
      y: 6,
      width: 30,
      height: 40,
      rotation: 15,
      name: 'Seed',
      opacity: 0.5,
      visible: false,
      locked: true,
    });
  });

  it('exposes the figma host on the universal surface', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));
    expect(universal.host).toBe('figma');
  });

  it('applies a hand-built set-strokes op with content (lands the paint + weight)', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    const ref = nodeId('tmp-1');
    const ops: Operation[] = [
      { kind: 'create', ref, nodeKind: 'rect', config: {} },
      {
        kind: 'set-strokes',
        ref,
        value: [stroke({ color: '#000000', width: 1 })],
      },
    ];
    await backend.commit('Strokes', ops);
    const node = rectsOf(page)[0]!;
    expect(node.strokes.length).toBe(1);
    expect(node.strokes[0]!.type).toBe('SOLID');
    expect(node.strokeWeight).toBe(1);
  });

  it('resets stale node-level dash pattern and cap when replacing with a solid stroke', async () => {
    const { figma, makeNode } = createFakeFigma();
    const node = makeNode('RECTANGLE');
    node.dashPattern = [8, 4];
    node.strokeCap = 'ROUND';
    const backend = createFigmaBackend(figma);

    await backend.commit('replace dashed stroke', [
      {
        kind: 'set-strokes',
        ref: nodeId(node.id),
        value: [stroke({ color: '#000000', width: 2 })],
      },
    ]);

    expect(node.dashPattern).toEqual([]);
    expect(node.strokeCap).toBe('NONE');
  });

  it('writes a UNIFORM multi-stroke set (same weight/align) — all paints, one node-level scalar', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      strokes: [
        stroke({ color: '#000000', width: 2, align: 'center' }),
        stroke({ color: '#ff0000', width: 2, align: 'center' }),
      ],
    });

    const node = rectsOf(page)[0]!;
    expect(node.strokes.length).toBe(2); // both paints land
    expect(node.strokeWeight).toBe(2); // one shared node-level weight
    expect(node.strokeAlign).toBe('CENTER');
  });

  it('rejects a multi-stroke set whose paints DISAGREE on a node-level scalar (figma shares one weight/align)', async () => {
    // figma carries ONE node-level strokeWeight/strokeAlign/dashPattern/strokeCap
    // across all paints; a set whose members diverge cannot map faithfully → a typed
    // Unavailable, never a silent scalar drop. Asserted in BOTH commit and the
    // pre-flight-no-orphan guarantee (rejected before the create materialized).
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    const ref = nodeId('tmp-1');
    const ops: Operation[] = [
      { kind: 'create', ref, nodeKind: 'rect', config: {} },
      {
        kind: 'set-strokes',
        ref,
        value: [
          stroke({ color: '#000000', width: 1 }),
          stroke({ color: '#ff0000', width: 4 }),
        ],
      },
    ];
    await expect(backend.commit('Divergent strokes', ops)).rejects.toThrow(
      Unavailable,
    );
    expect(page.children.length).toBe(0); // pre-flight rejected before the create mutated
  });

  it('applies a per-side stroke onto figma individual weights (strokeTop/Right/Bottom/LeftWeight)', async () => {
    // figma genuinely supports per-side widths via IndividualStrokesMixin — the
    // descriptor claims node.perSideStroke figma: 'map', so the apply must land
    // them faithfully rather than dropping the per-side widths silently.
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      strokes: [
        stroke({
          color: '#000000',
          width: 1,
          perSideWidth: { top: 12, right: 4, bottom: 4, left: 4 },
        }),
      ],
    });

    const node = rectsOf(page)[0]!;
    expect(node.strokeTopWeight).toBe(12);
    expect(node.strokeRightWeight).toBe(4);
    expect(node.strokeBottomWeight).toBe(4);
    expect(node.strokeLeftWeight).toBe(4);
  });

  it('resets stale per-side weights when replacing a per-side stroke with a uniform one', async () => {
    // Node-level replacement state: a later uniform write must clear the per-side
    // weights left by a previous per-side set (mirrors the dashPattern/cap reset).
    const { figma, makeNode } = createFakeFigma();
    const node = makeNode('RECTANGLE');
    node.strokeTopWeight = 12;
    node.strokeRightWeight = 4;
    node.strokeBottomWeight = 4;
    node.strokeLeftWeight = 4;
    const backend = createFigmaBackend(figma);

    await backend.commit('replace per-side stroke', [
      {
        kind: 'set-strokes',
        ref: nodeId(node.id),
        value: [stroke({ color: '#000000', width: 2 })],
      },
    ]);

    expect(node.strokeTopWeight).toBe(2);
    expect(node.strokeRightWeight).toBe(2);
    expect(node.strokeBottomWeight).toBe(2);
    expect(node.strokeLeftWeight).toBe(2);
  });

  it('rejects a multi-stroke set whose paints DISAGREE on perSideWidth (figma shares one per-side set)', async () => {
    // figma shares ONE node-level per-side weight set across all paints, so a set
    // whose members disagree on perSideWidth cannot map faithfully → typed
    // Unavailable, never a silent per-side drop.
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    const ref = nodeId('tmp-1');
    const ops: Operation[] = [
      { kind: 'create', ref, nodeKind: 'rect', config: {} },
      {
        kind: 'set-strokes',
        ref,
        value: [
          stroke({
            color: '#000000',
            width: 4,
            perSideWidth: { top: 12, right: 4, bottom: 4, left: 4 },
          }),
          stroke({
            color: '#ff0000',
            width: 4,
            perSideWidth: { top: 4, right: 4, bottom: 4, left: 4 },
          }),
        ],
      },
    ];
    await expect(
      backend.commit('Divergent per-side strokes', ops),
    ).rejects.toThrow(Unavailable);
    expect(page.children.length).toBe(0); // pre-flight rejected before the create mutated
  });

  it('writes a UNIFORM multi-stroke set that agrees on perSideWidth (no divergence throw)', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      strokes: [
        stroke({
          color: '#000000',
          width: 4,
          perSideWidth: { top: 8, right: 2, bottom: 8, left: 2 },
        }),
        stroke({
          color: '#ff0000',
          width: 4,
          perSideWidth: { top: 8, right: 2, bottom: 8, left: 2 },
        }),
      ],
    });

    const node = rectsOf(page)[0]!;
    expect(node.strokes.length).toBe(2); // both paints land, no throw
    expect(node.strokeTopWeight).toBe(8);
    expect(node.strokeRightWeight).toBe(2);
    expect(node.strokeBottomWeight).toBe(8);
    expect(node.strokeLeftWeight).toBe(2);
  });

  it('writes a NON-EMPTY dropShadow onto the node-level effects array', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      effects: [
        effect({
          type: 'dropShadow',
          visible: true,
          radius: 8,
          color: '#00000040',
          offset: { x: 2, y: 4 },
        }),
      ],
    });

    const node = rectsOf(page)[0]!;
    expect(node.effects.length).toBe(1);
    const fx = node.effects[0]!;
    expect(fx.type).toBe('DROP_SHADOW');
    if (fx.type !== 'DROP_SHADOW') throw new Error('expected DROP_SHADOW');
    expect(fx.radius).toBe(8);
    expect(fx.offset).toEqual({ x: 2, y: 4 });
  });

  it('maps each neutral effect kind to the matching figma effect type (drop/inner/blur)', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({
      effects: [
        effect({
          type: 'dropShadow',
          visible: true,
          radius: 1,
          color: '#000000',
        }),
        effect({
          type: 'innerShadow',
          visible: true,
          radius: 2,
          color: '#000000',
        }),
        effect({ type: 'blur', visible: true, radius: 3 }),
      ],
    });

    const node = rectsOf(page)[0]!;
    expect(node.effects.map((e) => e.type)).toEqual([
      'DROP_SHADOW',
      'INNER_SHADOW',
      'LAYER_BLUR',
    ]);
  });

  it('treats an EMPTY effects array as a clear (node.effects stays [])', async () => {
    const { figma, page } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await universal.createRectangle({ effects: [] });
    expect(rectsOf(page)[0]!.effects).toEqual([]);
  });

  it('removes a created node within one commit', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    const ref = nodeId('tmp-1');
    const ops: Operation[] = [
      { kind: 'create', ref, nodeKind: 'rect', config: {} },
      { kind: 'remove', ref },
    ];
    await backend.commit('Create then remove', ops);
    expect(page.children.length).toBe(0);
  });

  it('rejects set-component-property on a NON-instance with a typed Unavailable (never a silent no-op)', async () => {
    // A rect has no `setProperties`; the `in`-guard in the adapter refuses it with a
    // typed Unavailable rather than figma's opaque runtime error — and never a
    // silent no-op (correcting the old "no-ops at the host" claim).
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    const rect = nodeId('r-1');
    const ops: Operation[] = [
      { kind: 'create', ref: rect, nodeKind: 'rect', config: {} },
      {
        kind: 'set-component-property',
        ref: rect,
        defId: 'Size',
        value: 'Large',
      },
    ];
    // set-component-property is handle-FREE in pre-flight, so it only throws at
    // apply — AFTER the rect materialized. The engine's rollback removes the orphan.
    await expect(backend.commit('Set prop on a rect', ops)).rejects.toThrow(
      Unavailable,
    );
    expect(page.children.length).toBe(0);
  });

  it('restores instance component properties when a later host mutation fails', async () => {
    const { figma, makeNode } = createFakeFigma();
    const instance = makeNode('INSTANCE');
    const failing = makeNode('RECTANGLE');
    failing.resize = () => {
      throw new Error('resize failed');
    };
    const backend = createFigmaBackend(figma);

    await expect(
      backend.commit('component then fail', [
        {
          kind: 'set-component-property',
          ref: nodeId(instance.id),
          defId: 'Label',
          value: 'New',
        },
        {
          kind: 'set-scalar',
          ref: nodeId(failing.id),
          prop: 'width',
          value: 20,
        },
      ]),
    ).rejects.toThrow('resize failed');

    expect(instance.componentProperties?.Label?.value).toBe('Old');
  });

  it('reparents and groups through Figma native hierarchy operations', async () => {
    const { figma, page } = createFakeFigma();
    const backend = createFigmaBackend(figma);
    const frame = nodeId('frame');
    const first = nodeId('first');
    const second = nodeId('second');
    const group = nodeId('group');

    await backend.commit('Tree', [
      { kind: 'create', ref: frame, nodeKind: 'frame', config: {} },
      { kind: 'create', ref: first, nodeKind: 'rect', config: {} },
      { kind: 'create', ref: second, nodeKind: 'rect', config: {} },
      { kind: 'place-node', ref: first, parent: frame },
      {
        kind: 'group',
        ref: group,
        nodes: [first, second],
        parent: null,
        index: 0,
      },
    ]);

    const grouped = page.children[0]!;
    expect(grouped.type).toBe('GROUP');
    expect(grouped.children?.map((node) => node.type)).toEqual([
      'RECTANGLE',
      'RECTANGLE',
    ]);
  });

  it('loads every current font before replacing Figma text characters', async () => {
    const { figma, makeNode } = createFakeFigma();
    const loadFontAsync = vi.fn(async () => {});
    Reflect.set(figma, 'loadFontAsync', loadFontAsync);
    Reflect.set(figma, 'createText', () => {
      const text = makeNode('TEXT');
      Reflect.set(text, 'characters', 'Old');
      Reflect.set(text, 'fontName', { family: 'Inter', style: 'Regular' });
      Reflect.set(text, 'getRangeAllFontNames', () => [
        { family: 'Inter', style: 'Regular' },
        { family: 'Inter', style: 'Bold' },
      ]);
      return text;
    });
    const backend = createFigmaBackend(figma);

    await backend.commit('Text', [
      {
        kind: 'create',
        ref: nodeId('text'),
        nodeKind: 'text',
        config: { characters: 'New' },
      },
    ]);

    expect(loadFontAsync).toHaveBeenCalledTimes(2);
    expect(loadFontAsync).toHaveBeenNthCalledWith(1, {
      family: 'Inter',
      style: 'Regular',
    });
    expect(loadFontAsync).toHaveBeenNthCalledWith(2, {
      family: 'Inter',
      style: 'Bold',
    });
  });
});
