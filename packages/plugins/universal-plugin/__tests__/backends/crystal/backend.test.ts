import { describe, it, expect } from 'vitest';
import { createCrystalBackend } from '../../../src/backends/crystal';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { nodeId, type Operation } from '../../../src/ir/operation';
import { solid, linearGradient, radialGradient, imageFill } from '../../../src/paint';
import { stroke } from '../../../src/stroke';
import { effect } from '../../../src/effect';
import { Unavailable } from '../../../src/errors';
import { flexChildLayout, flexLayout } from '../../../src/flexLayout';
import type { CrystalEffect, CrystalFill, CrystalStroke } from '../../../src/backends/crystal/surface';
import { createFakeCrystal, type RecordedNode } from './_fakeCrystal';
import { colorVariable, numberVariable, variableRef, variableSetRef } from '../../../src/variable';

/** Loose view over a recorded node's buffered component bag (fake stores it as `Record<string, unknown>`). */
interface Components {
  transform?: Record<string, number>;
  appearance?: Record<string, unknown>;
  children?: Record<string, unknown>;
  cornerRadius?: Record<string, number>;
  fills?: CrystalFill[];
  strokes?: CrystalStroke[];
  effects?: CrystalEffect[];
}
const componentsOf = (node: RecordedNode): Components => node.components as Components;

const SEED_RECT = {
  type: 'rect',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  name: 'a',
  opacity: 1,
  visible: true,
  locked: false,
} as const;

