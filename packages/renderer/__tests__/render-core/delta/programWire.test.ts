import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  componentLayerId,
  LocalScene,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { YjsProgramRegistry } from '@repo/engine/programs';
import { uniformValue } from '@repo/shared';
import {
  resolveProgramInputs,
  type ProgramDefinition,
  type ProgramInputValue,
} from '@repo/paint';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { RenderCoreGraphBinding } from '../../../src/render-core/engine/RenderCoreGraphBinding';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import {
  EFFECT_TYPES,
  HEADER_SIZE,
  OPS,
  PAINT_TYPES,
  RECORD_TAG_V2_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const WAVE: ProgramDefinition = {
  id: 'wave',
  name: 'Wave',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(1); }',
  inputs: [
    {
      name: 'speed',
      label: 'Speed',
      type: 'number',
      min: 0,
      max: 10,
      default: 1,
    },
    { name: 'tint', label: 'Tint', type: 'color', default: [1, 0, 0, 1] },
    { name: 'origin', label: 'Origin', type: 'point', default: [0.5, 0.25] },
    { name: 'on', label: 'On', type: 'toggle', default: true },
  ],
};
const GLOW: ProgramDefinition = {
  id: 'glow',
  name: 'Glow',
  role: 'effect',
  source:
    'uniform shader content; half4 main(float2 p) { return content.eval(p); }',
  inputs: [
    {
      name: 'amount',
      label: 'Amount',
      type: 'number',
      min: 0,
      max: 1,
      default: 0.5,
    },
  ],
  bleed: 8,
};
const RED = { r: 1, g: 0, b: 0, a: 1 };
const BOX = { x: 0, y: 0, width: 100, height: 60, rotation: 0 };

function programFill(
  programId: string,
  inputs: Record<string, ProgramInputValue> = {},
) {
  return {
    paint: { type: 'program' as const, programId, inputs },
    opacity: 1,
    visible: true,
  };
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

function setup(definitions: readonly ProgramDefinition[] = [WAVE, GLOW]) {
  const graph = createStandaloneSceneGraph();
  const ydoc = new Y.Doc();
  const programs = new YjsProgramRegistry(
    ydoc,
    ydoc.getMap('programs'),
    'test',
  );
  for (const def of definitions) programs.upsert(def);
  const changed: string[][] = [];
  const serializer = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      definitions: programs,
      onDefinitionsChange: (nodeIds) => changed.push([...nodeIds]),
    },
  );
  disposers.push(() => serializer.dispose());
  const pool = new DecodedPoolV2();
  const shape = (id: string) => pool.get(serializer.internedId(id)!)!;
  return { graph, programs, serializer, pool, shape, changed };
}

