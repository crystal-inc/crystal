// @vitest-environment jsdom
import {
  nodeSceneTargets,
  resolveSceneTarget,
  variantAxisId,
} from '@repo/engine/scene';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type {
  SelectionChangedEvent,
  WorkspaceSurface,
} from '@repo/workspace/surface';
import { createTestNode } from '@repo/engine/testing';
import { perCornerValue, uniformValue } from '@repo/shared';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import * as actions from '@/features/editor/core/operations';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import {
  baseNodeToCrystalRich,
  createPluginBackend,
  normalizeCrystalInsertNode,
} from '@/features/plugin-host/core/pluginBackend';
import {
  openPluginSession,
  type FigmaSessionLike,
  type OpenPluginSessionOptions,
  type PenpotSessionLike,
  type PluginModule,
} from '@crystal/universal-plugin/session';
import {
  colorVariable,
  linearGradient,
  nodeId,
  variableRef,
  variableSetRef,
  type DegradeWarning,
  type HostId,
  Unavailable,
} from '@crystal/universal-plugin';
import { createCrystalRpcBackend } from '@crystal/universal-plugin/crystal';
import type { InstalledPluginArtifact } from '@crystal/plugin-runtime';
import { createPluginRpcDispatcher } from '@/features/plugin-host/core/rpcDispatcher';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const selectionState = (ids: Iterable<string> = []) => ({
  selection: createSceneSelection(nodeSceneTargets(ids)),
  hoveredTarget: null,
});

function openPlugin(
  module: PluginModule,
  host: HostId,
  surface: WorkspaceSurface,
  opts: OpenPluginSessionOptions & {
    pluginId?: string;
    doc?: WorkspaceDoc;
  } = {},
) {
  const { pluginId, doc, ...sessionOptions } = opts;
  return openPluginSession(
    createPluginBackend(surface, {
      pluginId,
      doc,
      signal: sessionOptions.signal,
    }),
    host,
    module,
    sessionOptions,
  );
}

/** A push-driven AsyncIterable per event stream (only selectionChanged is exercised). */
function pushable<T>() {
  const waiters: Array<(r: IteratorResult<T>) => void> = [];
  const queue: T[] = [];
  let done = false;
  const finish = (): void => {
    done = true;
    while (waiters.length)
      waiters.shift()!({ value: undefined as never, done: true });
  };
  return {
    push(v: T): void {
      const w = waiters.shift();
      if (w) w({ value: v, done: false });
      else queue.push(v);
    },
    iterable(signal?: AbortSignal): AsyncIterable<T> {
      return {
        [Symbol.asyncIterator](): AsyncIterator<T> {
          if (signal) signal.addEventListener('abort', finish, { once: true });
          return {
            next: () =>
              queue.length
                ? Promise.resolve({ value: queue.shift()!, done: false })
                : done
                  ? Promise.resolve({ value: undefined as never, done: true })
                  : new Promise((res) => waiters.push(res)),
            return: () => {
              finish();
              return Promise.resolve({ value: undefined as never, done: true });
            },
          };
        },
      };
    },
  };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
async function settle(pred: () => boolean, tries = 60): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (pred()) return;
    await tick();
  }
}

const cornerRadiusCases = [
  {
    label: 'uniform Crystal radius',
    value: 8,
    expected: uniformValue(8),
  },
  {
    label: 'named per-corner Crystal bag',
    value: [1, 2, 3, 4] as [number, number, number, number],
    expected: perCornerValue({
      topLeft: 1,
      topRight: 2,
      bottomRight: 3,
      bottomLeft: 4,
    }),
  },
];

describe('normalizeCrystalInsertNode', () => {
  it('keeps malformed node geometry a structured failure at the plugin boundary', () => {
    const transform = { x: 0, y: 0, width: 100, height: 80, rotation: 0 };
    const nodes = [
      { type: 'rect', components: {} },
      {
        type: 'rect',
        components: {
          transform: { ...transform, width: Number.POSITIVE_INFINITY },
        },
      },
      {
        type: 'rect',
        components: {
          transform: {
            ...transform,
            get width(): number {
              throw new Error('cannot read width');
            },
          },
        },
      },
      {
        type: 'rect',
        components: {
          get transform(): never {
            throw new Error('cannot read components.transform');
          },
        },
      },
    ];
    for (const node of nodes) {
      expect(
        normalizeCrystalInsertNode({ parentId: null, node } as never),
      ).toEqual({
        ok: false,
        error: {
          code: 'invalid-node-geometry',
          message: expect.any(String),
        },
      });
    }
  });

  it('refuses a program usage the shared validator refuses at the host boundary', () => {
    const transform = { x: 0, y: 0, width: 10, height: 10, rotation: 0 };
    const node = (components: Record<string, unknown>) =>
      ({
        parentId: null,
        node: { type: 'rect', components: { transform, ...components } },
      }) as never;
    const badPaint = {
      type: 'program',
      programId: 'p',
      inputs: { 'my speed': 1 },
    };
    expect(
      normalizeCrystalInsertNode(
        node({ fills: [{ paint: badPaint, opacity: 1, visible: true }] }),
      ),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'invalid-program-usage',
        message: expect.stringMatching(/my speed/),
      },
    });
    expect(
      normalizeCrystalInsertNode(
        node({
          effects: [
            {
              type: 'program',
              programId: 'p',
              inputs: { 'my speed': 1 },
              visible: true,
            },
          ],
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: 'invalid-program-usage' } });
    expect(
      normalizeCrystalInsertNode(
        node({
          fills: [
            {
              paint: { ...badPaint, inputs: { speed: 1 } },
              opacity: 1,
              visible: true,
            },
          ],
        }),
      ),
    ).toMatchObject({ ok: true });
  });
});