describe('createCrystalBackend — op stream → deferred surface.* (buffer-then-flush)', () => {
  it.each([
    ['rect', 100, 100],
    ['text', 100, 20],
    ['line', 100, 0],
  ] as const)(
    'materializes %s default transform geometry before insertNode',
    async (nodeKind, width, height) => {
      const fake = createFakeCrystal();
      const backend = createCrystalBackend(fake.surface);

      await backend.commit('raw create', [
        { kind: 'create', ref: nodeId(nodeKind), nodeKind, config: {} },
      ]);

      expect(componentsOf(fake.nodes[0]!).transform).toEqual({
        x: 0,
        y: 0,
        width,
        height,
        rotation: 0,
      });
    },
  );

  it.each([numberVariable(8), colorVariable('#ff008080')])(
    'creates a host-identified variable set and exact literal variable',
    async (value) => {
      const fake = createFakeCrystal();
      await createCrystalBackend(fake.surface).commit('create variable', [
        { kind: 'create-variable-set', ref: variableSetRef('set'), name: 'Core' },
        { kind: 'create-variable', ref: variableRef('variable'), set: variableSetRef('set'), name: 'space.base', value },
      ]);

      expect(fake.variableSets).toEqual([{ id: 'set-1', name: 'Core' }]);
      expect(fake.variables).toEqual([{ id: 'variable-2', setId: 'set-1', name: 'space.base', value }]);
    },
  );

  it('writes canonical container and child flex components through the deferred surface', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'frame', ...SEED_RECT, type: 'frame' });
    fake.seed({ id: 'child', ...SEED_RECT });
    const layout = flexLayout({ mode: 'horizontal', gap: 12, widthSizing: 'fixed' });
    const child = flexChildLayout({ sizingAlongPrimary: 'fill', primaryGrow: 2, minWidth: 20 });
    await createCrystalBackend(fake.surface).commit('set flex', [
      { kind: 'set-flex-layout', ref: nodeId('frame'), value: layout },
      { kind: 'set-flex-child', ref: nodeId('child'), parent: nodeId('frame'), value: child },
    ]);

    expect(fake.updateComponentCalls).toEqual([
      { nodeId: 'frame', key: 'children', patch: { layout } },
      { nodeId: 'child', key: 'layoutChild', patch: child },
    ]);
  });

  it('writes image-node adjustments through the image component, not through fills', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'image', ...SEED_RECT, type: 'image' });
    const backend = createCrystalBackend(fake.surface);
    await backend.commit('adjust image', [{
      kind: 'set-image-properties',
      ref: nodeId('image'),
      value: {
        adjustments: { exposure: 0.2, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
      },
    } as unknown as Operation]);

    expect(fake.updateComponentCalls).toEqual([{
      nodeId: 'image',
      key: 'image',
      patch: { adjustments: { exposure: 0.2, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 } },
    }]);
  });

  it('flushes removal of an existing node', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'existing', ...SEED_RECT });
    const backend = createCrystalBackend(fake.surface);

    await backend.commit('remove existing', [{ kind: 'remove', ref: nodeId('existing') }]);

    expect(fake.removeNodeCalls).toEqual([['existing']]);
  });

  it('compensates nodes inserted before a later deferred flush command fails', async () => {
    const fake = createFakeCrystal();
    const insert = fake.surface.insertNode.bind(fake.surface);
    let calls = 0;
    fake.surface.insertNode = async (input) => {
      if (++calls === 2) return { ok: false, error: { code: 'insert-failed', message: 'second insert failed' } };
      return insert(input);
    };
    const backend = createCrystalBackend(fake.surface);

    await expect(
      backend.commit('two creates', [
        { kind: 'create', ref: nodeId('a'), nodeKind: 'rect', config: {} },
        { kind: 'create', ref: nodeId('b'), nodeKind: 'rect', config: {} },
      ]),
    ).rejects.toThrow('second insert failed');

    expect(fake.nodes).toEqual([]);
  });

  it('materializes a rectangle in ONE insertNode carrying the FULL component bag (no per-component updateComponent)', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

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

    // ONE node, materialized by exactly ONE insertNode. A fresh NEW-node create
    // carries transform / appearance / cornerRadius / fills in the insertNode's
    // component bag — it does NOT dribble them in via later updateComponent calls.
    expect(fake.nodes.length).toBe(1);
    expect(fake.updateComponentCalls.length).toBe(0);

    const node = fake.nodes[0]!;
    expect(node.type).toBe('rect');

    const comps = componentsOf(node);
    expect(comps.transform!.x).toBe(10);
    expect(comps.transform!.width).toBe(200);
    expect(comps.cornerRadius).toEqual({ radius: 8 });

    const paint = comps.fills![0]!.paint;
    expect(paint.type).toBe('linear-gradient');
    if (paint.type !== 'linear-gradient') throw new Error('expected linear-gradient');
    expect(paint.angle).toBe(90);
    expect(paint.stops.length).toBe(2);
    // RGBA stops (0..1 channels) — stop 0 red-ish, stop 1 blue-ish
    expect(paint.stops[0]!.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(paint.stops[1]!.color).toEqual({ r: 0, g: 0, b: 1, a: 1 });
  });

  it('maps a solid fill to { type: solid, color: RGBA }', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({ fills: [solid('#00ff00')] });

    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.fills![0]!.paint).toEqual({ type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } });
  });

  it('stores one canonical image fill including adjustments', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));
    await universal.createRectangle({
      fills: [imageFill({
        imageHash: 'sha256:image',
        scaleMode: 'tile',
        tileScale: 2,
        adjustments: { exposure: 0.2, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
      })],
    });

    expect(componentsOf(fake.nodes[0]!).fills![0]!.paint).toEqual({
      type: 'image',
      imageHash: 'sha256:image',
      scaleMode: 'tile',
      tileScale: 2,
      adjustments: { exposure: 0.2, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
    });
  });

  it('renders a radial-gradient fill NATIVELY — the capability figma degrades to Unavailable', async () => {
    // radial is native on crystal (like penpot) — figma would throw Unavailable here.
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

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

    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.fills![0]!.paint.type).toBe('radial-gradient'); // NOT a throw — the win over figma
  });

  it('renders a NON-EMPTY stroke NATIVELY — the capability figma / penpot both defer to Unavailable', async () => {
    // crystal is the ONE host with a real stroke converter: a solid-color stroke
    // maps to a solid-paint crystal stroke. figma and penpot both reject this
    // exact op with a typed Unavailable (no stroke converter yet).
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({ strokes: [stroke({ color: '#000000', width: 2 })] });

    expect(fake.nodes.length).toBe(1);
    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.strokes![0]!.paint.type).toBe('solid');
    expect(comps.strokes![0]!.width).toBe(2); // width carried through
  });

  it('buffers effects NATIVELY onto the insertNode component bag (drop/inner/blur/backgroundBlur all map)', async () => {
    // crystal mirrors @repo/paint's Effect 1:1, so EVERY neutral effect kind maps —
    // including backgroundBlur, which penpot rejects. A fresh NEW-node create rides
    // the effects on the insertNode bag (no per-component updateComponent).
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({
      effects: [
        effect({ type: 'dropShadow', visible: true, radius: 8, color: '#00000040', offset: { x: 2, y: 4 } }),
        effect({ type: 'blur', visible: true, radius: 12 }),
        effect({ type: 'backgroundBlur', visible: true, radius: 5 }),
      ],
    });

    expect(fake.nodes.length).toBe(1);
    expect(fake.updateComponentCalls.length).toBe(0);
    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.effects!.map((e) => e.type)).toEqual(['dropShadow', 'blur', 'backgroundBlur']);
    expect(comps.effects![0]!.radius).toBe(8);
    expect(comps.effects![0]!.offset).toEqual({ x: 2, y: 4 });
    expect(comps.effects![0]!.color).toEqual({ r: 0, g: 0, b: 0, a: 0x40 / 255 });
  });

  it('creates a LINE natively — the primitive penpot rejects with Unavailable', async () => {
    // crystal's node kinds are the neutral kinds 1:1, so `line` is native. penpot
    // has no line primitive and throws Unavailable for the SAME universal call.
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createLine();

    expect(fake.nodes.length).toBe(1);
    expect(fake.nodes[0]!.type).toBe('line');
  });

  it('carries blendMode onto the appearance component (identity string — neutral 16 ⊆ crystal set)', async () => {
    // blendMode routes to the `appearance` component with no converter: the neutral
    // 16 lowercase CSS modes are a subset of crystal's `AppearanceComponent.blendMode`
    // set, so the string passes straight through and rides the insertNode bag.
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({ blendMode: 'multiply' });

    expect(fake.nodes.length).toBe(1);
    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.appearance!.blendMode).toBe('multiply');
  });

  it('carries clipContent onto the children component of a FRAME (container clip toggle)', async () => {
    // clipContent routes to the `children` component — the container's clip toggle.
    // A frame carries a `children` component, so the write is faithful and rides the
    // insertNode bag.
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createFrame({ clipContent: true });

    expect(fake.nodes.length).toBe(1);
    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.children!.clipContent).toBe(true);
  });

  it('rejects a clipContent write on a NON-container (rect) with Unavailable — never a silent no-op', async () => {
    // A hand-crafted set-scalar clipContent targeting a rect: the rect has no
    // `children` component, so native crystal would drop the write. The adapter's
    // container guard throws instead (fires at apply, since container-ness is a
    // live-handle fact — assertScalar passes pre-flight).
    const fake = createFakeCrystal();
    const backend = createCrystalBackend(fake.surface);
    const ref = nodeId('r-1');
    const ops: Operation[] = [
      { kind: 'create', ref, nodeKind: 'rect', config: {} },
      { kind: 'set-scalar', ref, prop: 'clipContent', value: true },
    ];

    await expect(backend.commit('clip a rect', ops)).rejects.toThrow(Unavailable);
    expect(fake.nodes.length).toBe(0); // buffer-then-flush → nothing inserted
  });

  it('carries visible:false / locked:true onto the appearance component', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({ visible: false, locked: true });

    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.appearance!.visible).toBe(false);
    expect(comps.appearance!.locked).toBe(true);
  });

  it('round-trips selection() + hydrate() for a seeded node (crystal type → neutral kind)', async () => {
    const fake = createFakeCrystal();
    fake.seed({
      id: 'seed-1',
      type: 'ellipse',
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
    fake.setSelection(['seed-1']);

    const backend = createCrystalBackend(fake.surface);

    const sel = await backend.selection();
    expect(sel).toEqual([nodeId('seed-1')]);

    const map = await backend.hydrate(sel);
    expect(map.get(sel[0]!)).toEqual({
      id: nodeId('seed-1'),
      kind: 'ellipse',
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
});

describe('createCrystalBackend — node name is carried through insertNode (never silently dropped)', () => {
  it('carries an EXPLICIT name through insertNode', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({ name: 'Hero' });

    expect(fake.nodes).toHaveLength(1);
    // The whole point of the Task-3 fix: name lands on the node, not discarded at flush.
    expect(fake.nodes[0]!.name).toBe('Hero');
  });

  it('carries the DEFAULT name (Rectangle) through insertNode — every create names its node', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle();

    expect(fake.nodes[0]!.name).toBe('Rectangle');
  });

  it('renames an existing node through the canonical updateNode surface', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'a', ...SEED_RECT });
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.edit('Rename', { hydrate: [nodeId('a')] }, (tx) => {
      tx.node(nodeId('a')).name = 'renamed';
      return nodeId('a');
    });

    expect(fake.updateNodeCalls).toEqual([{ nodeId: 'a', patch: { name: 'renamed' } }]);
  });
});