describe('delta wire — program paints and effects', () => {
  it('encodes a program fill with flattened knobs in spec order', () => {
    const f = setup();
    const inputs = { on: false, speed: 20, tint: [0, 0.5, 1, 1] };
    const rect = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave', inputs)] },
      strokes: {
        strokes: [
          {
            paint: { type: 'program', programId: 'wave', inputs: {} },
            weight: uniformValue(2),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      },
    });
    f.graph.addNode(rect);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());

    const knobs = [10, 0, 0.5, 1, 1, 0.5, 0.25, 0];
    expect(knobs).toEqual(resolveProgramInputs(WAVE, inputs));
    const fill = f.shape(rect.id).fills[0]!;
    expect(fill.visible).toBe(true);
    expect(fill.paint).toEqual({
      type: PAINT_TYPES.program,
      program: { wireId: 1, knobs },
    });
    expect(f.shape(rect.id).strokes[0]!.paint).toEqual({
      type: PAINT_TYPES.program,
      program: { wireId: 1, knobs: resolveProgramInputs(WAVE, {}) },
    });
  });

  it('encodes a program effect as the effect header followed by its payload', () => {
    const f = setup();
    const rect = createNode('rect', {
      transform: BOX,
      effects: {
        effects: [
          { type: 'blur', visible: true, radius: 4 },
          {
            type: 'program',
            programId: 'glow',
            inputs: { amount: 0.75 },
            visible: true,
          },
          {
            type: 'dropShadow',
            visible: true,
            radius: 2,
            color: RED,
            offset: { x: 1, y: 2 },
          },
        ],
      },
    });
    f.graph.addNode(rect);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());

    const effects = f.shape(rect.id).effects;
    expect(effects.map((e) => e.type)).toEqual([
      EFFECT_TYPES.blur,
      EFFECT_TYPES.program,
      EFFECT_TYPES.dropShadow,
    ]);
    expect(effects[1]).toMatchObject({
      visible: true,
      program: { wireId: 1, knobs: [0.75] },
    });
    expect(effects[0]!.program).toBeNull();
    expect(effects[2]!.radius).toBe(2);
  });

  it('program wire ids survive a bulk', () => {
    const f = setup([WAVE, { ...WAVE, id: 'ripple' }]);
    const first = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave')] },
    });
    f.graph.addNode(first);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());
    expect(f.shape(first.id).fills[0]!.paint).toMatchObject({
      program: { wireId: 1 },
    });

    f.graph.removeNode(first.id);
    const second = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('ripple')] },
    });
    const third = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave')] },
    });
    f.graph.addNode(second);
    f.graph.addNode(third);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());

    // The bulk restarted the NODE ids; the program numbering render-core
    // registered definitions under did not.
    expect(f.serializer.internedId(second.id)).toBe(1);
    expect(f.shape(second.id).fills[0]!.paint).toMatchObject({
      program: { wireId: 2 },
    });
    expect(f.shape(third.id).fills[0]!.paint).toMatchObject({
      program: { wireId: 1 },
    });
  });

  it('usage with a missing definition is skipped', () => {
    const f = setup([]);
    const rect = createNode('rect', {
      transform: BOX,
      fills: {
        fills: [
          programFill('nowhere'),
          { paint: { type: 'solid', color: RED }, opacity: 1, visible: true },
        ],
      },
      effects: {
        effects: [
          { type: 'program', programId: 'nowhere', inputs: {}, visible: true },
          { type: 'blur', visible: true, radius: 4 },
        ],
      },
    });
    f.graph.addNode(rect);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());

    // Nothing of the usage draws, and every other item keeps its engine index.
    const { fills, effects } = f.shape(rect.id);
    expect(fills).toHaveLength(2);
    expect(fills[0]!.visible).toBe(false);
    expect(fills[0]!.paint.type).not.toBe(PAINT_TYPES.program);
    expect(fills[1]).toMatchObject({
      visible: true,
      paint: { type: PAINT_TYPES.solid },
    });
    expect(effects).toHaveLength(2);
    expect(effects[0]).toMatchObject({ visible: false, program: null });
    expect(effects[1]).toMatchObject({
      visible: true,
      type: EFFECT_TYPES.blur,
    });
  });

  it('a definition that arrives after its usage re-encodes the users', () => {
    const f = setup([]);
    const user = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave', { speed: 3 })] },
    });
    const bystander = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('other')] },
    });
    f.graph.addNode(user);
    f.graph.addNode(bystander);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());
    expect(f.shape(user.id).fills[0]!.visible).toBe(false);

    f.programs.upsert(WAVE);
    expect(f.changed).toEqual([[user.id]]);
    applyDeltaV2ToPool(
      f.pool,
      f.serializer.serializeIncremental(new Set(f.changed[0])),
    );
    expect(f.shape(user.id).fills[0]).toMatchObject({
      visible: true,
      paint: {
        type: PAINT_TYPES.program,
        program: { wireId: 1, knobs: resolveProgramInputs(WAVE, { speed: 3 }) },
      },
    });

    // A changed definition re-flattens the same usage against the new inputs.
    f.programs.upsert({ ...WAVE, inputs: WAVE.inputs.slice(0, 1) });
    expect(f.changed.at(-1)).toEqual([user.id]);
    applyDeltaV2ToPool(
      f.pool,
      f.serializer.serializeIncremental(new Set([user.id])),
    );
    expect(f.shape(user.id).fills[0]!.paint).toMatchObject({
      program: { wireId: 1, knobs: [3] },
    });
  });

  it('a removed node stops being a user of its program', () => {
    const f = setup([]);
    const user = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave')] },
    });
    f.graph.addNode(user);
    applyDeltaV2ToPool(f.pool, f.serializer.serializeBulk());
    f.graph.removeNode(user.id);
    applyDeltaV2ToPool(
      f.pool,
      f.serializer.serializeIncremental(new Set([user.id])),
    );

    f.programs.upsert(WAVE);
    expect(f.changed).toEqual([]);
  });

  it('instance override sections carry program items at their engine index', () => {
    const f = setup();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    f.graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    f.graph.addNode(variant, set.id);
    const layer = componentLayerId('layer');
    const child = createTestNode('rect', {
      componentLayer: { id: layer },
      fills: {
        fills: [
          { paint: { type: 'solid', color: RED }, opacity: 1, visible: true },
        ],
      },
    });
    child.id = 'child';
    f.graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: BOX,
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [layer],
          property: {
            kind: 'component-field',
            component: 'fills',
            path: ['fills'],
          },
          value: {
            kind: 'value',
            value: [
              programFill('wave', { speed: 4 }),
              {
                paint: { type: 'solid', color: RED },
                opacity: 1,
                visible: true,
              },
            ],
          },
        },
      ],
    };
    f.graph.addNode(instance);
    const serializer = new DeltaSerializerV2(
      f.graph,
      new LocalScene(f.graph),
      { pageId: 'page', components: createTestComponentIndex(f.graph) },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { definitions: f.programs },
    );
    disposers.push(() => serializer.dispose());
    applyDeltaV2ToPool(f.pool, serializer.serializeBulk());

    const record = f.pool
      .get(serializer.internedId(instance.id)!)!
      .instanceOverrides!.records.find(
        (r) => r.sourceId === serializer.internedId(child.id),
      )!;
    expect(record.fills).toHaveLength(2);
    expect(record.fills[0]!.paint).toEqual({
      type: PAINT_TYPES.program,
      program: { wireId: 1, knobs: resolveProgramInputs(WAVE, { speed: 4 }) },
    });
    expect(record.fills[1]!.paint).toMatchObject({ type: PAINT_TYPES.solid });
  });
});

