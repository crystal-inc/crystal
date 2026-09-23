import { describe, it, expect } from 'vitest';
import { createPenpotBackend } from '../../../src/backends/penpot';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { nodeId } from '../../../src/ir/operation';
import {
  solid,
  linearGradient,
  radialGradient,
  imageFill,
} from '../../../src/paint';
import { stroke } from '../../../src/stroke';
import { effect } from '../../../src/effect';
import { Unavailable } from '../../../src/errors';
import type { DegradeWarning } from '../../../src/degrade';
import { createFakePenpot, type FakePage } from './_fakePenpot';
import { flexChildLayout, flexLayout } from '../../../src/flexLayout';
import {
  colorVariable,
  numberVariable,
  variableRef,
  variableSetRef,
} from '../../../src/variable';

const rectsOf = (page: FakePage) =>
  page.children.filter((c) => c.type === 'rectangle');

describe('createPenpotBackend — op stream → penpot.*', () => {
  it('writes private and shared plugin data through distinct native methods', async () => {
    const fake = createFakePenpot();
    const shape = fake.makeShape('rectangle');
    await createPenpotBackend(fake.penpot, 'plugin.test').commit(
      'plugin data',
      [
        {
          kind: 'set-private-plugin-data',
          ref: nodeId(shape.id),
          key: 'state',
          value: 'private',
        },
        {
          kind: 'set-shared-plugin-data',
          ref: nodeId(shape.id),
          namespace: 'com.example',
          key: 'state',
          value: 'shared',
        },
      ],
    );
    expect(shape.getPluginData?.('state')).toBe('private');
    expect(shape.getSharedPluginData?.('com.example', 'state')).toBe('shared');
  });

  it.each([numberVariable(8), colorVariable('#ff0080')])(
    'creates a Penpot token set and exact literal token',
    async (value) => {
      const fake = createFakePenpot();
      const backend = createPenpotBackend(fake.penpot);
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

      expect(fake.tokenSets).toHaveLength(1);
      expect(fake.tokenSets[0]).toMatchObject({ name: 'Core' });
      expect(fake.tokenSets[0]!.tokens).toEqual([
        expect.objectContaining({
          type: value.type,
          name: 'brand.primary',
          value: value.type === 'number' ? '8' : '#ff0080',
        }),
      ]);
    },
  );
  it('writes a canonical flex container and child through Penpot layout objects', async () => {
    const { penpot, page } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    await backend.commit('flex', [
      { kind: 'create', ref: nodeId('board'), nodeKind: 'frame', config: {} },
      { kind: 'create', ref: nodeId('child'), nodeKind: 'rect', config: {} },
      { kind: 'place-node', ref: nodeId('child'), parent: nodeId('board') },
      {
        kind: 'set-flex-layout',
        ref: nodeId('board'),
        value: flexLayout({
          direction: 'vertical',
          alignment: { horizontal: 'end', vertical: 'start' },
          distribution: { mode: 'evenly', gap: 5 },
          padding: { top: 1, right: 2, bottom: 3, left: 4 },
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        }),
      },
      {
        kind: 'set-flex-child',
        ref: nodeId('child'),
        parent: nodeId('board'),
        value: flexChildLayout({
          sizing: { horizontal: 'hug', vertical: 'fill' },
          participation: 'absolute',
          bounds: { horizontal: { max: 80 }, vertical: { min: 20 } },
        }),
      },
    ]);

    const board = page.children[0]!;
    const child = board.children![0]!;
    expect(board.flex).toMatchObject({
      dir: 'column',
      wrap: 'nowrap',
      justifyContent: 'space-evenly',
      alignItems: 'end',
      rowGap: 5,
      columnGap: 5,
      topPadding: 1,
      rightPadding: 2,
      bottomPadding: 3,
      leftPadding: 4,
      horizontalSizing: 'fix',
      verticalSizing: 'auto',
    });
    expect(child.layoutChild).toMatchObject({
      horizontalSizing: 'auto',
      verticalSizing: 'fill',
      absolute: true,
      minWidth: null,
      maxWidth: 80,
      minHeight: 20,
      maxHeight: null,
    });
  });

  it('reports Penpot stroke-excluded Flex geometry instead of dropping the semantic difference', async () => {
    const { penpot } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const warnings = await backend.commit('flex stroke participation', [
      { kind: 'create', ref: nodeId('board'), nodeKind: 'frame', config: {} },
      {
        kind: 'set-flex-layout',
        ref: nodeId('board'),
        value: flexLayout({ strokesIncludedInLayout: true }),
      },
    ]);

    expect(warnings).toEqual([
      expect.objectContaining({
        field: 'layoutStrokeParticipation',
        host: 'penpot',
        ref: nodeId('board'),
        from: true,
        to: false,
      }),
    ]);

    const second = createFakePenpot();
    const lossless = await createPenpotBackend(second.penpot).commit(
      'flex without stroke participation',
      [
        {
          kind: 'create',
          ref: nodeId('board'),
          nodeKind: 'frame',
          config: {},
        },
        {
          kind: 'set-flex-layout',
          ref: nodeId('board'),
          value: flexLayout({ strokesIncludedInLayout: false }),
        },
      ],
    );
    expect(lossless).toEqual([]);
  });

  it.each([
    flexLayout({
      direction: 'horizontal',
      alignment: { horizontal: 'start', vertical: 'baseline' },
    }),
    flexLayout({ stacking: 'first-on-top' }),
  ])(
    'rejects flex values that Penpot cannot represent exactly',
    async (value) => {
      const { penpot, page } = createFakePenpot();
      const backend = createPenpotBackend(penpot);
      const operation = {
        kind: 'set-flex-layout' as const,
        ref: nodeId('board'),
        value,
      };
      await expect(
        backend.commit('unsupported flex', [
          {
            kind: 'create',
            ref: nodeId('board'),
            nodeKind: 'frame',
            config: {},
          },
          {
            kind: 'create',
            ref: nodeId('child'),
            nodeKind: 'rect',
            config: {},
          },
          { kind: 'place-node', ref: nodeId('child'), parent: nodeId('board') },
          operation,
        ]),
      ).rejects.toThrow(Unavailable);
      expect(page.children).toEqual([]);
    },
  );

  it('removes a newly added flex layout when a later handle-dependent write fails', async () => {
    const { penpot, makeShape } = createFakePenpot();
    const board = makeShape('board');
    const wrongChild = makeShape('rectangle');
    const backend = createPenpotBackend(penpot);

    await expect(
      backend.commit('rollback new layout', [
        { kind: 'set-flex-layout', ref: nodeId(board.id), value: flexLayout() },
        {
          kind: 'set-flex-child',
          ref: nodeId(wrongChild.id),
          parent: nodeId(board.id),
          value: flexChildLayout(),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(board.flex).toBeUndefined();
  });

  it('restores align-content on an existing flex layout after a later failure', async () => {
    const { penpot, makeShape } = createFakePenpot();
    const board = makeShape('board');
    const wrongChild = makeShape('rectangle');
    const flex = board.addFlexLayout!();
    flex.alignContent = 'start';
    const backend = createPenpotBackend(penpot);

    await expect(
      backend.commit('rollback existing layout', [
        {
          kind: 'set-flex-layout',
          ref: nodeId(board.id),
          value: flexLayout({
            direction: 'horizontal',
            wrap: true,
            counterAxis: { mode: 'space-between', gap: 8 },
          }),
        },
        {
          kind: 'set-flex-child',
          ref: nodeId(wrongChild.id),
          parent: nodeId(board.id),
          value: flexChildLayout(),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(board.flex?.alignContent).toBe('start');
  });

  it('restores an absent align-content value after a later failure', async () => {
    const { penpot, makeShape } = createFakePenpot();
    const board = makeShape('board');
    const wrongChild = makeShape('rectangle');
    const flex = board.addFlexLayout!();
    expect(flex.alignContent).toBeUndefined();

    await expect(
      createPenpotBackend(penpot).commit('rollback absent align content', [
        {
          kind: 'set-flex-layout',
          ref: nodeId(board.id),
          value: flexLayout({
            direction: 'horizontal',
            wrap: true,
            counterAxis: { mode: 'space-between', gap: 8 },
          }),
        },
        {
          kind: 'set-flex-child',
          ref: nodeId(wrongChild.id),
          parent: nodeId(board.id),
          value: flexChildLayout(),
        },
      ]),
    ).rejects.toThrow(Unavailable);

    expect(board.flex?.alignContent).toBeUndefined();
  });
  it('rejects image-fill writes before creating a shape', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));
    await expect(
      universal.createRectangle({
        fills: [imageFill({ imageHash: 'media-id', scaleMode: 'fit' })],
      }),
    ).rejects.toThrow(Unavailable);
    expect(page.children).toEqual([]);
  });

  it('rejects image-node property patches during preflight', async () => {
    const { penpot, page } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    await expect(
      backend.commit('image patch', [
        { kind: 'create', ref: nodeId('image'), nodeKind: 'rect', config: {} },
        {
          kind: 'set-image-properties',
          ref: nodeId('image'),
          value: {
            adjustments: {
              exposure: 0.2,
              contrast: 0,
              saturation: 0,
              temperature: 0,
              tint: 0,
              highlights: 0,
              shadows: 0,
            },
          },
        },
      ]),
    ).rejects.toThrow(Unavailable);
    expect(page.children).toEqual([]);
  });

  it('materializes a rectangle with position, resize, corner + a linear-gradient fill', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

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
    expect(node.borderRadius).toBe(8);

    const grad = node.fills[0]!.fillColorGradient!;
    expect(grad.type).toBe('linear');
    expect(grad.stops.length).toBe(2);
    // converted stops: `position` renamed to `offset`, hex carried onto `color`
    expect(grad.stops[0]!.offset).toBe(0);
    expect(grad.stops[0]!.color).toBe('#ff0000');
    expect(grad.stops[1]!.offset).toBe(1);
    expect(grad.stops[1]!.color).toBe('#0000ff');
    // box-normalized endpoints (points) from the CSS angle are present
    expect(typeof grad.startX).toBe('number');
    expect(typeof grad.endX).toBe('number');
  });

  it('maps a solid fill to { fillColor, fillOpacity }', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({ fills: [solid('#00ff00')] });

    const node = rectsOf(page)[0]!;
    expect(node.fills[0]).toEqual({ fillColor: '#00ff00', fillOpacity: 1 });
  });

  it('renders a radial-gradient fill NATIVELY — the capability figma degrades to Unavailable', async () => {
    // penpot renders radial natively — the capability figma degrades to Unavailable;
    // the SAME universal plugin does more on penpot.
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({
      fills: [
        radialGradient({
          stops: [
            { color: '#f00', position: 0 },
            { color: '#fff', position: 1 },
          ],
        }),
      ],
    });

    const node = rectsOf(page)[0]!;
    const grad = node.fills[0]!.fillColorGradient!;
    expect(grad.type).toBe('radial'); // NOT a throw — the win over figma
  });

  it('writes a NON-EMPTY solid stroke onto Shape.strokes; treats an EMPTY strokes array as a no-op', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    // penpot's Shape.strokes holds per-stroke width/alignment → a clean N:N map.
    await universal.createRectangle({
      strokes: [stroke({ color: '#000000', width: 2, align: 'outside' })],
    });
    const withStroke = rectsOf(page)[0]!;
    expect(withStroke.strokes.length).toBe(1);
    expect(withStroke.strokes[0]!.strokeColor).toBe('#000000');
    expect(withStroke.strokes[0]!.strokeWidth).toBe(2);
    expect(withStroke.strokes[0]!.strokeAlignment).toBe('outer'); // neutral 'outside' → penpot 'outer'

    // a create WITHOUT strokes materializes fine (empty = skip, not throw)
    await universal.createRectangle({ strokes: [] });
    expect(rectsOf(page).length).toBe(2);
  });

  it('rejects createLine (Unavailable) — penpot has no line primitive (honest per-host gap)', async () => {
    const { penpot } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await expect(universal.createLine()).rejects.toThrow(Unavailable);
  });

  it('a dashed stroke with an arbitrary interval fires onDegrade (strokeDash) but still writes', async () => {
    // penpot has no dash-interval model (only a strokeStyle preset), so an arbitrary
    // dashPattern snaps to the nearest preset and REPORTS the loss through the runtime
    // onDegrade channel — the loss flows for free now that setStrokes surfaces the
    // converter's degrades. The stroke still lands (non-fatal).
    const { penpot, page } = createFakePenpot();
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createPenpotBackend(penpot), {
      onDegrade: (w) => warnings.push(w),
    });

    const ref = await universal.createRectangle({
      strokes: [
        stroke({ color: '#000000', width: 2, dashPattern: [10, 3, 2] }),
      ],
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      field: 'strokeDash',
      host: 'penpot',
      ref,
    });
    // ...but non-fatal: the stroke still lands (snapped to a preset).
    expect(rectsOf(page)[0]!.strokes.length).toBe(1);
    expect(rectsOf(page)[0]!.strokes[0]!.strokeStyle).toBe('dashed');
  });

  it('a solid stroke fires NO onDegrade — no false positive', async () => {
    const { penpot } = createFakePenpot();
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createPenpotBackend(penpot), {
      onDegrade: (w) => warnings.push(w),
    });

    await universal.createRectangle({
      strokes: [stroke({ color: '#000000', width: 2 })],
    });

    expect(warnings).toEqual([]);
  });

  it('partitions a dropShadow onto Shape.shadows (penpot shadow surface)', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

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
    expect(node.shadows.length).toBe(1);
    expect(node.shadows[0]!.style).toBe('drop-shadow');
    expect(node.shadows[0]!.blur).toBe(8);
    expect(node.shadows[0]!.offsetX).toBe(2);
    expect(node.blur).toBeUndefined(); // no blur effect → the blur slot stays empty
  });

  it('partitions a blur onto the single Shape.blur slot (penpot blur surface)', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({
      effects: [effect({ type: 'blur', visible: true, radius: 12 })],
    });

    const node = rectsOf(page)[0]!;
    expect(node.shadows).toEqual([]); // no shadow effect
    expect(node.blur?.type).toBe('layer-blur');
    expect(node.blur?.value).toBe(12);
  });

  it('clears an existing blur when the replacement effect array has no blur', async () => {
    const { penpot, makeShape } = createFakePenpot();
    const node = makeShape('rectangle');
    node.blur = { type: 'layer-blur', value: 12, hidden: false };
    const backend = createPenpotBackend(penpot);

    await backend.commit('clear blur', [
      { kind: 'set-effects', ref: nodeId(node.id), value: [] },
    ]);

    expect(node.blur).toBeUndefined();
  });

  it('partitions a mixed effect set — shadows go to shadows[], the blur to blur', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await universal.createRectangle({
      effects: [
        effect({
          type: 'dropShadow',
          visible: true,
          radius: 4,
          color: '#000000',
        }),
        effect({
          type: 'innerShadow',
          visible: true,
          radius: 6,
          color: '#000000',
        }),
        effect({ type: 'blur', visible: true, radius: 10 }),
      ],
    });

    const node = rectsOf(page)[0]!;
    expect(node.shadows.map((s) => s.style)).toEqual([
      'drop-shadow',
      'inner-shadow',
    ]);
    expect(node.blur?.value).toBe(10);
  });

  it('rejects a backgroundBlur effect (typed Unavailable) — penpot has no background blur', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await expect(
      universal.createRectangle({
        effects: [effect({ type: 'backgroundBlur', visible: true, radius: 5 })],
      }),
    ).rejects.toThrow(Unavailable);
    // Atomic pre-flight (assertEffects) rejects before the rect materializes.
    expect(page.children.length).toBe(0);
  });

  it('rejects an effect set carrying MORE THAN ONE blur (single blur slot; never a silent collapse)', async () => {
    const { penpot, page } = createFakePenpot();
    const universal = createUniversal(createPenpotBackend(penpot));

    await expect(
      universal.createRectangle({
        effects: [
          effect({ type: 'blur', visible: true, radius: 4 }),
          effect({ type: 'blur', visible: true, radius: 8 }),
        ],
      }),
    ).rejects.toThrow(Unavailable);
    expect(page.children.length).toBe(0);
  });

  it('inverts visible→hidden / locked→blocked on write, and back on hydrate read', async () => {
    const { penpot, page, selection, makeShape } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const universal = createUniversal(backend);

    // WRITE polarity: neutral visible:false → hidden:true, locked:true → blocked:true
    await universal.createRectangle({ visible: false, locked: true });
    const created = rectsOf(page)[0]!;
    expect(created.hidden).toBe(true);
    expect(created.blocked).toBe(true);

    // READ polarity: seed the INVERSE stored shape, hydrate it back to neutral
    const seed = makeShape('rectangle');
    seed.hidden = true;
    seed.blocked = false;
    selection.length = 0;
    selection.push(seed);

    const sel = await backend.selection();
    const map = await backend.hydrate(sel);
    const snap = map.get(sel[0]!)!;
    expect(snap.visible).toBe(false); // !hidden
    expect(snap.locked).toBe(false); // blocked (pass-through)
  });

  it('selection() returns the seeded shape id', async () => {
    const { penpot, selection, makeShape } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const seed = makeShape('rectangle');
    selection.push(seed);

    const sel = await backend.selection();
    expect(sel).toEqual([seed.id]);
  });

  it('reparents and groups through Penpot native hierarchy operations', async () => {
    const { penpot, page } = createFakePenpot();
    const backend = createPenpotBackend(penpot);
    const board = nodeId('board');
    const first = nodeId('first');
    const second = nodeId('second');
    const group = nodeId('group');

    await backend.commit('Tree', [
      { kind: 'create', ref: board, nodeKind: 'frame', config: {} },
      { kind: 'create', ref: first, nodeKind: 'rect', config: {} },
      { kind: 'create', ref: second, nodeKind: 'rect', config: {} },
      { kind: 'place-node', ref: first, parent: board },
      {
        kind: 'group',
        ref: group,
        nodes: [first, second],
        parent: null,
        index: 0,
      },
    ]);

    const grouped = page.children[0]!;
    expect(grouped.type).toBe('group');
    expect(grouped.children?.map((shape) => shape.type)).toEqual([
      'rectangle',
      'rectangle',
    ]);
  });

  it('writes plain text characters through Penpot text.characters', async () => {
    const { penpot, page } = createFakePenpot();
    const backend = createPenpotBackend(penpot);

    await backend.commit('Text', [
      {
        kind: 'create',
        ref: nodeId('text'),
        nodeKind: 'text',
        config: { characters: 'Hello' },
      },
    ]);

    expect(
      page.children.find((shape) => shape.type === 'text')?.characters,
    ).toBe('Hello');
  });

  it('restores a node to its original parent when a later host mutation fails', async () => {
    const { penpot, makeShape } = createFakePenpot();
    const source = makeShape('board');
    const target = makeShape('board');
    const child = makeShape('rectangle');
    const failing = makeShape('rectangle');
    source.appendChild!(child);
    failing.resize = () => {
      throw new Error('resize failed');
    };
    const backend = createPenpotBackend(penpot);

    await expect(
      backend.commit('Move then fail', [
        {
          kind: 'place-node',
          ref: nodeId(child.id),
          parent: nodeId(target.id),
        },
        {
          kind: 'set-scalar',
          ref: nodeId(failing.id),
          prop: 'width',
          value: 20,
        },
      ]),
    ).rejects.toThrow('resize failed');

    expect(child.parent).toBe(source);
    expect(source.children).toContain(child);
    expect(target.children).not.toContain(child);
  });
});