describe('createCrystalBackend — set-fills / set-strokes on an EXISTING node is REPLACE, never a silent append', () => {
  it('replaces fills on an existing node through the canonical replace surface', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'a', ...SEED_RECT });
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.edit('Recolor', { hydrate: [nodeId('a')] }, (tx) => {
      tx.node(nodeId('a')).fills = [solid('#00ff00')];
      return nodeId('a');
    });

    expect(fake.replaceCollectionItemsCalls).toEqual([
      expect.objectContaining({ nodeId: 'a', collection: 'fills', items: expect.any(Array) }),
    ]);
  });

  it('replaces strokes on an existing node', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'a', ...SEED_RECT });
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.edit('Restroke', { hydrate: [nodeId('a')] }, (tx) => {
      tx.node(nodeId('a')).strokes = [stroke({ color: '#000000', width: 1 })];
      return nodeId('a');
    });

    expect(fake.replaceCollectionItemsCalls[0]).toMatchObject({ nodeId: 'a', collection: 'strokes' });
  });

  it('replaces effects on an existing node', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'a', ...SEED_RECT });
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.edit('Reshadow', { hydrate: [nodeId('a')] }, (tx) => {
      tx.node(nodeId('a')).effects = [effect({ type: 'dropShadow', visible: true, radius: 4, color: '#000000' })];
      return nodeId('a');
    });

    expect(fake.replaceCollectionItemsCalls[0]).toMatchObject({ nodeId: 'a', collection: 'effects' });
  });

  it('still lands fills on a NEW node (insertNode component bag = replace on an empty node)', async () => {
    // The regression guard: the honest existing-node refusal must NOT touch the
    // common create path, where fills ride the insertNode bag (a clean replace).
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.createRectangle({ fills: [solid('#00ff00')] });

    const comps = componentsOf(fake.nodes[0]!);
    expect(comps.fills).toHaveLength(1);
    expect(comps.fills![0]!.paint).toEqual({ type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } });
  });
});