describe('graph binding — program definitions from the state provider', () => {
  it('a usage drawn before its definition carries the program paint in the next delta', () => {
    const graph = createStandaloneSceneGraph();
    const ydoc = new Y.Doc();
    const programs = new YjsProgramRegistry(
      ydoc,
      ydoc.getMap('programs'),
      'test',
    );
    const rect = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave', { speed: 2 })] },
    });
    graph.addNode(rect);

    const buffers: ArrayBuffer[] = [];
    const core = {
      applyDeltas(buffer: ArrayBuffer) {
        buffers.push(buffer);
        return 0;
      },
    } as unknown as RenderCoreHost;
    const dirtied: string[][] = [];
    const binding = new RenderCoreGraphBinding({
      getCore: () => core,
      isDestroyed: () => false,
      isReloadRequired: () => false,
      markDirty() {},
      requestComposition() {},
      requestRender() {},
      markNodesDirty: (nodeIds) => dirtied.push([...nodeIds]),
      requestSceneStreamFrame() {},
      resetPushMemory() {},
      resolveAssetBytes: () => null,
      signalReloadRequired() {},
    });
    const localScene = new LocalScene(graph);
    const context = {
      localScene,
      state: {
        getActivePageId: () => 'page',
        getComponentIndex: () => createTestComponentIndex(graph),
        getProgramDefinitions: () => programs,
      },
      requestRender() {},
    } as unknown as SharedEngineContext;
    binding.initialize(context, graph);
    disposers.push(() => binding.destroy());

    const pool = new DecodedPoolV2();
    binding.pushDelta();
    applyDeltaV2ToPool(pool, buffers.at(-1)!);
    const shape = () =>
      pool
        .sortedIds()
        .map((id) => pool.get(id)!)
        .find((s) => s.fills.length > 0)!;
    expect(shape().fills[0]!.visible).toBe(false);

    programs.upsert(WAVE);
    expect(dirtied).toEqual([[rect.id]]);
    binding.pushDelta(new Set(dirtied[0]));
    applyDeltaV2ToPool(pool, buffers.at(-1)!);
    expect(shape().fills[0]).toMatchObject({
      visible: true,
      paint: {
        type: PAINT_TYPES.program,
        program: { wireId: 1, knobs: resolveProgramInputs(WAVE, { speed: 2 }) },
      },
    });
  });
});

function recordOps(buffer: ArrayBuffer): number[] {
  const view = new DataView(buffer);
  const result: number[] = [];
  for (let cursor = HEADER_SIZE; cursor < buffer.byteLength; ) {
    result.push(view.getUint8(cursor));
    cursor += RECORD_TAG_V2_SIZE + view.getUint32(cursor + 4, true);
  }
  return result;
}

