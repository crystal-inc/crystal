import * as shared from '@repo/shared';
import { focusAssetCache } from '@/features/focus-mode/core/focusAssetCache';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import {
  componentLayerId,
  LocalScene,
  type SceneGraph,
  type SceneTarget,
} from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import {
  createNode,
  buildTextDocFragment,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { PAN_SPEED } from '@repo/renderer/config';
import * as htmlExport from '@repo/engine/html-export';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';
import {
  FocusTwin,
  twinOccurrenceKeys,
  type FocusTwinFrame,
} from '@/features/focus-mode/FocusTwin';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';

vi.mock('@repo/engine/html-export', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/engine/html-export')>();
  return { ...actual, serializeTwin: vi.fn(actual.serializeTwin) };
});

vi.mock('@/features/editor/core/operations/viewport/zoomActions', () => ({
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  zoomTo100: vi.fn(),
}));

const serializeTwinSpy = vi.mocked(htmlExport.serializeTwin);

function node(
  type: 'frame' | 'rect',
  id: string,
  components: Partial<NodeComponents> = {},
): BaseNode {
  return { ...createTestNode(type, components), id };
}

describe('FocusTwin', () => {
  let doc: WorkspaceDoc;
  let page: WorkspacePage;
  let graph: SceneGraph;
  let queue: (() => void)[];
  let loadListeners: Set<() => void>;
  let frame: FocusTwinFrame & {
    load: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
  let messages: EventTarget;
  // Node's MessageEvent accepts only a MessagePort as `source`; a port stands in
  // for a window, the identity is all the owner compares.
  const channel = new MessageChannel();
  const twinWindow: MessageEventSource = channel.port1;
  const otherWindow: MessageEventSource = channel.port2;
  let onNavigate: ReturnType<typeof vi.fn>;
  let onBack: ReturnType<typeof vi.fn>;
  let onSelect: ReturnType<typeof vi.fn>;
  let onExit: ReturnType<typeof vi.fn>;
  let twin: FocusTwin;

  const flushAll = () => {
    while (queue.length > 0) queue.shift()!();
  };
  const send = (data: unknown) =>
    messages.dispatchEvent(
      new MessageEvent('message', { data, source: twinWindow }),
    );
  const fireLoad = () => {
    for (const listener of [...loadListeners]) listener();
  };

  beforeEach(async () => {
    serializeTwinSpy.mockClear();
    useViewportStore.setState(useViewportStore.getInitialState(), true);
    useFocusTwinReportStore.setState(
      useFocusTwinReportStore.getInitialState(),
      true,
    );
    doc = await WorkspaceTesting.open({ workspaceId: `twin-${Math.random()}` });
    page = doc.getPages()[0]!;
    graph = page.sceneGraph;
    graph.addNode(node('frame', 'f'));
    graph.addNode(node('rect', 'a'), 'f');
    graph.addNode(node('rect', 'b'), 'f');
    graph.addNode({ ...createNode('frame'), id: 'g' });
    queue = [];
    loadListeners = new Set();
    frame = {
      load: vi.fn(),
      post: vi.fn(),
      isSource: (source) => source === twinWindow,
      subscribeLoad: (listener) => {
        loadListeners.add(listener);
        return () => loadListeners.delete(listener);
      },
    };
    messages = new EventTarget();
    onNavigate = vi.fn();
    onBack = vi.fn();
    onSelect = vi.fn();
    onExit = vi.fn();
    twin = new FocusTwin({
      doc,
      page,
      frameId: 'f',
      device: 'full',
      frame,
      messages,
      viewport: useViewportStore,
      toCanvas: (x, y) => ({ x, y }),
      onNavigate,
      onBack,
      onSelect,
      onExit,
      schedule: (flush) => {
        queue.push(flush);
        return () => {
          const index = queue.indexOf(flush);
          if (index >= 0) queue.splice(index, 1);
        };
      },
    });
  });

  afterEach(() => {
    twin.dispose();
  });

  afterAll(() => {
    channel.port1.close();
    channel.port2.close();
  });

  it('patches translucent image tiles when their intrinsic dimensions finish loading', async () => {
    const decode = vi
      .spyOn(shared, 'getImageDimensions')
      .mockResolvedValue({ width: 32, height: 24 });
    const source = 'data:image/png;base64,aA==';
    const text = {
      ...createNode('text', {
        fills: {
          fills: [
            {
              paint: { type: 'image', imageHash: source, scaleMode: 'tile' },
              opacity: 0.5,
              visible: true,
            },
          ],
        },
      }),
      id: 'tile',
    };
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Tile', marks: [] }] },
    ]);
    graph.addNode(text, 'f');
    try {
      twin.start();
      send({ type: 'crystal:ready' });
      await vi.waitFor(() =>
        expect(focusAssetCache(doc).imageSizes?.get(source)).toEqual({
          width: 32,
          height: 24,
        }),
      );
      flushAll();
      expect(frame.load).toHaveBeenCalledTimes(1);
      expect(
        frame.post.mock.calls.some(
          ([message]) => message.type === 'crystal:patch',
        ),
      ).toBe(true);
      expect(serializeTwinSpy.mock.results.at(-1)?.value.html).toContain(
        'background-repeat:repeat',
      );
    } finally {
      decode.mockRestore();
    }
  });

  it('loads the full twin once on start and nothing posts before ready', () => {
    twin.start();
    expect(frame.load).toHaveBeenCalledTimes(1);
    expect(frame.load.mock.calls[0]![0]).toContain('data-crystal-id="f"');
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    flushAll();
    expect(frame.post).not.toHaveBeenCalled();
  });

  it('posts the held patch once the twin is ready', () => {
    twin.start();
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    flushAll();
    send({ type: 'crystal:ready' });
    expect(frame.post).toHaveBeenCalledTimes(1);
    expect(frame.post.mock.calls[0]![0].type).toBe('crystal:patch');
  });

  it('posts one patch per changed batch after ready and never reloads for an edit', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    flushAll();
    expect(frame.post).toHaveBeenLastCalledWith({
      type: 'crystal:patch',
      patch: expect.objectContaining({
        lookCss: expect.stringContaining('opacity'),
      }),
    });
    expect(twin.counters).toMatchObject({ loads: 1, patches: 1 });
  });

  it('coalesces several batches inside one scheduled flush into one serialization', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    const before = twin.counters.serializations;
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    graph.updateComponent('b', 'appearance', { opacity: 0.4 });
    expect(queue).toHaveLength(1);
    flushAll();
    expect(twin.counters.serializations - before).toBe(1);
  });

  it('ignores a change outside the frame', () => {
    graph.addNode({ ...createNode('rect'), id: 'elsewhere' });
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    const before = twin.counters.serializations;
    graph.updateComponent('elsewhere', 'appearance', { opacity: 0.2 });
    flushAll();
    expect(twin.counters.patches).toBe(0);
    expect(twin.counters.serializations).toBe(before);
  });

  it('skips a patch whose serialization did not change', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    const before = twin.counters.serializations;
    // A page-list change re-serializes; an edit undone in the same flush too.
    doc.renamePage(doc.addPage('Other'), 'Renamed');
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    graph.updateComponent('a', 'appearance', { opacity: 1 });
    flushAll();
    expect(twin.counters.serializations).toBeGreaterThan(before);
    expect(twin.counters.patches).toBe(0);
  });

  it('re-serializes when a referenced component page changes', async () => {
    const p2 = doc.getPage(doc.addPage('P2', { id: 'P2' }))!;
    await doc.atomic('seed', () => {
      p2.sceneGraph.addNode(
        node('frame', 'S', {
          componentSet: { defaultVariantId: 'sv', variantAxes: [] },
        }),
      );
      p2.sceneGraph.addNode(
        node('frame', 'sv', { componentVariant: { coordinates: {} } }),
        'S',
      );
      p2.sceneGraph.addNode(
        node('rect', 'inner', {
          componentLayer: { id: componentLayerId('inner-layer') },
        }),
        'sv',
      );
      graph.addNode(
        node('frame', 'inst', {
          instance: { componentSetId: 'S', variantId: 'sv' },
        }),
        'f',
      );
    });
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    expect(twin.counters.patches).toBe(0);
    p2.sceneGraph.updateComponent('inner', 'appearance', { opacity: 0.3 });
    flushAll();
    expect(twin.counters.patches).toBe(1);
  });

  it('patches a live LocalScene preview of the frame, and ignores one elsewhere', () => {
    graph.addNode({ ...createNode('rect'), id: 'elsewhere' });
    const presence = getDocumentPresence(doc);
    const local = new LocalScene(graph);
    setCurrentLocalScene(local, presence);
    try {
      twin.start();
      send({ type: 'crystal:ready' });
      flushAll();
      const owner = local.forOwner(Symbol('preview'));
      owner.overrideNode('elsewhere', { appearance: { opacity: 0.2 } });
      flushAll();
      expect(twin.counters.patches).toBe(0);
      owner.overrideNode('a', { appearance: { opacity: 0.5 } });
      flushAll();
      expect(twin.counters.patches).toBe(1);
      twin.dispose();
      owner.overrideNode('a', { appearance: { opacity: 0.4 } });
      expect(queue).toHaveLength(0);
    } finally {
      setCurrentLocalScene(null, presence);
    }
  });

  it('re-serializes when a component set on the same page changes', async () => {
    await doc.atomic('seed', () => {
      graph.addNode(
        node('frame', 'S', {
          componentSet: { defaultVariantId: 'sv', variantAxes: [] },
        }),
      );
      graph.addNode(
        node('frame', 'sv', { componentVariant: { coordinates: {} } }),
        'S',
      );
      graph.addNode(
        node('rect', 'inner', {
          componentLayer: { id: componentLayerId('inner-layer') },
        }),
        'sv',
      );
      graph.addNode(
        node('frame', 'inst', {
          instance: { componentSetId: 'S', variantId: 'sv' },
        }),
        'f',
      );
    });
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    graph.updateComponent('inner', 'appearance', { opacity: 0.3 });
    flushAll();
    expect(twin.counters.patches).toBe(1);
  });

  it('re-serializes for a LocalScene preview of a same-page component set the frame renders', async () => {
    await doc.atomic('seed', () => {
      graph.addNode(
        node('frame', 'S', {
          componentSet: { defaultVariantId: 'sv', variantAxes: [] },
        }),
      );
      graph.addNode(
        node('frame', 'sv', { componentVariant: { coordinates: {} } }),
        'S',
      );
      graph.addNode(
        node('rect', 'inner', {
          componentLayer: { id: componentLayerId('inner-layer') },
        }),
        'sv',
      );
      graph.addNode(
        node('frame', 'inst', {
          instance: { componentSetId: 'S', variantId: 'sv' },
        }),
        'f',
      );
    });
    const presence = getDocumentPresence(doc);
    const local = new LocalScene(graph);
    setCurrentLocalScene(local, presence);
    try {
      twin.start();
      send({ type: 'crystal:ready' });
      flushAll();
      const before = twin.counters.serializations;
      local
        .forOwner(Symbol('preview'))
        .overrideNode('inner', { appearance: { opacity: 0.5 } });
      flushAll();
      // The preview is judged relevant and re-serialized. (Instance occurrences
      // resolve their source through the canonical component index, so the
      // preview does not yet change the instance's output.)
      expect(twin.counters.serializations - before).toBe(1);
    } finally {
      setCurrentLocalScene(null, presence);
    }
  });

  it('subscribes to a referenced page only once while another referenced page is missing', async () => {
    const p2 = doc.getPage(doc.addPage('P2', { id: 'P2' }))!;
    await doc.atomic('seed', () => {
      p2.sceneGraph.addNode(
        node('frame', 'S', {
          componentSet: { defaultVariantId: 'sv', variantAxes: [] },
        }),
      );
      p2.sceneGraph.addNode(
        node('frame', 'sv', { componentVariant: { coordinates: {} } }),
        'S',
      );
      graph.addNode(
        node('frame', 'inst', {
          instance: { componentSetId: 'S', variantId: 'sv' },
        }),
        'f',
      );
    });
    const p3 = doc.getPage(doc.addPage('P3', { id: 'P3' }))!;
    await doc.atomic('seed P3', () => {
      p3.sceneGraph.addNode(
        node('frame', 'T', {
          componentSet: { defaultVariantId: 'tv', variantAxes: [] },
        }),
      );
      p3.sceneGraph.addNode(
        node('frame', 'tv', { componentVariant: { coordinates: {} } }),
        'T',
      );
      graph.addNode(
        node('frame', 'inst2', {
          instance: { componentSetId: 'T', variantId: 'tv' },
        }),
        'f',
      );
    });
    // P3 is referenced but momentarily unavailable to the owner.
    const getPage = doc.getPage.bind(doc);
    vi.spyOn(doc, 'getPage').mockImplementation((id) =>
      id === 'P3' ? undefined : getPage(id),
    );
    const createReader = vi.spyOn(p2.sceneGraph, 'createChangeReader');
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    for (const opacity of [0.5, 0.6, 0.7]) {
      graph.updateComponent('a', 'appearance', { opacity });
      flushAll();
    }
    expect(createReader).toHaveBeenCalledTimes(1);
  });

  it('calls onExit, posts nothing and stops when the frame is deleted', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    graph.removeNode('f');
    flushAll();
    expect(onExit).toHaveBeenCalledOnce();
    expect(frame.post).not.toHaveBeenCalled();
    graph.updateComponent('g', 'appearance', { opacity: 0.2 });
    flushAll();
    expect(queue).toHaveLength(0);
  });

  it('calls onExit when its page is removed', () => {
    doc.addPage('Keep');
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    doc.removePage(page.id);
    flushAll();
    expect(onExit).toHaveBeenCalledOnce();
    expect(frame.post).not.toHaveBeenCalled();
  });

  it('accepts messages only from its own frame and drops malformed ones', () => {
    twin.start();
    messages.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'crystal:back' },
        source: otherWindow,
      }),
    );
    send({ type: 'crystal:navigate', entryId: 'e1' }); // missing frameId
    expect(onBack).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    send({ type: 'crystal:back' });
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('routes navigate to a same-page top-level frame and reports any other target on its entry', () => {
    twin.start();
    send({ type: 'crystal:navigate', entryId: 'e1', frameId: 'g' });
    send({ type: 'crystal:navigate', entryId: 'e2', frameId: 'a' });
    send({ type: 'crystal:navigate', entryId: 'e3', frameId: 'on-other-page' });
    expect(onNavigate.mock.calls).toEqual([['g']]);
    expect(useFocusTwinReportStore.getState().diagnostics).toEqual([
      {
        entryId: 'e2',
        nodeId: 'a',
        message: 'Navigate target is not a top-level frame on this page',
      },
      {
        entryId: 'e3',
        nodeId: 'on-other-page',
        message: 'Navigate target is not a top-level frame on this page',
      },
    ]);
  });

  it('selects the layer a Cmd-click in the twin landed on, and keeps Focus open', () => {
    twin.start();
    send({ type: 'crystal:select', key: 'a', nodeId: 'a' });
    send({ type: 'crystal:select', key: 'f', nodeId: 'f' });
    expect(onSelect.mock.calls).toEqual([
      [{ kind: 'node', nodeId: 'a' }],
      [{ kind: 'node', nodeId: 'f' }],
    ]);
    expect(onExit).not.toHaveBeenCalled();
  });

  it('selects the logical layer inside an instance, as the canvas deep select does', async () => {
    await doc.atomic('seed', () => {
      graph.addNode(
        node('frame', 'S', {
          componentSet: { defaultVariantId: 'sv', variantAxes: [] },
        }),
      );
      graph.addNode(
        node('frame', 'sv', { componentVariant: { coordinates: {} } }),
        'S',
      );
      graph.addNode(
        node('rect', 'inner', {
          componentLayer: { id: componentLayerId('inner-layer') },
        }),
        'sv',
      );
      graph.addNode(
        node('frame', 'inst', {
          instance: { componentSetId: 'S', variantId: 'sv' },
        }),
        'f',
      );
    });
    twin.start();
    // Read the occurrence keys off the document the twin actually shows.
    const html: string = frame.load.mock.calls[0]![0];
    const occurrences = [
      ...html.matchAll(
        /data-crystal-id="([^"]*)"[^>]*data-crystal-key="([^"]*)"/g,
      ),
    ].map(([, id, key]) => ({ id: id!, key: key!.replaceAll('&quot;', '"') }));
    const layer = occurrences.find(
      (o) => o.key.startsWith('["inst",') && !o.key.endsWith(',0]'),
    );
    const root = occurrences.find((o) => o.key === '["inst",0]');
    expect(layer).toBeDefined();
    expect(root).toBeDefined();
    send({ type: 'crystal:select', key: layer!.key, nodeId: layer!.id });
    send({ type: 'crystal:select', key: root!.key, nodeId: root!.id });
    expect(onSelect.mock.calls).toEqual([
      [
        {
          kind: 'instance-layer',
          instanceId: 'inst',
          layerPath: [componentLayerId('inner-layer')],
        },
      ],
      [{ kind: 'node', nodeId: 'inst' }],
    ]);
  });

  it('maps interactive variant occurrences to native instance layers without changing the authored variant', async () => {
    await doc.atomic('seed interactive variants', () => {
      graph.addNode(
        node('frame', 'S', {
          componentSet: { defaultVariantId: 'sv', variantAxes: [] },
        }),
      );
      for (const id of ['sv', 'alternate']) {
        graph.addNode(
          node('frame', id, { componentVariant: { coordinates: {} } }),
          'S',
        );
        graph.addNode(
          node('rect', `${id}-inner`, {
            componentLayer: { id: componentLayerId('inner-layer') },
          }),
          id,
        );
      }
      graph.addNode(
        node('frame', 'inst', {
          instance: {
            componentSetId: 'S',
            variantId: 'sv',
            interactiveVariants: true,
          },
        }),
        'f',
      );
    });
    twin.start();
    const html: string = frame.load.mock.calls[0]![0];
    const occurrences = [
      ...html.matchAll(
        /data-crystal-id="([^"]*)"[^>]*data-crystal-key="([^"]*)"/g,
      ),
    ].map(([, id, key]) => ({ id: id!, key: key!.replaceAll('&quot;', '"') }));
    const alternate = occurrences.find((o) => o.id === 'alternate-inner')!;
    expect(alternate).toBeDefined();
    send({ type: 'crystal:select', key: alternate.key, nodeId: alternate.id });
    send({
      type: 'crystal:select',
      key: '["inst","alternate",0]',
      nodeId: 'alternate',
    });
    send({
      type: 'crystal:select',
      key: '["inst","missing",0]',
      nodeId: 'missing',
    });
    expect(onSelect.mock.calls).toEqual([
      [
        {
          kind: 'instance-layer',
          instanceId: 'inst',
          layerPath: [componentLayerId('inner-layer')],
        },
      ],
      [{ kind: 'node', nodeId: 'inst' }],
    ]);
    expect(
      twinOccurrenceKeys(
        {
          kind: 'instance-layer',
          instanceId: 'inst',
          layerPath: [componentLayerId('inner-layer')],
        },
        {
          pageId: page.id,
          graph,
          components: doc.componentIndex,
        },
      ),
    ).toContain(alternate.key);
    expect(graph.getNode('inst')?.components.instance?.variantId).toBe('sv');
  });

  it('ignores a select whose key names nothing on the page', () => {
    twin.start();
    send({ type: 'crystal:select', key: 'gone', nodeId: 'gone' });
    send({ type: 'crystal:select', key: '["gone",1]', nodeId: 'x' });
    send({ type: 'crystal:select', key: '["f",1]', nodeId: 'x' });
    send({ type: 'crystal:select', key: 'not json', nodeId: 'x' });
    send({ type: 'crystal:select', key: '["f",-1]', nodeId: 'x' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('records a diagnostic from the twin', () => {
    twin.start();
    send({
      type: 'crystal:diagnostic',
      entryId: 'e1',
      nodeId: 'a',
      message: 'boom',
    });
    send({
      type: 'crystal:diagnostic',
      entryId: 'e1',
      nodeId: 'a',
      message: 'boom',
    });
    expect(useFocusTwinReportStore.getState().diagnostics).toEqual([
      { entryId: 'e1', nodeId: 'a', message: 'boom' },
    ]);
  });

  it('Esc from the twin exits; mod+= zooms in; wheel follows routeTwinWheel', () => {
    twin.start();
    const key = (key: string, metaKey = false) => ({
      type: 'crystal:input',
      input: {
        kind: 'key',
        key,
        code: key,
        metaKey,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      },
    });
    send(key('Escape'));
    expect(onExit).toHaveBeenCalledOnce();
    send(key('=', true));
    send(key('+', true));
    send(key('-', true));
    send(key('0', true));
    send(key('=')); // no modifier: ignored
    expect(vi.mocked(zoomIn)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(zoomOut)).toHaveBeenCalledOnce();
    expect(vi.mocked(zoomTo100)).toHaveBeenCalledOnce();
    send({
      type: 'crystal:input',
      input: {
        kind: 'wheel',
        deltaX: 0,
        deltaY: 40,
        deltaMode: 0,
        clientX: 5,
        clientY: 5,
        ctrlKey: false,
        metaKey: false,
        canScrollX: false,
        canScrollY: false,
      },
    });
    expect(useViewportStore.getState().y).toBe(-40 * PAN_SPEED);
  });

  it('reports the twin pan hold once per change and releases it when the session ends', () => {
    const onPanHold = vi.fn();
    twin.dispose();
    twin = new FocusTwin({
      doc,
      page,
      frameId: 'f',
      device: 'full',
      frame,
      messages,
      viewport: useViewportStore,
      toCanvas: (x, y) => ({ x, y }),
      onNavigate,
      onBack,
      onSelect,
      onExit,
      onPanHold,
      schedule: (flush) => {
        queue.push(flush);
        return () => {};
      },
    });
    twin.start();
    send({ type: 'crystal:pan-hold', held: true });
    send({ type: 'crystal:pan-hold', held: true });
    expect(onPanHold.mock.calls).toEqual([[true]]);
    send({ type: 'crystal:pan', dx: 7, dy: -3 });
    expect(useViewportStore.getState()).toMatchObject({ x: 7, y: -3 });
    twin.dispose();
    expect(onPanHold.mock.calls).toEqual([[true], [false]]);
  });

  it('reloads on a device change with that viewport and keeps the same frame', () => {
    twin.start();
    twin.setDevice('iphone-15-pro');
    expect(serializeTwinSpy).toHaveBeenLastCalledWith(
      expect.anything(),
      'f',
      expect.objectContaining({ viewport: { width: 393, height: 852 } }),
    );
    expect(twin.counters.loads).toBe(2);
  });

  it('retargets to another frame with a fresh session', () => {
    twin.start();
    send({
      type: 'crystal:diagnostic',
      entryId: 'e1',
      nodeId: 'a',
      message: 'boom',
    });
    twin.retarget('g');
    expect(serializeTwinSpy).toHaveBeenLastCalledWith(
      expect.anything(),
      'g',
      expect.anything(),
    );
    expect(twin.counters.loads).toBe(2);
    expect(useFocusTwinReportStore.getState().diagnostics).toEqual([]);
  });

  it('posts a viewport message when the full-frame size changes', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    graph.updateComponent('f', 'transform', { width: 640 });
    flushAll();
    expect(frame.post).toHaveBeenCalledWith({
      type: 'crystal:viewport',
      width: 640,
      height: expect.any(Number),
    });
  });

  it('reloads once on a patch failure and records it; a second failure stops reloading', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    send({ type: 'crystal:patch-failed', message: 'morph failed' });
    expect(twin.counters.loads).toBe(2);
    expect(useFocusTwinReportStore.getState().patchFailures).toEqual([
      'morph failed',
    ]);
    send({ type: 'crystal:ready' });
    send({ type: 'crystal:patch-failed', message: 'again' });
    expect(twin.counters.loads).toBe(2);
    expect(useFocusTwinReportStore.getState()).toMatchObject({
      status: 'failed',
      failure: 'again',
      patchFailures: ['morph failed', 'again'],
    });
    // The session has failed: edits no longer reach the twin.
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    flushAll();
    send({ type: 'crystal:ready' });
    expect(frame.post).not.toHaveBeenCalled();
  });

  it('an unexpected iframe load (agent JS navigated it) resets srcdoc to the last full serialization', () => {
    twin.start();
    fireLoad(); // the load it asked for
    send({ type: 'crystal:ready' });
    flushAll();
    fireLoad(); // nobody asked for this one
    expect(twin.counters.resets).toBe(1);
    expect(frame.load).toHaveBeenLastCalledWith(frame.load.mock.calls[0]![0]);
    expect(twin.counters.serializations).toBe(1);
    // An edit after the reset waits for the reloaded twin to be ready.
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    flushAll();
    expect(frame.post).not.toHaveBeenCalled();
    fireLoad();
    send({ type: 'crystal:ready' });
    expect(frame.post).toHaveBeenCalledTimes(1);
  });

  it('ignores an unexpected load before any document was loaded', () => {
    serializeTwinSpy.mockReturnValueOnce({
      ok: false,
      html: '',
      error: { kind: 'failed', detail: 'nope' },
      warnings: [],
    });
    twin.start();
    fireLoad(); // the iframe's initial about:blank
    expect(twin.counters.resets).toBe(0);
    expect(frame.load).not.toHaveBeenCalled();
  });

  it('reports a serialization failure without reloading or posting', () => {
    twin.start();
    send({ type: 'crystal:ready' });
    flushAll();
    serializeTwinSpy.mockReturnValueOnce({
      ok: false,
      html: '',
      error: { kind: 'failed', detail: 'too big' },
      warnings: [],
    });
    graph.updateComponent('a', 'appearance', { opacity: 0.5 });
    flushAll();
    expect(useFocusTwinReportStore.getState()).toMatchObject({
      status: 'failed',
      failure: 'too big',
    });
    expect(twin.counters.loads).toBe(1);
    expect(frame.post).not.toHaveBeenCalled();
    // The next successful serialization recovers the report and posts.
    graph.updateComponent('a', 'appearance', { opacity: 0.6 });
    flushAll();
    expect(useFocusTwinReportStore.getState().status).toBe('ready');
    expect(frame.post).toHaveBeenCalledTimes(1);
  });

  it('reports a failed first serialization without loading', () => {
    serializeTwinSpy.mockReturnValueOnce({
      ok: false,
      html: '',
      error: { kind: 'failed', detail: 'nope' },
      warnings: [],
    });
    twin.start();
    expect(frame.load).not.toHaveBeenCalled();
    expect(useFocusTwinReportStore.getState()).toMatchObject({
      status: 'failed',
      failure: 'nope',
    });
  });

  it('exits on its first flush when started on a frame that is already gone', () => {
    twin.retarget('missing');
    expect(onExit).not.toHaveBeenCalled();
    flushAll();
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('schedules nothing on start while its frame exists', () => {
    twin.start();
    expect(queue).toHaveLength(0);
  });

  it('dispose unsubscribes every graph and LocalScene listener and the message listener', () => {
    twin.start();
    twin.dispose();
    graph.updateComponent('a', 'appearance', { opacity: 0.1 });
    flushAll();
    send({ type: 'crystal:back' });
    expect(frame.post).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(loadListeners.size).toBe(0);
    twin.dispose(); // idempotent
  });

  describe('inspect mode (select modifier held)', () => {
    const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
    let selected: SceneTarget[];
    let selectionListeners: Set<() => void>;
    let onInspect: ReturnType<typeof vi.fn>;
    let inspector: FocusTwin;

    const inspectPosts = () =>
      frame.post.mock.calls
        .map(([message]) => message)
        .filter((message) => message.type === 'crystal:inspect');
    // Node has no KeyboardEvent: an Event carrying the fields the owner reads.
    const key = (type: 'keydown' | 'keyup', init: KeyboardEventInit) =>
      messages.dispatchEvent(
        Object.assign(new Event(type), {
          key: init.key,
          metaKey: init.metaKey ?? false,
          ctrlKey: init.ctrlKey ?? false,
          altKey: false,
          shiftKey: false,
        }),
      );
    const quad = (key: string, nodeId: string, x = 0) => ({
      key,
      nodeId,
      quad: [x, 0, x + 10, 0, x + 10, 5, x, 5],
    });

    beforeEach(() => {
      twin.dispose();
      selected = [];
      selectionListeners = new Set();
      onInspect = vi.fn();
      inspector = new FocusTwin({
        doc,
        page,
        frameId: 'f',
        device: 'full',
        frame,
        messages,
        viewport: useViewportStore,
        toCanvas: (x, y) => ({ x, y }),
        onNavigate,
        onBack,
        onSelect,
        onExit,
        userAgent: MAC,
        onInspect,
        selection: {
          read: () => selected,
          subscribe: (listener) => {
            selectionListeners.add(listener);
            return () => selectionListeners.delete(listener);
          },
        },
        schedule: (flush) => {
          queue.push(flush);
          return () => undefined;
        },
      });
      inspector.start();
      send({ type: 'crystal:ready' });
    });

    afterEach(() => inspector.dispose());

    it('turns on with Cmd held in the editor window and off on release or blur', () => {
      key('keydown', { key: 'Meta', metaKey: true });
      key('keyup', { key: 'Meta' });
      key('keydown', { key: 'Meta', metaKey: true });
      messages.dispatchEvent(new Event('blur'));
      expect(inspectPosts()).toEqual([
        { type: 'crystal:inspect', on: true, keys: [] },
        { type: 'crystal:inspect', on: false, keys: [] },
        { type: 'crystal:inspect', on: true, keys: [] },
        { type: 'crystal:inspect', on: false, keys: [] },
      ]);
    });

    it('follows the modifier the twin reports, and Ctrl is not it on a Mac', () => {
      key('keydown', { key: 'Control', ctrlKey: true });
      expect(inspectPosts()).toEqual([]);
      send({ type: 'crystal:modifier', primary: true });
      send({ type: 'crystal:modifier', primary: false });
      expect(inspectPosts()).toEqual([
        { type: 'crystal:inspect', on: true, keys: [] },
        { type: 'crystal:inspect', on: false, keys: [] },
      ]);
    });

    it('asks the twin for the selection occurrences, again whenever the selection changes', () => {
      selected = [{ kind: 'node', nodeId: 'a' }];
      send({ type: 'crystal:modifier', primary: true });
      selected = [{ kind: 'node', nodeId: 'b' }];
      for (const listener of selectionListeners) listener();
      expect(inspectPosts()).toEqual([
        { type: 'crystal:inspect', on: true, keys: ['a', '["a",0]'] },
        { type: 'crystal:inspect', on: true, keys: ['b', '["b",0]'] },
      ]);
    });

    it('hands the geometry on as outlines with their accent, and clears them on release', async () => {
      await doc.atomic('seed', () => {
        graph.addNode(
          node('frame', 'S', {
            componentSet: { defaultVariantId: 'sv', variantAxes: [] },
          }),
        );
        graph.addNode(
          node('frame', 'sv', { componentVariant: { coordinates: {} } }),
          'S',
        );
      });
      send({ type: 'crystal:modifier', primary: true });
      send({
        type: 'crystal:inspect-geometry',
        hover: quad('a', 'a'),
        selection: [quad('sv', 'sv', 20), quad('gone', 'gone')],
      });
      expect(onInspect).toHaveBeenLastCalledWith({
        hover: {
          key: 'a',
          quad: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 5 },
            { x: 0, y: 5 },
          ],
          componentAccent: false,
        },
        selection: [
          {
            key: 'sv',
            quad: [
              { x: 20, y: 0 },
              { x: 30, y: 0 },
              { x: 30, y: 5 },
              { x: 20, y: 5 },
            ],
            componentAccent: true,
          },
        ],
      });
      send({ type: 'crystal:modifier', primary: false });
      expect(onInspect).toHaveBeenLastCalledWith(null);
      // Geometry arriving after release draws nothing.
      onInspect.mockClear();
      send({
        type: 'crystal:inspect-geometry',
        hover: quad('a', 'a'),
        selection: [],
      });
      expect(onInspect).not.toHaveBeenCalled();
    });

    it('re-sends inspect mode to a reloaded twin, and clears the outlines when the session ends', () => {
      send({ type: 'crystal:modifier', primary: true });
      send({ type: 'crystal:ready' });
      expect(inspectPosts()).toHaveLength(2);
      inspector.dispose();
      expect(onInspect).toHaveBeenLastCalledWith(null);
    });
  });
});