describe('createCrystalBackend — text.characters is a READ-ONLY getter (descriptor honesty)', () => {
  it('rejects a hand-crafted set-scalar "characters" write (never a silent no-op)', async () => {
    // `characters` has no entry in crystal's SCALAR_ROUTING allowlist, so the shared
    // engine's atomic pre-flight (adapter.assertScalar) throws — proving the
    // descriptor row does NOT advertise a settable scalar the adapter can't honour.
    const fake = createFakeCrystal();
    fake.seed({ id: 'a', ...SEED_RECT });
    const backend = createCrystalBackend(fake.surface);
    const ops: Operation[] = [{ kind: 'set-scalar', ref: nodeId('a'), prop: 'characters', value: 'hi' }];

    await expect(backend.commit('set characters', ops)).rejects.toThrow(Unavailable);
  });
});

describe('createCrystalBackend — canonical tree and text surfaces', () => {
  it('moves an existing node through moveNode', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'child', ...SEED_RECT });
    fake.seed({ id: 'parent', ...SEED_RECT, type: 'frame' });
    const backend = createCrystalBackend(fake.surface);

    await backend.commit('Move', [
      { kind: 'place-node', ref: nodeId('child'), parent: nodeId('parent'), index: 2 },
    ]);

    expect(fake.moveNodeCalls).toEqual([{ nodeId: 'child', newParentId: 'parent', index: 2 }]);
  });

  it('groups materialized nodes and writes text through the canonical surfaces', async () => {
    const fake = createFakeCrystal();
    const backend = createCrystalBackend(fake.surface);

    await backend.commit('Group and text', [
      { kind: 'create', ref: nodeId('first'), nodeKind: 'rect', config: {} },
      { kind: 'create', ref: nodeId('text'), nodeKind: 'text', config: { characters: 'Hello' } },
      { kind: 'group', ref: nodeId('group'), nodes: [nodeId('first'), nodeId('text')], parent: null },
    ]);

    expect(fake.nodes.some((node) => node.type === 'group')).toBe(true);
    expect(fake.setTextContentCalls).toEqual([
      expect.objectContaining({ text: 'Hello' }),
    ]);
  });
});