describe('program definition changes — fix round 1', () => {
  it('re-installs a foreign-page component source instead of removing it', () => {
    const consumer = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'foreign-variant', variantAxes: [] },
    });
    set.id = 'foreign-set';
    source.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      fills: { fills: [programFill('wave', { speed: 5 })] },
    });
    variant.id = 'foreign-variant';
    source.addNode(variant, set.id);
    const instance = createInstanceNode({
      transform: BOX,
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'consumer-instance';
    consumer.addNode(instance);
    const components: ComponentIndexReader = {
      // The set resolves from the consumer page and at its own address.
      resolveComponentSet: ({ pageId, nodeId }) =>
        (pageId === 'consumer' || pageId === 'source') && nodeId === set.id
          ? {
              address: { pageId: 'source', nodeId: set.id },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? source.getNode(variant.id)
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [{ pageId: 'consumer', nodeId: instance.id }],
    };
    const ydoc = new Y.Doc();
    const programs = new YjsProgramRegistry(
      ydoc,
      ydoc.getMap('programs'),
      'test',
    );
    const dirtied: string[] = [];
    let foreignChanges = 0;
    const serializer = new DeltaSerializerV2(
      consumer,
      new LocalScene(consumer),
      { pageId: 'consumer', components },
      () => foreignChanges++,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        definitions: programs,
        onDefinitionsChange: (ids) => dirtied.push(...ids),
      },
    );
    disposers.push(() => serializer.dispose());
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const variantWireId = serializer.internedId(variant.id)!;
    expect(pool.get(variantWireId)!.fills[0]!.visible).toBe(false);

    programs.upsert(WAVE);
    // The variant lives on another page: it is not this page's to dirty.
    expect(dirtied).toEqual([]);
    expect(foreignChanges).toBe(1);
    const delta = serializer.serializeIncremental(new Set(dirtied));
    expect(recordOps(delta)).not.toContain(OPS.REMOVE);
    applyDeltaV2ToPool(pool, delta);
    expect(serializer.internedId(variant.id)).toBe(variantWireId);
    expect(pool.get(variantWireId)!.fills[0]).toMatchObject({
      visible: true,
      paint: {
        type: PAINT_TYPES.program,
        program: { wireId: 1, knobs: resolveProgramInputs(WAVE, { speed: 5 }) },
      },
    });
  });

  it('re-encodes a LocalScene ghost when its definition arrives', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ydoc = new Y.Doc();
    const programs = new YjsProgramRegistry(
      ydoc,
      ydoc.getMap('programs'),
      'test',
    );
    const dirtied: string[] = [];
    const serializer = new DeltaSerializerV2(
      graph,
      local,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        definitions: programs,
        onDefinitionsChange: (ids) => dirtied.push(...ids),
      },
    );
    disposers.push(() => serializer.dispose());
    const pool = new DecodedPoolV2();
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const ghost = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave')] },
    });
    local.forOwner('test-preview').addGhost(ghost, null);
    applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set()));
    const ghostWireId = serializer.internedId(ghost.id)!;
    expect(pool.get(ghostWireId)!.fills[0]!.visible).toBe(false);

    programs.upsert(WAVE);
    expect(dirtied).toEqual([ghost.id]);
    applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set(dirtied)));
    expect(pool.get(ghostWireId)!.fills[0]).toMatchObject({
      visible: true,
      paint: { type: PAINT_TYPES.program },
    });
  });

  it('a disposed serializer no longer hears its program lookup', () => {
    const f = setup([]);
    const rect = createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave')] },
    });
    f.graph.addNode(rect);
    f.serializer.serializeBulk();
    let listeners = 0;
    const lookup = {
      get: (id: string) => f.programs.get(id),
      subscribe: (listener: (ids: readonly string[]) => void) => {
        listeners++;
        const off = f.programs.subscribe(listener);
        return () => {
          listeners--;
          off();
        };
      },
    };
    const changed: string[] = [];
    const serializer = new DeltaSerializerV2(
      f.graph,
      new LocalScene(f.graph),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        definitions: lookup,
        onDefinitionsChange: (ids) => changed.push(...ids),
      },
    );
    serializer.serializeBulk();
    expect(listeners).toBe(1);
    serializer.dispose();
    expect(listeners).toBe(0);
    f.programs.upsert(WAVE);
    expect(changed).toEqual([]);
  });
});

it('resolves each program usage once per record', () => {
  const graph = createStandaloneSceneGraph();
  let lookups = 0;
  const lookup = {
    get: (id: string) => {
      lookups++;
      return id === WAVE.id ? WAVE : id === GLOW.id ? GLOW : undefined;
    },
    subscribe: () => () => {},
  };
  graph.addNode(
    createNode('rect', {
      transform: BOX,
      fills: { fills: [programFill('wave')] },
      effects: {
        effects: [
          { type: 'program', programId: 'glow', inputs: {}, visible: true },
        ],
      },
    }),
  );
  const serializer = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { definitions: lookup },
  );
  disposers.push(() => serializer.dispose());
  serializer.serializeBulk();
  // One read per usage, shared by measuring, the drawable check and writing.
  expect(lookups).toBe(2);
});