describe('createPluginBackend / openPlugin: a real plugin over a WorkspaceTesting doc', () => {
  let doc: WorkspaceDoc;
  let selectionStream: ReturnType<typeof pushable<SelectionChangedEvent>>;
  let surface: WorkspaceSurface;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `plug-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const pageId = doc.getPages()[0]!.id;
    useActivePageStore.setState({ activePageId: pageId });
    useSceneStore.setState({ graph: doc.getPage(pageId)!.sceneGraph });
    useSelectionStore.setState(selectionState());

    selectionStream = pushable<SelectionChangedEvent>();
    const empty = pushable<never>();
    const events = {
      selectionChanged: (opts?: { signal?: AbortSignal }) =>
        selectionStream.iterable(opts?.signal),
      pageChanged: (opts?: { signal?: AbortSignal }) =>
        empty.iterable(opts?.signal),
      nodeAdded: (_f?: unknown, opts?: { signal?: AbortSignal }) =>
        empty.iterable(opts?.signal),
      nodeChanged: (_f?: unknown, opts?: { signal?: AbortSignal }) =>
        empty.iterable(opts?.signal),
      nodeRemoved: (_f?: unknown, opts?: { signal?: AbortSignal }) =>
        empty.iterable(opts?.signal),
    };

    const actual = createWorkspaceSurface(
      doc,
      presenceProvider,
      new AbortController().signal,
    );
    surface = { ...actual, events: { ...actual.events, ...events } };
  });

  it.each(['before hydration', 'during flush'] as const)(
    'keeps plugin reads and writes on the acquired page when the active page changes %s',
    async (when) => {
      const { id: pageId, sceneGraph: graph } = doc.getPages()[0]!;
      const frame = createTestNode('frame');
      const rect = createTestNode('rect');
      const text = createTestNode('text');
      const removed = createTestNode('ellipse');
      rect.components.fills = {
        fills: [
          {
            paint: { type: 'program', programId: 'p', inputs: {} },
            opacity: 1,
            visible: true,
            referenceId: 'program-fill',
          },
        ],
      };
      graph.addNode(frame);
      graph.addNode(rect);
      graph.addNode(text);
      graph.addNode(removed);
      const { setId } = (await createComponent({ nodeIds: [frame.id] })).data!;
      const { defId } = (
        await actions.addComponentProperty({
          setId,
          name: 'Title',
          type: 'text',
          defaultValue: 'Old',
        })
      ).data!;
      const { instanceId } = (
        await createInstance({
          componentSetId: setId,
          position: { x: 900, y: 0 },
        })
      ).data!;
      const otherPageId = await doc.atomic('Add page', () =>
        doc.addPage('Other'),
      );
      const otherGraph = doc.getPage(otherPageId)!.sceneGraph;
      const switchPage = () => {
        useActivePageStore.setState({ activePageId: otherPageId });
        useSceneStore.setState({ graph: otherGraph });
      };
      const actual = createWorkspaceSurface(
        doc,
        presenceProvider,
        new AbortController().signal,
      );
      const snapshot = vi.spyOn(actual.reads, 'snapshot');
      const backend = createPluginBackend(
        {
          ...actual,
          transact: (label, run) =>
            actual.transact(label, (bound, reads) => {
              if (when === 'before hydration') switchPage();
              return run(
                {
                  ...bound,
                  async insertNode(input) {
                    const result = await bound.insertNode(input);
                    if (when === 'during flush') switchPage();
                    return result;
                  },
                },
                reads,
              );
            }),
        },
        { doc },
      );
      const instance = nodeId(instanceId);
      const container = nodeId('temporary-frame');
      const child = nodeId(rect.id);
      const undoCount = doc.undo.undoStackLength;
      await expect(
        backend.commit('Edit the acquired page', [
          {
            kind: 'create',
            ref: container,
            nodeKind: 'frame',
            config: { name: 'Earlier edit' },
          },
          {
            kind: 'set-component-property',
            ref: instance,
            defId,
            value: 'New',
          },
          { kind: 'place-node', ref: child, parent: container },
          {
            kind: 'set-fills',
            ref: child,
            value: [{ type: 'solid', color: '#0000ff' }],
          },
          { kind: 'set-scalar', ref: child, prop: 'opacity', value: 0.5 },
          { kind: 'set-text', ref: nodeId(text.id), characters: 'Updated' },
          { kind: 'remove', ref: nodeId(removed.id) },
        ]),
      ).resolves.toEqual([
        expect.objectContaining({ field: 'textStructure', ref: text.id }),
      ]);
      expect(snapshot).not.toHaveBeenCalled();
      const edited = graph.getNode(rect.id);
      expect(graph.getNode(edited!.parentId!)?.name).toBe('Earlier edit');
      expect(edited?.components.fills?.fills).toEqual([
        rect.components.fills.fills[0],
        expect.objectContaining({
          paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
        }),
      ]);
      expect(edited?.components.appearance.opacity).toBe(0.5);
      expect(graph.readTextBody(text.id)?.content).toEqual([
        expect.objectContaining({
          content: [{ type: 'text', text: 'Updated' }],
        }),
      ]);
      expect(graph.getNode(removed.id)).toBeUndefined();
      expect(await backend.hydrate([instance])).toEqual(new Map());
      expect(otherGraph.getRootIds()).toHaveLength(0);
      expect(doc.undo.undoStackLength).toBe(undoCount + 1);
      expect(doc.undo.peekUndoLabel()).toBe('Edit the acquired page');

      useActivePageStore.setState({ activePageId: pageId });
      useSceneStore.setState({ graph });
      const readTitle = async () =>
        (await backend.getNodeRich(instance))?.componentProperties?.[defId]
          ?.value;
      expect(await readTitle()).toBe('New');
      doc.undo.undo();
      expect(await readTitle()).toBe('Old');
      expect(graph.getNode(rect.id)?.parentId).toBeNull();
      expect(graph.getNode(removed.id)).toBeDefined();
    },
  );

  it('the shipped real surface commits actual neutral plugin nodes and tokens under one batch origin', async () => {
    const lifetime = new AbortController();
    const actual = createWorkspaceSurface(
      doc,
      presenceProvider,
      lifetime.signal,
    );
    const backend = createPluginBackend(actual, {
      doc,
      signal: lifetime.signal,
    });
    const frame = nodeId('actual-golden-frame');
    const title = nodeId('actual-golden-title');
    const set = variableSetRef('actual-golden-set');
    try {
      await backend.commit('Actual Golden composition', [
        {
          kind: 'create',
          ref: frame,
          nodeKind: 'frame',
          config: {
            name: 'Actual golden frame',
            x: 0,
            y: 0,
            width: 320,
            height: 180,
            rotation: 0,
          },
        },
        {
          kind: 'create',
          ref: title,
          nodeKind: 'text',
          config: {
            name: 'Actual golden title',
            x: 24,
            y: 24,
            width: 100,
            height: 20,
            rotation: 0,
            characters: 'Universal plugin',
          },
        },
        { kind: 'place-node', ref: title, parent: frame },
        {
          kind: 'create-variable-set',
          ref: set,
          name: 'Actual golden variables',
        },
        {
          kind: 'create-variable',
          ref: variableRef('actual-spacing'),
          set,
          name: 'spacing/base',
          value: { type: 'number', value: 8 },
        },
      ]);
      const graph = doc.getPages()[0]!.sceneGraph;
      const nodes = [...graph.getAllNodes().values()];
      const realFrame = nodes.find(
        (node) => node.name === 'Actual golden frame',
      );
      const realTitle = nodes.find(
        (node) => node.name === 'Actual golden title',
      );
      expect(realFrame).toBeDefined();
      expect(realTitle?.parentId).toBe(realFrame!.id);
      expect(doc.undo.undoStackLength).toBe(1);
      expect(doc.undo.peekUndoLabel()).toBe('Actual Golden composition');
      expect(doc.undo.undoEntries().at(-1)?.meta.get('origin')).toMatchObject({
        kind: 'local',
        ownerId: 'workspace-surface',
        sequence: 1,
      });
      doc.undo.undo();
      expect([...graph.getAllNodes().values()]).toHaveLength(0);
    } finally {
      lifetime.abort();
    }
  });

  it('reads the real selection (R1) and writes; each action is ONE undo entry', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;

    // Seed a node and select it, so the plugin has something REAL to read.
    const seed = createTestNode('frame');
    seed.name = 'Seed';
    graph.addNode(seed);
    useSelectionStore.setState(selectionState([seed.id]));

    const baseUndo = doc.undo.undoStackLength;

    let seenSelectionName: string | undefined;
    await openPlugin(
      {
        main(api) {
          const figma = api as FigmaSessionLike;
          // READ (R1): the plugin sees the real, selected seed node.
          seenSelectionName = figma.currentPage.selection[0]?.name;
          // WRITE: creates a rect → lands as the 'plugin: run' action.
          figma.createRectangle();
          // react to selection changes, each firing its OWN action.
          figma.on('selectionchange', () => {
            figma.createRectangle();
          });
        },
      },
      'figma',
      surface,
    );

    // R1 read round-tripped through the real doc.
    expect(seenSelectionName).toBe('Seed');

    // main() wrote a rect + it committed as ONE undo entry.
    const afterRun = [...graph.getAllNodes().values()];
    expect(afterRun.filter((n) => n.type === 'rect')).toHaveLength(1);
    expect(doc.undo.undoStackLength).toBe(baseUndo + 1);

    // a selection change fires the handler → a SECOND rect + a SECOND undo entry.
    useSelectionStore.setState(selectionState());
    selectionStream.push({
      kind: 'selectionChanged',
      selectedIds: [],
      hoveredId: null,
    });
    await settle(() => doc.undo.undoStackLength === baseUndo + 2);

    expect(
      [...graph.getAllNodes().values()].filter((n) => n.type === 'rect'),
    ).toHaveLength(2);
    expect(doc.undo.undoStackLength).toBe(baseUndo + 2);

    // and one undo reverts exactly the last action (the second rect).
    doc.undo.undo();
    expect(
      [...graph.getAllNodes().values()].filter((n) => n.type === 'rect'),
    ).toHaveLength(1);
  });

  it('creates internal gradient-stop identities without exposing them to plugin code', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    await openPlugin(
      {
        main(api) {
          const figma = api as FigmaSessionLike;
          const rect = figma.createRectangle();
          rect.fills = [
            {
              type: 'GRADIENT_LINEAR',
              gradientTransform: [
                [1, 0, 0],
                [0, 1, 0],
              ],
              gradientStops: [
                { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
              ],
            },
          ];
        },
      },
      'figma',
      surface,
    );

    const rect = [...graph.getAllNodes().values()].find(
      (node) => node.type === 'rect',
    )!;
    const paint = rect.components.fills?.fills[0]?.paint;
    expect(paint?.type).toBe('linear-gradient');
    if (paint?.type !== 'linear-gradient')
      throw new Error('expected internal gradient');
    expect(paint.stops.map((stop) => stop.id)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    expect(new Set(paint.stops.map((stop) => stop.id)).size).toBe(2);

    const pluginNode = (await createPluginBackend(surface).findAll()).find(
      (node) => node.id === rect.id,
    )!;
    const observedStop: unknown = (pluginNode.fills[0] as { stops: unknown[] })
      .stops[0];
    expect(observedStop).not.toHaveProperty('id');
  });

  it('does not share program paint inputs with the plugin snapshot', () => {
    const rect = createTestNode('rect');
    rect.components.fills = {
      fills: [
        {
          paint: {
            type: 'program',
            programId: 'p',
            inputs: { origin: [1, 2] },
          },
          opacity: 1,
          visible: true,
        },
      ],
    };

    const rich = baseNodeToCrystalRich(rect, []);
    const exposed = (
      rich.fills[0]!.paint as unknown as { inputs: { origin: number[] } }
    ).inputs.origin;
    exposed[0] = 99;

    expect(rect.components.fills!.fills[0]!.paint).toMatchObject({
      inputs: { origin: [1, 2] },
    });
  });

  it('skips a property the instance lacks with a warning, and commits the rest of the action', async () => {
    const pageId = doc.getPages()[0]!.id;
    const graph = doc.getPage(pageId)!.sceneGraph;
    const sizeAxis = variantAxisId('axis-size');
    const frame = createTestNode('frame');
    graph.addNode(frame);
    const component = await createComponent({ nodeIds: [frame.id] });
    const setId = component.data!.setId;
    const smallId = component.data!.variantIds[0]!;
    const largeId = (await addVariant({ setId })).data!.variantId;
    await doc.atomic('size axis', () => {
      graph.updateComponent(setId, 'componentSet', {
        defaultVariantId: smallId,
        variantAxes: [
          {
            id: sizeAxis,
            name: 'Size',
            values: ['Small', 'Large'],
            defaultValue: 'Small',
          },
        ],
      });
      graph.updateComponent(smallId, 'componentVariant', {
        coordinates: { [sizeAxis]: 'Small' },
      });
      graph.updateComponent(largeId, 'componentVariant', {
        coordinates: { [sizeAxis]: 'Large' },
      });
    });
    const instanceId = (
      await createInstance({
        componentSetId: setId,
        position: { x: 900, y: 0 },
      })
    ).data!.instanceId;
    useSelectionStore.setState(selectionState([instanceId]));
    const baseUndo = doc.undo.undoStackLength;

    let seen: Record<string, string> | undefined;
    let shown: Record<string, string> | undefined;
    const warnings: DegradeWarning[] = [];
    await openPlugin(
      {
        main(api) {
          const figma = api as FigmaSessionLike;
          const node = figma.currentPage.selection[0] as unknown as {
            name: string;
            opacity: number;
            variantProperties: Record<string, string>;
            setProperties(values: Record<string, string>): void;
          };
          seen = node.variantProperties;
          // One call mixing a property the component lacks with a valid one:
          // nothing throws, the valid entry lands, the other is skipped.
          node.setProperties({ Color: 'Red', [sizeAxis]: 'Large' });
          shown = node.variantProperties;
          node.name = 'Big button';
          node.opacity = 0.5;
          figma.createRectangle().name = 'Note';
        },
      },
      'figma',
      surface,
      { doc, onDegrade: (warning) => warnings.push(warning) },
    );

    expect(seen).toEqual({ [sizeAxis]: 'Small' });
    expect(shown).toEqual({ [sizeAxis]: 'Large' });
    expect(warnings).toEqual([
      expect.objectContaining({
        field: 'componentProperty',
        reason: 'the component has no property "Color"',
        host: 'crystal',
      }),
    ]);
    // An instance's own edits are overrides: read the instance as it shows.
    const instance = resolveSceneTarget({
      pageId,
      graph,
      components: doc.componentIndex,
      target: { kind: 'node', nodeId: instanceId },
    })!.node;
    expect(instance.components.instance!.variantId).toBe(largeId);
    expect(instance.name).toBe('Big button');
    expect(instance.components.appearance.opacity).toBe(0.5);
    expect(
      [...graph.getAllNodes().values()].some((n) => n.name === 'Note'),
    ).toBe(true);
    expect(doc.undo.undoStackLength).toBe(baseUndo + 1);
  });

  it('keeps a valid staged property after a later invalid value and commits one undo entry', async () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    const frame = createTestNode('frame');
    const rect = createTestNode('rect');
    graph.addNode(frame);
    graph.addNode(rect);
    const setId = (await createComponent({ nodeIds: [frame.id] })).data!.setId;
    const title = (
      await actions.addComponentProperty({
        setId,
        name: 'Title',
        type: 'text',
        defaultValue: 'Old',
      })
    ).data!.defId;
    const instanceId = (
      await createInstance({
        componentSetId: setId,
        position: { x: 900, y: 0 },
      })
    ).data!.instanceId;
    const actual = createWorkspaceSurface(
      doc,
      presenceProvider,
      new AbortController().signal,
    );
    const snapshot = vi.spyOn(actual.reads, 'snapshot');
    useSelectionStore.setState(selectionState([instanceId, rect.id]));
    const baseUndo = doc.undo.undoStackLength;
    const warnings: DegradeWarning[] = [];

    await openPlugin(
      {
        main(api) {
          const figma = api as FigmaSessionLike;
          const instance = figma.getNodeById(instanceId)!;
          instance.setProperties({ [title]: 'New' });
          instance.setProperties({ [title]: false, Unknown: 'Ignored' });
          expect(instance.componentProperties[title]?.value).toBe('New');
          figma.getNodeById(rect.id)!.setProperties({ [title]: 'Ignored' });
          figma.createRectangle().name = 'Note';
        },
      },
      'figma',
      actual,
      { doc, onDegrade: (warning) => warnings.push(warning) },
    );

    const backend = createPluginBackend(actual, { doc });
    const readTitle = async () =>
      (await backend.getNodeRich(nodeId(instanceId)))?.componentProperties?.[
        title
      ]?.value;
    expect(warnings.map(({ from }) => from)).toEqual([
      { defId: title, value: false },
      { defId: 'Unknown', value: 'Ignored' },
      { defId: title, value: 'Ignored' },
    ]);
    expect(snapshot).toHaveBeenCalledOnce();
    expect(await readTitle()).toBe('New');
    expect(doc.undo.undoStackLength).toBe(baseUndo + 1);
    doc.undo.undo();
    expect(await readTitle()).toBe('Old');
    expect(
      [...graph.getAllNodes().values()].some(({ name }) => name === 'Note'),
    ).toBe(false);
    await expect(
      createPluginBackend(actual).commit('Unbound property write', [
        {
          kind: 'set-component-property',
          ref: nodeId(instanceId),
          defId: title,
          value: 'Unbound',
        },
      ]),
    ).rejects.toThrow('Instance scene does not belong to the plugin workspace');
    expect(await readTitle()).toBe('Old');
  });

  it('resolves existing RPC targets without taking a rich action snapshot', async () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    const rect = createTestNode('rect');
    rect.components.appearance.blendMode = 'linear-dodge';
    graph.addNode(rect);
    const actual = createWorkspaceSurface(
      doc,
      presenceProvider,
      new AbortController().signal,
    );
    const snapshot = vi.spyOn(actual.reads, 'snapshot');
    const artifact = {
      pluginId: 'plugin.existing-node',
    } as InstalledPluginArtifact;
    const backend = createCrystalRpcBackend(
      createPluginRpcDispatcher({
        backend: createPluginBackend(actual, {
          pluginId: artifact.pluginId,
          doc,
        }),
        artifact,
      }),
    );
    const ref = nodeId(rect.id);
    expect((await backend.hydrate([ref])).get(ref)?.name).toBe(rect.name);

    await expect(
      backend.commit('Installed plugin action', [
        { kind: 'set-scalar', ref, prop: 'name', value: 'Edited' },
        { kind: 'set-scalar', ref, prop: 'blendMode', value: 'multiply' },
        {
          kind: 'set-component-property',
          ref,
          defId: 'Title',
          value: 'Ignored',
        },
      ]),
    ).resolves.toEqual([
      expect.objectContaining({ field: 'componentProperty', ref }),
    ]);

    expect(graph.getNode(rect.id)?.name).toBe('Edited');
    expect(graph.getNode(rect.id)?.components.appearance.blendMode).toBe(
      'multiply',
    );
    expect(snapshot).not.toHaveBeenCalled();
  });

  it('keeps Crystal 1.0.0 RPC paint angles and applies CSS angles for the current SDK', async () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    const legacy = createTestNode('rect');
    const current = createTestNode('rect');
    graph.addNode(legacy);
    graph.addNode(current);
    const artifact = {
      pluginId: 'plugin.gradients',
    } as InstalledPluginArtifact;
    const dispatch = vi.fn(
      createPluginRpcDispatcher({
        backend: createPluginBackend(surface, {
          pluginId: artifact.pluginId,
          doc,
        }),
        artifact,
      }),
    );
    const stops = [
      { color: '#000000', position: 0 },
      { color: '#ffffff', position: 1 },
    ];
    const nativeAngle = (id: string) => {
      const paint = graph.getNode(id)?.components.fills?.fills[0]?.paint;
      return paint?.type === 'linear-gradient' ? paint.angle : undefined;
    };

    // The guest at fb96bb468f sends neutral operations unchanged.
    const legacyPaint = { type: 'linear-gradient', angle: 0, stops };
    await expect(
      dispatch('workspace.applyOperations', {
        label: 'Legacy gradients',
        operations: [
          { kind: 'set-fills', ref: legacy.id, value: [legacyPaint] },
          {
            kind: 'create',
            ref: 'legacy-gradient',
            nodeKind: 'rect',
            config: { name: 'Legacy gradient', fills: [legacyPaint] },
          },
        ],
      }),
    ).resolves.toEqual({ warnings: [] });
    const created = [...graph.getAllNodes().values()].find(
      (node) => node.name === 'Legacy gradient',
    );
    expect(created).toBeDefined();
    expect(nativeAngle(created!.id)).toBe(0);
    expect(nativeAngle(legacy.id)).toBe(0);

    await expect(
      createCrystalRpcBackend(dispatch).commit('CSS gradient', [
        {
          kind: 'set-fills',
          ref: nodeId(current.id),
          value: [linearGradient({ angle: 0, stops })],
        },
      ]),
    ).resolves.toEqual([]);
    expect(dispatch).toHaveBeenLastCalledWith('workspace.applyOperations', {
      label: 'CSS gradient',
      operations: [
        {
          kind: 'set-fills',
          ref: current.id,
          value: [{ type: 'linear-gradient', angle: -90, stops }],
        },
      ],
    });
    expect(nativeAngle(current.id)).toBe(-90);
  });

  it('rolls back earlier writes when an applicable component property action fails', async () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    const frame = createTestNode('frame');
    graph.addNode(frame);
    const setId = (await createComponent({ nodeIds: [frame.id] })).data!.setId;
    const { defId } = (
      await actions.addComponentProperty({
        setId,
        name: 'Title',
        type: 'text',
        defaultValue: 'Old',
      })
    ).data!;
    const { instanceId } = (
      await createInstance({
        componentSetId: setId,
        position: { x: 900, y: 0 },
      })
    ).data!;
    const actual = createWorkspaceSurface(
      doc,
      presenceProvider,
      new AbortController().signal,
    );
    const newNodeName = 'Created in the failed action';
    const hasNewNode = () =>
      [...graph.getAllNodes().values()].some(
        ({ name }) => name === newNodeName,
      );
    const setInstanceProperty = vi.fn<
      WorkspaceSurface['actions']['setInstanceProperty']
    >(async () => {
      expect(hasNewNode()).toBe(true);
      return {
        ok: false,
        error: { code: 'storage-failed', message: 'storage is offline' },
      };
    });
    const backend = createPluginBackend(
      {
        ...actual,
        transact: (label, run) =>
          actual.transact(label, (bound, reads) =>
            run({ ...bound, setInstanceProperty }, reads),
          ),
      },
      { doc },
    );
    const undoCount = doc.undo.undoStackLength;
    const ref = nodeId(instanceId);

    await expect(
      backend.commit('Installed plugin action', [
        {
          kind: 'create',
          ref: nodeId('temporary-rectangle'),
          nodeKind: 'rect',
          config: { name: newNodeName },
        },
        { kind: 'set-component-property', ref, defId, value: 'New' },
      ]),
    ).rejects.toMatchObject({
      rolledBack: true,
      cause: expect.objectContaining({
        message: expect.stringContaining('storage is offline'),
      }),
    });
    expect(setInstanceProperty).toHaveBeenCalledWith({
      instanceId,
      defId,
      value: 'New',
    });
    expect(hasNewNode()).toBe(false);
    expect(doc.undo.undoStackLength).toBe(undoCount);
  });

  it.each(['linear-dodge', 'linear-burn'] as const)(
    'starts a rich action alongside %s and refuses only its blend mode read',
    async (blendMode) => {
      const graph = doc.getPages()[0]!.sceneGraph;
      const ordinary = createTestNode('rect');
      const native = createTestNode('rect');
      native.components.appearance.blendMode = blendMode;
      graph.addNode(ordinary);
      graph.addNode(native);
      useSelectionStore.setState(selectionState([ordinary.id]));

      await openPlugin(
        {
          main(api) {
            const penpot = api as PenpotSessionLike;
            const selected = penpot.selection[0]!;
            expect(selected.blendMode).toBe('normal');
            const unsupported = penpot.currentPage!.getShapeById(native.id)!;
            expect(() => unsupported.blendMode).toThrow(Unavailable);
            selected.name = 'Edited';
          },
        },
        'penpot',
        surface,
        { doc },
      );

      expect(graph.getNode(ordinary.id)?.name).toBe('Edited');
      expect(graph.getNode(native.id)?.components.appearance.blendMode).toBe(
        blendMode,
      );
    },
  );

  it('keeps program fills it never showed the plugin when the plugin replaces fills', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const rect = createTestNode('rect');
    rect.components.fills = {
      fills: [
        {
          paint: { type: 'program', programId: 'p', inputs: { speed: 1 } },
          opacity: 1,
          visible: true,
          referenceId: 'program-fill',
        },
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
    };
    graph.addNode(rect);
    useSelectionStore.setState(selectionState([rect.id]));

    let seen = -1;
    await openPlugin(
      {
        main(api) {
          const figma = api as FigmaSessionLike;
          const node = figma.currentPage.selection[0] as unknown as {
            fills: unknown[];
          };
          seen = node.fills.length;
          // The plugin saw only the solid: it writes it back plus one more.
          node.fills = [
            { type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 },
            { type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 1 },
          ];
        },
      },
      'figma',
      surface,
    );

    expect(seen).toBe(1);
    const fills = graph.getNode(rect.id)!.components.fills!.fills;
    expect(fills.map((f) => f.paint.type)).toEqual([
      'program',
      'solid',
      'solid',
    ]);
    expect(fills[0]!.referenceId).toBe('program-fill');
    expect(fills[2]!.paint).toMatchObject({ color: { r: 0, g: 0, b: 1 } });
  });

  it('creates plugin variables with workspace-owned identities inside one undoable action', async () => {
    const baseUndo = doc.undo.undoStackLength;
    const baseSetIds = [...doc.tokenStore.getSets().keys()];
    const backend = createPluginBackend(surface);

    await backend.commit('plugin: variables', [
      { kind: 'create-variable-set', ref: variableSetRef('set'), name: 'Core' },
      {
        kind: 'create-variable',
        ref: variableRef('variable'),
        set: variableSetRef('set'),
        name: 'color.brand',
        value: colorVariable('#ff008080'),
      },
    ]);

    const sets = [...doc.tokenStore.getSets().values()];
    expect(sets).toHaveLength(baseSetIds.length + 1);
    const createdSet = sets.find((set) => set.name === 'Core');
    const variable = [...createdSet!.tokens.values()][0];
    expect(variable).toMatchObject({
      name: 'color.brand',
      type: 'color',
      value: { type: 'color', source: '#ff008080' },
    });
    expect(doc.undo.undoStackLength).toBe(baseUndo + 1);

    doc.undo.undo();
    expect([...doc.tokenStore.getSets().keys()]).toEqual(baseSetIds);
  });

  it('scopes private plugin data to the installed identity and keeps shared data separately undoable', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const node = createTestNode('rect');
    graph.addNode(node);
    useSelectionStore.setState(selectionState([node.id]));
    const baseUndo = doc.undo.undoStackLength;

    await openPlugin(
      {
        main(api) {
          const selected = (api as FigmaSessionLike).currentPage.selection[0]!;
          selected.setPluginData('state', 'private');
          selected.setSharedPluginData('com.example', 'state', 'shared');
        },
      },
      'figma',
      surface,
      { pluginId: 'plugin.test', doc },
    );

    expect(doc.pluginData.readPrivate(node.id, 'plugin.test', 'state')).toBe(
      'private',
    );
    expect(doc.pluginData.readPrivate(node.id, 'plugin.other', 'state')).toBe(
      '',
    );
    expect(doc.pluginData.readShared(node.id, 'com.example', 'state')).toBe(
      'shared',
    );
    expect(doc.undo.undoStackLength).toBe(baseUndo + 1);

    doc.undo.undo();
    expect(doc.pluginData.readPrivate(node.id, 'plugin.test', 'state')).toBe(
      '',
    );
    expect(doc.pluginData.readShared(node.id, 'com.example', 'state')).toBe('');
  });

  it('without a pluginId, figma.clientStorage.getAsync throws Unimplemented (no identity → no scoped storage)', async () => {
    let figma: FigmaSessionLike | undefined;
    await openPlugin(
      {
        main(api) {
          figma = api as FigmaSessionLike;
        },
      },
      'figma',
      surface,
    );
    expect(() => figma!.clientStorage.getAsync).toThrow(/not implemented/i);
  });

  it('opens each plugin action over one coherent workspace snapshot', async () => {
    const originalSnapshot = surface.reads.snapshot.bind(surface.reads);
    const snapshot = vi.fn(originalSnapshot);
    surface.reads.snapshot = snapshot;

    await openPlugin({ main() {} }, 'figma', surface);

    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it('rolls back a host mutation when the session aborts during an in-flight action commit', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const baseUndo = doc.undo.undoStackLength;
    const ac = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gatedSurface = {
      ...surface,
      transact: <T>(
        label: string,
        fn: Parameters<WorkspaceSurface['transact']>[1],
      ): Promise<T> =>
        surface.transact(label, (workspaceActions, reads) =>
          fn(
            {
              ...workspaceActions,
              insertNode: async (input) => {
                const result = await workspaceActions.insertNode(input);
                markStarted(); // mutation is staged inside WorkspaceDoc.atomic
                await gate;
                return result;
              },
            },
            reads,
          ),
        ) as Promise<T>,
    } as WorkspaceSurface;

    const opening = openPlugin(
      {
        main(api) {
          (api as FigmaSessionLike).createRectangle();
        },
      },
      'figma',
      gatedSurface,
      { signal: ac.signal },
    );
    await started;
    ac.abort();
    release();

    await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
    expect(
      [...graph.getAllNodes().values()].filter((node) => node.type === 'rect'),
    ).toHaveLength(0);
    expect(doc.undo.undoStackLength).toBe(baseUndo);
  });

  it('does not mask an unrelated atomic host failure that races with session abort', async () => {
    const ac = new AbortController();
    const hostFailure = new Error('host flush failed');
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const failingSurface = {
      ...surface,
      transact: <T>(
        label: string,
        fn: Parameters<WorkspaceSurface['transact']>[1],
      ): Promise<T> =>
        surface.transact(label, (workspaceActions, reads) =>
          fn(
            {
              ...workspaceActions,
              insertNode: async () => {
                markStarted();
                await gate;
                throw hostFailure;
              },
            },
            reads,
          ),
        ) as Promise<T>,
    } as WorkspaceSurface;

    const opening = openPlugin(
      {
        main(api) {
          (api as FigmaSessionLike).createRectangle();
        },
      },
      'figma',
      failingSurface,
      { signal: ac.signal },
    );
    await started;
    ac.abort();
    release();

    await expect(opening).rejects.toMatchObject({
      name: 'AtomicError',
      cause: hostFailure,
      rolledBack: true,
    });
  });

  it('exposes honest facade types for readable engine-only node kinds', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const group = createTestNode('group');
    graph.addNode(group);
    let type: string | undefined;

    await openPlugin(
      {
        main(api) {
          type = (api as FigmaSessionLike).currentPage
            .findAll()
            .find((node) => node.id === group.id)?.type;
        },
      },
      'figma',
      surface,
    );

    expect(type).toBe('GROUP');
  });

  it('normalizes uniform and per-corner values on node creation', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const backend = createPluginBackend(surface);

    for (const { label, value, expected } of cornerRadiusCases) {
      await backend.commit('insert rounded rect', [
        {
          kind: 'create',
          ref: nodeId(label),
          nodeKind: 'rect',
          config: { name: label, cornerRadius: value },
        },
      ]);

      const rect = [...graph.getAllNodes().values()].find(
        (node) => node.name === label,
      );
      expect(rect?.type).toBe('rect');
      expect(rect?.components.cornerRadius?.cornerRadius).toEqual(expected);
    }
  });

  it('normalizes uniform and per-corner updates on existing nodes', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const targets = cornerRadiusCases.map(({ value, expected }) => {
      const rect = createTestNode('rect');
      graph.addNode(rect);
      return { id: rect.id, value, expected };
    });
    const backend = createPluginBackend(surface);
    await backend.findAll();

    for (const { id, value, expected } of targets) {
      await backend.commit('update rounded rect', [
        { kind: 'set-corner', ref: nodeId(id), value },
      ]);
      expect(graph.getNode(id)?.components.cornerRadius?.cornerRadius).toEqual(
        expected,
      );
    }
  });

  it('evicts deleted nodes from the scalar snapshot cache', async () => {
    const graph = doc.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    const doomed = createTestNode('rect');
    graph.addNode(doomed);
    const backend = createPluginBackend(surface);

    await backend.findAll();
    graph.removeNode(doomed.id);
    await backend.findAll();

    const updateComponent = vi.spyOn(actions, 'updateComponent');

    await expect(
      backend.commit('stale write', [
        { kind: 'set-scalar', ref: nodeId(doomed.id), prop: 'x', value: 10 },
      ]),
    ).rejects.toThrow(/does not exist|not found|hydrate|missing/i);
    expect(updateComponent).not.toHaveBeenCalled();
  });
});