describe('the component system on a host with no component outside a set', () => {
  it('materializes a component as a node and combines it into the set that adopts it', async () => {
    const fake = createFakeCrystal();
    const large = nodeId('large');
    const small = nodeId('small');

    await createCrystalBackend(fake.surface).commit('a design system', [
      { kind: 'create-component', ref: large, config: { name: 'Size=Large' } },
      { kind: 'create-component', ref: small, config: { name: 'Size=Small' } },
      { kind: 'create-component-set', ref: nodeId('set'), variants: [large, small], parent: null },
    ]);

    // The two components exist as ordinary nodes first, and ONE command turns
    // them into a set's variants — which is crystal's own `createComponent`.
    expect(fake.createComponentSetCalls).toHaveLength(1);
    expect(fake.createComponentSetCalls[0]).toHaveLength(2);
    expect(fake.nodes.filter((node) => node.type === 'componentSet')).toHaveLength(1);
  });

  it('refuses a component nothing combined, rather than leaving a frame that looks like one', async () => {
    const fake = createFakeCrystal();

    await expect(
      createCrystalBackend(fake.surface).commit('a lonely component', [
        { kind: 'create-component', ref: nodeId('lonely'), config: {} },
      ]),
    ).rejects.toThrow(/a component exists only inside a component set on this host/);
  });

  it('instances a variant against the set it belongs to', async () => {
    const fake = createFakeCrystal();
    const variant = nodeId('variant');

    await createCrystalBackend(fake.surface).commit('place one', [
      { kind: 'create-component', ref: variant, config: {} },
      { kind: 'create-component-set', ref: nodeId('set'), variants: [variant], parent: null },
      { kind: 'create-instance', ref: nodeId('use'), component: variant, config: { x: 40, y: 8 } },
    ]);

    expect(fake.createInstanceCalls).toHaveLength(1);
    const call = fake.createInstanceCalls[0]!;
    // An instance names BOTH: which set it belongs to and which variant of it
    // is active. That is crystal's instance identity, not an implementation detail.
    const set = fake.nodes.find((node) => node.type === 'componentSet');
    expect(call.componentSetId).toBe(set?.id);
    expect(call.variantId).toBe(set?.id === undefined ? undefined : fake.createComponentSetCalls[0]?.[0]);
    expect(call.position).toEqual({ x: 40, y: 8 });
  });

  it('refuses an instance of a node that is not a component', async () => {
    const fake = createFakeCrystal();
    const rect = nodeId('rect');

    await expect(
      createCrystalBackend(fake.surface).commit('place one', [
        { kind: 'create', ref: rect, nodeKind: 'rect', config: {} },
        { kind: 'create-instance', ref: nodeId('use'), component: rect, config: {} },
      ]),
    ).rejects.toThrow(/an instance is made from a component; got "rect"/);
  });
});
