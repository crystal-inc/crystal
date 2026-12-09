import { flattenTextDoc } from '../../src/render-core/readback/flattenTextDoc';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { nodeMapTextBody } from '@repo/engine/scene';
import {
  LocalScene,
  SceneGraph,
  componentLayerId,
  type SceneChangeSource,
} from '@repo/engine/scene';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import {
  buildTextDocFragment,
  createNode,
  createInstanceNode,
} from '@repo/engine/nodes';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';
import {
  TextLayoutMetricsError,
  type TextLayoutMetricsProvider,
} from '../../src/text-metrics/types';
import { GeometryInputLedger } from '../../src/systems/sceneGeometry/causalGeometry';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { createTestComponentIndex } from '@repo/engine/testing';

function fixture(
  mode: 'auto-width' | 'auto-height' | 'fixed' = 'auto-width',
  compound = false,
  seed?: Uint8Array,
  initialize?: (graph: SceneGraph) => void,
  measure?: (boxWidth: number) => { width: number; height: number },
  components?: (
    graph: SceneGraph,
  ) => ReturnType<typeof createTestComponentIndex>,
  initialProvider: 'ready' | 'absent' | 'unavailable' = 'ready',
) {
  const doc = new Y.Doc();
  const origin = {};
  const graph = new SceneGraph(doc, doc.getMap('nodes'), origin);
  if (seed) Y.applyUpdate(doc, seed, {});
  if (!seed) {
    const node = createNode('text', { transform: { width: 50, height: 20 } });
    node.id = 'text';
    node.components.text!.autoResize = mode;
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Text', marks: [] }] },
    ]);
    graph.addNode(node);
    if (compound) {
      const frame = createNode('frame', {
        transform: { width: 50, height: 20 },
      });
      frame.id = 'frame';
      graph.addNode(frame);
      graph.updateComponent('frame', 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      });
      graph.moveNode('text', 'frame');
      for (const constraint of ['max', 'scale'] as const) {
        const child = createNode('rect', {
          transform: { x: 10, y: 2, width: 10, height: 4 },
        });
        child.id = constraint;
        graph.addNode(child, 'frame');
        graph.updateComponent(child.id, 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          participation: 'absolute',
        });
        graph.updateComponent(child.id, 'constraints', {
          horizontal: constraint,
          vertical: constraint,
        });
      }
    }
  }
  initialize?.(graph);
  const localScene = new LocalScene(graph);
  let size = { width: 50, height: 20 };
  let baseline: number | null = null;
  let unavailable = initialProvider === 'unavailable';
  let allowed = true;
  let authority = 0;
  let activeGraph = graph;
  let suspended = false;
  const provider: TextLayoutMetricsProvider = {
    internFont: () => 0,
    measureText: ({ revision, boxWidth }) => {
      if (unavailable)
        throw new TextLayoutMetricsError(
          'test oracle unavailable',
          'measurement-unavailable',
        );
      return {
        revision,
        logicalSize: measure?.(boxWidth) ?? size,
        firstLine:
          baseline === null
            ? null
            : { blockSize: 20, baselineFromTop: baseline },
      };
    },
  };
  setActiveTextLayoutMetricsProvider(
    initialProvider === 'absent' ? null : provider,
  );
  const system = new SceneGeometrySystem();
  const context = {
    localScene,
    state: {
      getGraph: () => activeGraph,
      getActivePageId: () => 'page',
      getComponentIndex: () =>
        components?.(activeGraph) ?? createTestComponentIndex(activeGraph),
      getEditingState: () => ({ nodeId: null }),
      canProjectDerivedGeometry: () => !suspended,
      getGeometryPublicationPermit: (source: SceneChangeSource) => {
        const captured = authority;
        // The graph's own writes (its constructor origin) are authored.
        return source.kind === 'local-authored'
          ? () => allowed && !suspended && captured === authority
          : null;
      },
      commitEphemeral: (write: () => void) => graph.batchUpdate(write),
    },
  } as never;
  system.init(context);
  system.update();
  const updates: unknown[] = [];
  doc.on('update', (update) => updates.push(update));
  return {
    doc,
    graph,
    localScene,
    system,
    updates,
    mutate: (owned: boolean, write: () => void) =>
      doc.transact(write, owned ? origin : {}),
    metrics: (next: typeof size) => {
      size = next;
      clearTextIntrinsicMetricsCache(provider);
    },
    // Like the DirtyTracker, every node the graph changed is dirty too.
    frame: (ids = ['text']) =>
      system.update({
        nodes: new Set([...ids, ...graph.getRecentNodeChanges().keys()]),
        nodeTouches: new Map(),
        editing: false,
      } as never),
    permit: (value: boolean) => {
      allowed = value;
      authority += 1;
    },
    baseline: (value: number, blocked = false) => {
      baseline = value;
      unavailable = blocked;
      clearTextIntrinsicMetricsCache(provider);
    },
    provider: (value: boolean) =>
      setActiveTextLayoutMetricsProvider(value ? provider : null),
    bind: (next: SceneGraph) => {
      activeGraph = next;
      localScene.rebind(next);
    },
    suspend: (value: boolean) => {
      suspended = value;
    },
  };
}

afterEach(() => setActiveTextLayoutMetricsProvider(null));

describe('geometry field publication ownership', () => {
  it('keeps unowned text sizing private despite a local opacity and translation', () => {
    const f = fixture();
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.mutate(true, () => {
      f.graph.updateComponent('text', 'appearance', { opacity: 0.4 });
      f.graph.updateComponent('text', 'transform', { x: 12 });
    });
    f.metrics({ width: 153, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform,
    ).toMatchObject({ width: 153, height: 48, x: 12 });
    expect(f.updates).toHaveLength(0);
    expect(f.graph.getNode('text')!.components.transform).toMatchObject({
      width: 50,
      height: 20,
    });
    f.system.destroy();
  });

  it('does not publish a wrapped height from mixed local text policy and unowned wrap width', () => {
    const f = fixture('auto-height');
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'transform', { width: 80 }),
    );
    f.metrics({ width: 80, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform.height,
    ).toBe(48);
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });

  it('consumes completed zero-diff ownership before a resource-only measurement changes', () => {
    const f = fixture();
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.frame();
    f.metrics({ width: 153, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform,
    ).toMatchObject({ width: 153, height: 48 });
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });
});

describe('private compound constraint baselines', () => {
  it('keeps repeated private Hug frames stable and accepts a complete canonical repair once', () => {
    const f = fixture('auto-width', true);
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.metrics({ width: 100, height: 40 });
    f.updates.length = 0;
    f.frame();
    f.frame();
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform,
    ).toMatchObject({ width: 100, height: 40 });
    expect(
      f.localScene.getEffectiveNode('max')!.components.transform,
    ).toMatchObject({ x: 60, y: 22, width: 10, height: 4 });
    expect(
      f.localScene.getEffectiveNode('scale')!.components.transform,
    ).toMatchObject({ x: 20, y: 4, width: 20, height: 8 });
    expect(f.updates).toHaveLength(0);
    f.mutate(false, () => {
      for (const id of ['text', 'frame', 'max', 'scale'])
        f.graph.updateComponent(
          id,
          'transform',
          f.localScene.getEffectiveNode(id)!.components.transform,
        );
    });
    f.updates.length = 0;
    f.frame();
    expect(f.localScene.getEffectiveNode('max')!.components.transform.x).toBe(
      60,
    );
    expect(
      f.localScene.getEffectiveNode('scale')!.components.transform.width,
    ).toBe(20);
    expect(f.localScene.isEmpty()).toBe(true);
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });

  it('preserves an ambiguous incoming child move instead of replaying historical resize', () => {
    const f = fixture('auto-width', true);
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.metrics({ width: 100, height: 40 });
    f.frame();
    f.mutate(false, () =>
      f.graph.updateComponent('max', 'transform', { x: 63 }),
    );
    f.updates.length = 0;
    f.frame();
    expect(f.localScene.getEffectiveNode('max')!.components.transform.x).toBe(
      63,
    );
    expect(
      f.localScene.getEffectiveNode('scale')!.components.transform.width,
    ).toBe(20);
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });
});

describe('geometry pending source lifetime', () => {
  it('retains a deferred exact local source until measurement is available', () => {
    const f = fixture();
    f.provider(false);
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.frame();
    f.metrics({ width: 153, height: 48 });
    f.provider(true);
    f.updates.length = 0;
    f.frame();
    expect(f.updates).toHaveLength(1);
    expect(f.graph.getNode('text')!.components.transform).toMatchObject({
      width: 153,
      height: 48,
    });
    f.system.destroy();
  });

  it('received replacement supersedes a deferred owned input', () => {
    const f = fixture();
    f.provider(false);
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.frame();
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 4 }),
    );
    f.metrics({ width: 153, height: 48 });
    f.provider(true);
    f.updates.length = 0;
    f.frame();
    expect(f.updates).toHaveLength(0);
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform.width,
    ).toBe(153);
    f.system.destroy();
  });

  it('keeps permission-revoked work private after regrant and renders in view-only mode', () => {
    const f = fixture();
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.permit(false);
    f.metrics({ width: 153, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform.width,
    ).toBe(153);
    f.permit(true);
    f.frame();
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });

  it('suspension retains source permission while deferring projection', () => {
    const f = fixture();
    f.suspend(true);
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.metrics({ width: 153, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(f.localScene.isEmpty()).toBe(true);
    f.suspend(false);
    f.frame();
    expect(f.updates).toHaveLength(1);
    f.system.destroy();
  });

  it('retires only canonical matching fields and emits no idle overlay changes', () => {
    const f = fixture();
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.metrics({ width: 153, height: 48 });
    f.frame();
    const changes: unknown[] = [];
    f.localScene.subscribe((change) => changes.push(change));
    f.frame();
    f.frame();
    expect(changes).toHaveLength(0);
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'transform', { width: 153 }),
    );
    f.frame();
    expect(changes).toHaveLength(1);
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform,
    ).toMatchObject({ width: 153, height: 48 });
    expect(f.graph.getNode('text')!.components.transform.height).toBe(20);
    f.frame();
    expect(changes).toHaveLength(1);
    f.system.destroy();
    expect(f.localScene.isEmpty()).toBe(true);
  });

  it('drops old pending sources and overlays on graph rebind', () => {
    const f = fixture();
    f.provider(false);
    f.mutate(true, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    const doc = new Y.Doc();
    const next = new SceneGraph(doc, doc.getMap('nodes'), {});
    next.addNode({ ...createNode('rect'), id: 'other' });
    f.bind(next);
    f.frame();
    f.bind(f.graph);
    f.provider(true);
    f.metrics({ width: 153, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });
});

it('reacquires a revoked background capability with lower precedence', () => {
  const f = fixture();
  f.metrics({ width: 153, height: 48 });
  f.frame();
  f.localScene.clearAll();
  f.localScene
    .forOwner('draft')
    .overrideNode('text', { transform: { width: 999 } });
  f.frame();
  expect(
    f.localScene.getEffectiveNode('text')!.components.transform.width,
  ).toBe(999);
  f.localScene.releaseOwner('draft');
  expect(
    f.localScene.getEffectiveNode('text')!.components.transform.width,
  ).toBe(153);
  f.system.destroy();
});

it.each([
  {
    box: { width: 100, height: 40 },
    maxX: 60,
    scale: { x: 20, y: 4, width: 20, height: 8 },
  },
  {
    box: { width: 93, height: 37 },
    maxX: 53,
    scale: { x: 19, y: 4, width: 19, height: 7 },
  },
])(
  'two real documents deliver one owned compound Hug repair at $box without a receiver packet or second constraint resize',
  ({ box, maxX, scale }) => {
    const a = fixture('auto-width', true);
    const b = fixture('auto-width', true, Y.encodeStateAsUpdate(a.doc));
    const sent: Uint8Array[] = [];
    const outbound: Uint8Array[] = [];
    a.doc.on('update', (bytes, _origin, _doc, transaction) => {
      if (transaction.local) sent.push(bytes);
    });
    b.doc.on('update', (bytes, _origin, _doc, transaction) => {
      if (transaction.local) outbound.push(bytes);
    });
    a.mutate(true, () =>
      a.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    Y.applyUpdate(b.doc, sent[0]!, {});
    a.metrics(box);
    b.metrics(box);
    b.provider(true);
    b.frame();
    b.frame();
    expect(outbound).toHaveLength(0);
    expect(b.localScene.getEffectiveNode('max')!.components.transform.x).toBe(
      maxX,
    );
    expect(
      b.localScene.getEffectiveNode('scale')!.components.transform,
    ).toMatchObject(scale);
    a.provider(true);
    a.frame();
    expect(sent).toHaveLength(2);
    expect(a.graph.getNode('frame')!.components.transform).toMatchObject(box);
    expect(a.graph.getNode('scale')!.components.transform).toMatchObject(scale);
    Y.applyUpdate(b.doc, sent[1]!, {});
    b.provider(true);
    b.frame();
    expect(b.localScene.getEffectiveNode('max')!.components.transform.x).toBe(
      maxX,
    );
    expect(b.localScene.isEmpty()).toBe(true);
    expect(outbound).toHaveLength(0);
    a.system.destroy();
    b.system.destroy();
  },
);

it('consumes the completed admission prefix while retaining the independently deferred owned tail', () => {
  const f = fixture();
  f.mutate(true, () => {
    f.graph.removeNode('text');
    for (const id of ['a', 'b']) {
      const node = createNode('text', { transform: { width: 50, height: 20 } });
      node.id = id;
      node.components.text!.autoResize = 'auto-width';
      node.components.text!.doc = buildTextDocFragment([
        { runs: [{ text: 'x'.repeat(3000), marks: [] }] },
      ]);
      f.graph.addNode(node);
    }
  });
  f.metrics({ width: 153, height: 48 });
  f.updates.length = 0;
  f.frame(['a', 'b']);
  expect(f.system.getDiagnostics()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'text-measurement-limit',
        deferredIds: ['b'],
      }),
    ]),
  );
  expect(f.graph.getNode('a')!.components.transform.width).toBe(153);
  expect(f.graph.getNode('b')!.components.transform.width).toBe(50);
  expect(f.updates).toHaveLength(1);
  // A has completed its owned width; a later resource answer cannot reuse it.
  f.metrics({ width: 200, height: 60 });
  f.frame(['a', 'b']);
  expect(f.graph.getNode('a')!.components.transform.width).toBe(153);
  expect(f.localScene.getEffectiveNode('a')!.components.transform.width).toBe(
    200,
  );
  f.frame(['b']);
  expect(f.graph.getNode('b')!.components.transform.width).toBe(200);
  expect(f.updates).toHaveLength(2);
  f.system.destroy();
});

it.each(['parent-first', 'children-first'] as const)(
  'preserves coherent residuals for partial canonical catch-up in %s order',
  (order) => {
    const f = fixture('auto-width', true);
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.metrics({ width: 100, height: 40 });
    f.frame();
    const parent = () =>
      f.graph.updateComponent('frame', 'transform', { width: 100 });
    const children = () => {
      f.graph.updateComponent('max', 'transform', { x: 60 });
      f.graph.updateComponent('scale', 'transform', { x: 20, width: 20 });
    };
    f.mutate(false, order === 'parent-first' ? parent : children);
    f.frame();
    expect(
      f.localScene.getEffectiveNode('max')!.components.transform,
    ).toMatchObject({ x: 60, y: 22 });
    expect(
      f.localScene.getEffectiveNode('scale')!.components.transform,
    ).toMatchObject({ x: 20, width: 20, height: 8 });
    f.mutate(false, order === 'parent-first' ? children : parent);
    f.updates.length = 0;
    f.frame();
    f.frame();
    expect(
      f.localScene.getEffectiveNode('max')!.components.transform,
    ).toMatchObject({ x: 60, y: 22 });
    expect(
      f.localScene.getEffectiveNode('scale')!.components.transform,
    ).toMatchObject({ width: 20, height: 8 });
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  },
);

it.each(['content', 'font-mark'] as const)(
  'keeps disjoint received and local partial XML %s edits mixed',
  (kind) => {
    const f = fixture();
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(f.doc), {});
    const remoteFragment = nodeMapTextBody(
      remote.getMap<Y.Map<unknown>>('nodes').get('text'),
    )!;
    const remoteText = (remoteFragment.get(0) as Y.XmlElement).get(
      0,
    ) as Y.XmlText;
    const vector = Y.encodeStateVector(f.doc);
    if (kind === 'content') remoteText.insert(0, 'R');
    else remoteText.format(0, 1, { fontSize: { value: 32, tokenRef: null } });
    Y.applyUpdate(f.doc, Y.encodeStateAsUpdate(remote, vector), {});
    const fragment = f.graph.getNode('text')!.components.text!.doc;
    const localText = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    f.mutate(true, () => {
      if (kind === 'content') localText.insert(localText.length, 'L');
      else localText.format(2, 1, { fontSize: { value: 40, tokenRef: null } });
    });
    f.metrics({ width: 153, height: 48 });
    f.updates.length = 0;
    f.frame();
    expect(
      f.localScene.getEffectiveNode('text')!.components.transform.width,
    ).toBe(153);
    expect(f.updates).toHaveLength(0);
    expect(f.graph.getNode('text')!.components.transform.width).toBe(50);
    f.system.destroy();
    remote.destroy();
  },
);

it.each(['fixed', 'automatic-distribution', 'main-fill'] as const)(
  'keeps wrapped cross-axis geometry private for received frame width and owned child height with %s runtime fallback',
  (fallback) => {
    const f = fixture('auto-width', false, undefined, (graph) => {
      graph.removeNode('text');
      const frame = createNode('frame', {
        transform: { width: 200, height: 20 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'horizontal',
            wrap: true,
            sizing: {
              horizontal: fallback === 'fixed' ? 'fixed' : 'hug',
              vertical: 'hug',
            },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: {
              mode:
                fallback === 'automatic-distribution' ? 'between' : 'packed',
              gap: 0,
            },
            counterAxis: { mode: 'auto', gap: 0 },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      });
      frame.id = 'frame';
      graph.addNode(frame);
      for (const [id, x] of [
        ['first', 0],
        ['second', 80],
      ] as const) {
        const child = createNode('rect', {
          transform: { x, y: 0, width: 80, height: 20 },
        });
        child.id = id;
        graph.addNode(child, 'frame');
        if (fallback === 'main-fill' && id === 'first')
          graph.updateComponent(child.id, 'layoutChild', {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          });
      }
    });
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
    const remote = new SceneGraph(peer, peer.getMap('nodes'), {});
    remote.updateComponent('frame', 'transform', { width: 100 });
    Y.applyUpdate(
      f.doc,
      Y.encodeStateAsUpdate(peer, Y.encodeStateVector(f.doc)),
      {},
    );
    f.mutate(true, () =>
      f.graph.updateComponent('first', 'transform', { height: 30 }),
    );
    expect(
      f.graph.getNode('frame')!.components.children!.flexLayout!.sizing
        .horizontal,
    ).toBe(fallback === 'fixed' ? 'fixed' : 'hug');
    f.updates.length = 0;
    f.frame(['frame', 'first', 'second']);
    expect(f.updates).toHaveLength(0);
    expect(f.graph.getNode('frame')!.components.transform.height).toBe(20);
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform.height,
    ).toBe(50);
    expect(
      f.localScene.getEffectiveNode('second')!.components.transform.y,
    ).toBe(30);
    f.system.destroy();
    peer.destroy();
  },
);

it('keeps affine AutoFit width and origin private for received child height and owned x', () => {
  const f = fixture('auto-width', false, undefined, (graph) => {
    graph.removeNode('text');
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 20, height: 100 },
    });
    group.id = 'group';
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: -40, y: 40, width: 100, height: 20, rotation: 90 },
    });
    child.id = 'rotated';
    graph.addNode(child, 'group');
  });
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
  const remote = new SceneGraph(peer, peer.getMap('nodes'), {});
  remote.updateComponent('rotated', 'transform', { height: 40 });
  Y.applyUpdate(
    f.doc,
    Y.encodeStateAsUpdate(peer, Y.encodeStateVector(f.doc)),
    {},
  );
  f.mutate(true, () =>
    f.graph.updateComponent('rotated', 'transform', { x: -35 }),
  );
  f.updates.length = 0;
  f.frame(['group', 'rotated']);
  expect(f.updates).toHaveLength(0);
  expect(f.graph.getNode('group')!.components.transform).toMatchObject({
    x: 0,
    width: 20,
  });
  expect(
    f.localScene.getEffectiveNode('group')!.components.transform,
  ).toMatchObject({ x: -5, width: 40 });
  f.system.destroy();
  peer.destroy();
});

it('publishes a fresh owned wrap request after completed text height was retained by a private parent', () => {
  const f = fixture('auto-height', true, undefined, undefined, (width) => ({
    width,
    height: width === 50 ? 20 : 40,
  }));
  f.mutate(false, () =>
    f.graph.updateComponent('frame', 'children', {
      flexLayout: {
        ...f.graph.getNode('frame')!.components.children!.flexLayout!,
        padding: { top: 10, right: 0, bottom: 0, left: 0 },
      },
    }),
  );
  f.mutate(true, () =>
    f.graph.updateComponent('text', 'text', { maxLines: 3 }),
  );
  f.frame();
  expect(f.graph.getNode('text')!.components.transform.height).toBe(20);
  expect(f.graph.getNode('frame')!.components.transform.height).toBe(20);
  expect(
    f.localScene.getEffectiveNode('frame')!.components.transform.height,
  ).toBe(30);
  // Same provider/resource generation; only an owned semantic wrap-width edit.
  f.mutate(true, () =>
    f.graph.updateComponent('text', 'transform', { width: 25 }),
  );
  f.updates.length = 0;
  f.frame();
  expect(f.graph.getNode('text')!.components.transform.height).toBe(40);
  expect(f.updates).toHaveLength(1);
  expect(f.graph.getNode('frame')!.components.transform.height).toBe(20);
  expect(
    f.localScene.getEffectiveNode('frame')!.components.transform.height,
  ).toBe(50);
  f.system.destroy();
});

it('keeps affine Flex reservations private for received rotated height and owned sibling width without wrapping', () => {
  const f = fixture('auto-width', false, undefined, (graph) => {
    graph.removeNode('text');
    const frame = createNode('frame', {
      transform: { width: 40, height: 100 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          wrap: false,
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    frame.id = 'frame';
    graph.addNode(frame);
    const rotated = createNode('rect', {
      transform: { x: -40, y: 40, width: 100, height: 20, rotation: 90 },
    });
    rotated.id = 'rotated';
    graph.addNode(rotated, 'frame');
    const sibling = createNode('rect', {
      transform: { x: 20, y: 0, width: 20, height: 100 },
    });
    sibling.id = 'sibling';
    graph.addNode(sibling, 'frame');
  });
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
  const remote = new SceneGraph(peer, peer.getMap('nodes'), {});
  remote.updateComponent('rotated', 'transform', { height: 40 });
  Y.applyUpdate(
    f.doc,
    Y.encodeStateAsUpdate(peer, Y.encodeStateVector(f.doc)),
    {},
  );
  f.mutate(true, () =>
    f.graph.updateComponent('sibling', 'transform', { width: 30 }),
  );
  f.updates.length = 0;
  f.frame(['frame', 'rotated', 'sibling']);
  expect(f.updates).toHaveLength(0);
  expect(f.graph.getNode('frame')!.components.transform.width).toBe(40);
  expect(
    f.localScene.getEffectiveNode('frame')!.components.transform.width,
  ).toBeCloseTo(70);
  expect(
    f.localScene.getEffectiveNode('sibling')!.components.transform.x,
  ).toBeCloseTo(40);
  f.system.destroy();
  peer.destroy();
});

describe('canonical replacements retire only their private fields', () => {
  function layoutPeer() {
    const source = new Y.Doc();
    const sourceGraph = new SceneGraph(source, source.getMap('nodes'), {});
    const frame = createNode('frame', {
      transform: { width: 200, height: 100 },
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    frame.id = 'frame';
    sourceGraph.addNode(frame);
    const child = createNode('rect', { transform: { width: 50, height: 20 } });
    child.id = 'child';
    sourceGraph.addNode(child, 'frame');
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(source));
    const graph = new SceneGraph(peer, peer.getMap('nodes'), {});
    const localScene = new LocalScene(graph);
    const system = new SceneGeometrySystem();
    system.init({
      localScene,
      state: {
        getGraph: () => graph,
        getEditingState: () => ({ nodeId: null }),
        commitEphemeral: (write: () => void) => write(),
      },
    } as never);
    const writes: Uint8Array[] = [];
    peer.on('update', (bytes, _origin, _doc, transaction) => {
      if (transaction.local) writes.push(bytes);
    });
    system.update();
    const deliver = (write: () => void) => {
      const clock = Y.encodeStateVector(peer);
      source.transact(write, {});
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(source, clock));
      system.update();
    };
    return { sourceGraph, graph, localScene, system, writes, deliver };
  }

  it('shows received fixed width then height while retaining the other private axis and emitting no peer writes', () => {
    const f = layoutPeer();
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform,
    ).toMatchObject({ width: 70, height: 40 });
    expect(f.writes).toHaveLength(0);
    f.deliver(() => {
      f.sourceGraph.updateComponent('frame', 'transform', { width: 90 });
      f.sourceGraph.updateComponent('frame', 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        },
      });
    });
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform,
    ).toMatchObject({ width: 90, height: 40 });
    expect(f.graph.getNode('frame')!.components.transform).toMatchObject({
      width: 90,
      height: 100,
    });
    f.deliver(() => {
      f.sourceGraph.updateComponent('frame', 'transform', { height: 60 });
      f.sourceGraph.updateComponent('frame', 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      });
    });
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform,
    ).toMatchObject({ width: 90, height: 60 });
    expect(f.graph.getNode('child')!.components.transform.x).toBe(0);
    expect(f.writes).toHaveLength(0);
    f.system.destroy();
  });

  it('retires a parent private Hug width when a received child-only Fill change makes its runtime axis Fixed', () => {
    const f = layoutPeer();
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform.width,
    ).toBe(70);
    f.deliver(() =>
      f.sourceGraph.updateComponent('child', 'layoutChild', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      }),
    );
    expect(
      f.graph.getNode('frame')!.components.children!.flexLayout!.sizing
        .horizontal,
    ).toBe('hug');
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform,
    ).toMatchObject({ width: 200, height: 40 });
    expect(
      f.localScene.getEffectiveNode('child')!.components.transform.width,
    ).toBe(180);
    expect(f.graph.getNode('child')!.components.transform.width).toBe(50);
    expect(f.writes).toHaveLength(0);
    f.system.destroy();
  });

  it('retires a Hug axis changed to Fixed even when canonical numeric width is unchanged', () => {
    const f = layoutPeer();
    f.deliver(() =>
      f.sourceGraph.updateComponent('frame', 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        },
      }),
    );
    expect(
      f.localScene.getEffectiveNode('frame')!.components.transform,
    ).toMatchObject({ width: 200, height: 40 });
    expect(f.writes).toHaveLength(0);
    f.system.destroy();
  });
});

function receive(
  f: ReturnType<typeof fixture>,
  write: (graph: SceneGraph, doc: Y.Doc) => void,
) {
  const remote = new Y.Doc();
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(f.doc));
  const graph = new SceneGraph(remote, remote.getMap('nodes'), {});
  const vector = Y.encodeStateVector(f.doc);
  write(graph, remote);
  Y.applyUpdate(f.doc, Y.encodeStateAsUpdate(remote, vector), {});
  remote.destroy();
}
function xml(graph: SceneGraph, id = 'text') {
  let paragraph = graph
    .getNode(id)!
    .components.text!.doc.get(0) as Y.XmlElement;
  while (paragraph.nodeName !== 'paragraph')
    paragraph = paragraph.get(0) as Y.XmlElement;
  return { paragraph, text: paragraph.get(0) as Y.XmlText };
}
function row(graph: SceneGraph, group = false, prefix = '') {
  graph.removeNode('text');
  const frame = createNode(group ? 'group' : 'frame', {
    transform: { x: 0, y: 0, width: 100, height: 20 },
  });
  const frameId = `${prefix}frame`;
  frame.id = frameId;
  graph.addNode(frame);
  if (!group)
    graph.updateComponent(frameId, 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 0 },
        alignment: { horizontal: 'start', vertical: 'start' },
      },
    });
  for (const [id, x] of [
    ['a', 0],
    ['b', 50],
  ] as const) {
    const child = createNode('rect', {
      transform: { x, y: 0, width: 50, height: 20 },
    });
    child.id = `${prefix}${id}`;
    graph.addNode(child, frameId);
  }
  const other = createNode('frame');
  other.id = `${prefix}other`;
  graph.addNode(other);
}

describe('final fix wave contributors', () => {
  it('keeps received intrinsic text fields private while separate owned fields publish', () => {
    const keys = [
      'textCase',
      'paragraphIndent',
      'listStyle',
      'bulletStyle',
    ] as const;
    const unusedListSpacing = 'unused-list-spacing';
    const initialize = (graph: SceneGraph, ids: readonly string[] = keys) => {
      graph.removeNode('text');
      for (const key of ids) {
        const node = createNode('text', {
          transform: { width: 50, height: 20 },
        });
        node.id = key;
        const text = node.components.text!;
        text.autoResize = 'auto-width';
        text.doc = buildTextDocFragment([
          { runs: [{ text: 'Text', marks: [] }] },
        ]);
        graph.addNode(node);
        if (key === 'listStyle' || key === 'bulletStyle') {
          const doc = graph.getNode(key)!.components.text!.doc;
          const list = new Y.XmlElement('bullet_list');
          const item = new Y.XmlElement('list_item');
          const paragraph = new Y.XmlElement('paragraph');
          paragraph.insert(0, [new Y.XmlText('Text')]);
          item.insert(0, [paragraph]);
          list.insert(0, [item]);
          doc.delete(0, doc.length);
          doc.insert(0, [list]);
        }
      }
    };
    const received = fixture('auto-width', false, undefined, (graph) =>
      initialize(graph, [...keys, unusedListSpacing]),
    );
    const owned = fixture('auto-width', false, undefined, initialize);
    try {
      received.metrics({ width: 153, height: 48 });
      owned.metrics({ width: 153, height: 48 });
      for (const key of keys) {
        const edit = (graph: SceneGraph) => {
          const { paragraph, text } = xml(graph, key);
          if (key === 'textCase')
            text.format(0, text.length, { textCase: { value: 'upper' } });
          else if (key === 'paragraphIndent')
            paragraph.setAttribute('paragraphIndent', 12 as never);
          else {
            const list = graph
              .getNode(key)!
              .components.text!.doc.get(0) as Y.XmlElement;
            (key === 'bulletStyle'
              ? list
              : (list.get(0) as Y.XmlElement)
            ).setAttribute(key, 'none');
          }
          const measured = flattenTextDoc(
            graph.getNode(key)!.components.text!,
            () => 0,
          ).paragraphs[0]!;
          if (key === 'textCase')
            expect(measured.spans[0]!.textCase).toBe('upper');
          else if (key === 'paragraphIndent')
            expect(measured.paragraphIndent).toBe(12);
          else expect(measured.listStyle).toBe('none');
        };

        received.provider(true);
        receive(received, edit);
        received.mutate(true, () =>
          xml(received.graph, key).text.format(0, 4, {
            fontSize: { value: 32, tokenRef: null },
          }),
        );
        received.updates.length = 0;
        received.frame([key]);
        expect
          .soft(
            received.localScene.getEffectiveNode(key)!.components.transform
              .width,
            key,
          )
          .toBe(153);
        expect
          .soft(received.graph.getNode(key)!.components.transform.width, key)
          .toBe(50);
        expect.soft(received.updates, key).toHaveLength(0);

        owned.provider(true);
        expect
          .soft(owned.graph.getNode(key)!.components.transform.width, key)
          .toBe(50);
        owned.mutate(true, () => edit(owned.graph));
        owned.updates.length = 0;
        owned.frame([key]);
        expect
          .soft(owned.graph.getNode(key)!.components.transform.width, key)
          .toBe(153);
        expect.soft(owned.updates, key).toHaveLength(1);
      }

      received.provider(true);
      expect(
        received.graph.getNode(unusedListSpacing)!.components.transform.width,
      ).toBe(50);
      receive(received, (graph) =>
        xml(graph, unusedListSpacing).paragraph.setAttribute(
          'listSpacing',
          12 as never,
        ),
      );
      expect(
        xml(received.graph, unusedListSpacing).paragraph.getAttribute(
          'listSpacing',
        ),
      ).toBe(12);
      received.mutate(true, () =>
        xml(received.graph, unusedListSpacing).text.format(0, 4, {
          fontSize: { value: 32, tokenRef: null },
        }),
      );
      received.updates.length = 0;
      received.frame([unusedListSpacing]);
      expect(
        received.graph.getNode(unusedListSpacing)!.components.transform.width,
      ).toBe(153);
      expect(received.updates).toHaveLength(1);
    } finally {
      for (const f of [received, owned]) {
        f.system.destroy();
        f.graph.destroy();
        f.doc.destroy();
      }
    }
  });

  it('keeps received participation decisions private in each independently authored container', () => {
    const stations = [
      ['hide', false],
      ['absolute', false],
      ['remove', false],
      ['reparent', false],
      ['remove', true],
      ['reparent', true],
    ] as const;
    const f = fixture('auto-width', false, undefined, (graph) => {
      stations.forEach(([, group], index) =>
        row(graph, group, `station-${index}-`),
      );
    });
    try {
      for (const [index, [kind, group]] of stations.entries()) {
        const label = `${group ? 'AutoFit' : 'Flex'} ${kind}`;
        const prefix = `station-${index}-`;
        const frame = `${prefix}frame`;
        const first = `${prefix}a`;
        const second = `${prefix}b`;
        const width = () =>
          f.localScene.getEffectiveNode(frame)!.components.transform.width;
        expect.soft(width(), `before ${label}`).toBe(100);
        receive(f, (graph) => {
          if (kind === 'hide')
            graph.updateComponent(second, 'appearance', { visible: false });
          else if (kind === 'absolute')
            graph.updateComponent(second, 'layoutChild', {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              participation: 'absolute',
            });
          else if (kind === 'remove') graph.removeNode(second);
          else graph.moveNode(second, `${prefix}other`);
        });
        f.updates.length = 0;
        f.frame([frame, first]);
        expect.soft(width(), label).toBe(50);
        expect.soft(f.updates, label).toHaveLength(0);

        f.mutate(true, () =>
          f.graph.updateComponent(first, 'transform', { width: 60 }),
        );
        f.updates.length = 0;
        f.frame([frame, first]);
        expect.soft(width(), label).toBe(60);
        expect.soft(f.updates, label).toHaveLength(0);
      }
    } finally {
      f.system.destroy();
      f.graph.destroy();
      f.doc.destroy();
    }
  });

  it.each([false, true])(
    'F2 owned deletion repairs surviving container (AutoFit=%s)',
    (group) => {
      const f = fixture('auto-width', false, undefined, (graph) =>
        row(graph, group),
      );
      f.mutate(true, () => f.graph.removeNode('b'));
      f.updates.length = 0;
      f.frame(['frame', 'a']);
      expect(f.graph.getNode('frame')!.components.transform.width).toBe(50);
      expect(f.updates).toHaveLength(1);
      f.system.destroy();
    },
  );

  it.each(['weight', 'add', 'remove', 'presence'] as const)(
    'F3 actual received stroke %s is a Flex inset contributor',
    (kind) => {
      const stroke = {
        ...createDefaultStroke(),
        position: 'inside' as const,
        weight: uniformValue(2),
      };
      const f = fixture('auto-width', false, undefined, (graph) => {
        row(graph);
        graph.updateComponent('frame', 'children', {
          flexLayout: {
            ...graph.getNode('frame')!.components.children!.flexLayout!,
            strokesIncludedInLayout: true,
          },
        });
        if (kind !== 'add' && kind !== 'presence')
          graph.insertCollectionItem('frame', 'strokes', stroke);
      });
      receive(f, (graph, doc) => {
        if (kind === 'weight')
          graph.updateCollectionItem('frame', 'strokes', firstStrokeId(graph), {
            weight: uniformValue(4),
          });
        else if (kind === 'remove')
          graph.removeCollectionItem('frame', 'strokes', firstStrokeId(graph));
        else if (kind === 'presence') {
          doc.getMap<Y.Map<unknown>>('nodes').get('frame')!.delete('strokes');
          graph.insertCollectionItem('frame', 'strokes', stroke);
        } else graph.insertCollectionItem('frame', 'strokes', stroke);
      });
      f.mutate(true, () =>
        f.graph.updateComponent('a', 'transform', { width: 60 }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'a']);
      expect(
        f.localScene.getEffectiveNode('frame')!.components.transform.width,
      ).toBe(110 + (kind === 'weight' ? 8 : kind === 'remove' ? 0 : 4));
      expect(f.updates).toHaveLength(0);
      f.system.destroy();
    },
  );

  it.each([true, false])(
    'F4 Fixed hard minimum follows stroke publication ownership (owned=%s)',
    (owned) => {
      const f = fixture('fixed', false, undefined, (graph) => {
        graph.removeNode('text');
        const frame = createNode('frame', {
          transform: { x: 0, y: 0, width: 32, height: 100 },
          children: {
            clipContent: false,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              alignment: { horizontal: 'start', vertical: 'start' },
              distribution: { mode: 'packed', gap: 0 },
              padding: { top: 7, right: 13, bottom: 17, left: 19 },
              strokesIncludedInLayout: true,
            },
          },
        });
        frame.id = 'frame';
        graph.addNode(frame);
        const child = createNode('rect', {
          transform: { x: 19, y: 7, width: 1, height: 20 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            bounds: { horizontal: { max: 1 }, vertical: {} },
          },
        });
        child.id = 'child';
        graph.addNode(child, frame.id);
      });
      try {
        f.mutate(owned, () =>
          f.graph.insertCollectionItem('frame', 'strokes', {
            ...createDefaultStroke(),
            position: 'inside',
            weight: uniformValue(6),
          }),
        );
        f.updates.length = 0;
        for (let frame = 0; frame < 3; frame += 1) f.frame(['frame', 'child']);
        expect(f.graph.getNode('frame')!.components.transform.width).toBe(
          owned ? 44 : 32,
        );
        expect(
          f.localScene.getEffectiveNode('frame')!.components.transform.width,
        ).toBe(44);
        expect(f.graph.getNode('child')!.components.transform).toMatchObject({
          x: owned ? 25 : 19,
          y: owned ? 13 : 7,
        });
        expect(
          f.localScene.getEffectiveNode('child')!.components.transform,
        ).toMatchObject({ x: 25, y: 13 });
        expect(f.updates).toHaveLength(owned ? 1 : 0);
        expect(f.localScene.isEmpty()).toBe(owned);
      } finally {
        f.system.destroy();
        f.graph.destroy();
        f.doc.destroy();
      }
    },
  );

  it('publishes the distinct inset geometry as an owned stroke is added, weighted and removed', () => {
    const stroke = {
      ...createDefaultStroke(),
      position: 'inside' as const,
      weight: uniformValue(2),
    };
    const f = fixture('auto-width', false, undefined, (graph) => {
      row(graph);
      graph.updateComponent('frame', 'children', {
        flexLayout: {
          ...graph.getNode('frame')!.components.children!.flexLayout!,
          strokesIncludedInLayout: true,
        },
      });
    });
    try {
      const steps = [
        [
          'add',
          () => f.graph.insertCollectionItem('frame', 'strokes', stroke),
          104,
          2,
        ],
        [
          'weight',
          () =>
            f.graph.updateCollectionItem(
              'frame',
              'strokes',
              firstStrokeId(f.graph),
              {
                weight: uniformValue(4),
              },
            ),
          108,
          4,
        ],
        [
          'remove',
          () =>
            f.graph.removeCollectionItem(
              'frame',
              'strokes',
              firstStrokeId(f.graph),
            ),
          100,
          0,
        ],
      ] as const;
      for (const [name, change, width, x] of steps) {
        f.mutate(true, change);
        f.updates.length = 0;
        f.frame(['frame', 'a', 'b']);
        expect
          .soft(f.graph.getNode('frame')!.components.transform.width, name)
          .toBe(width);
        expect.soft(f.graph.getNode('a')!.components.transform.x, name).toBe(x);
        expect.soft(f.localScene.isEmpty(), name).toBe(true);
      }
    } finally {
      f.system.destroy();
      f.graph.destroy();
      f.doc.destroy();
    }
  });

  it.each([true, false])(
    'F3 received paint-only stroke does not taint owned layout (included=%s)',
    (included) => {
      const f = fixture('auto-width', false, undefined, (graph) => {
        row(graph);
        graph.updateComponent('frame', 'children', {
          flexLayout: {
            ...graph.getNode('frame')!.components.children!.flexLayout!,
            strokesIncludedInLayout: included,
          },
        });
        graph.insertCollectionItem('frame', 'strokes', {
          ...createDefaultStroke(),
          position: 'inside',
          weight: uniformValue(2),
        });
      });
      receive(f, (graph) =>
        graph.updateCollectionItem(
          'frame',
          'strokes',
          firstStrokeId(graph),
          included
            ? { paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } } }
            : { weight: uniformValue(20) },
        ),
      );
      f.mutate(true, () =>
        f.graph.updateComponent('a', 'transform', { width: 60 }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'a']);
      expect(f.graph.getNode('frame')!.components.transform.width).toBe(
        included ? 114 : 110,
      );
      expect(f.updates).toHaveLength(1);
      f.system.destroy();
    },
  );

  it.each(['override', 'source', 'variant'] as const)(
    'F4 resolved instance %s remains unowned beside owned outer allocation',
    (kind) => {
      const f = fixture('auto-width', false, undefined, (graph) => {
        row(graph);
        graph.removeNode('a');
        graph.removeNode('b');
        graph.updateComponent('frame', 'children', {
          flexLayout: {
            ...graph.getNode('frame')!.components.children!.flexLayout!,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        });
        const set = createNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        });
        set.id = 'set';
        graph.addNode(set);
        for (const [id, padding] of [
          ['variant', 5],
          ['variant2', 7],
        ] as const) {
          const variant = createNode('frame', {
            componentVariant: { coordinates: {} },
            transform: { width: 40, height: 20 },
            children: {
              clipContent: false,
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                direction: 'horizontal',
                sizing: { horizontal: 'hug', vertical: 'hug' },
                padding: { top: 5, right: padding, bottom: 5, left: padding },
                distribution: { mode: 'packed', gap: 0 },
              },
            },
          });
          variant.id = id;
          graph.addNode(variant, 'set');
          const child = createNode('rect', {
            transform: { x: padding, y: 5, width: 30, height: 10 },
            componentLayer: { id: componentLayerId(id + '-child') },
          });
          child.id = id + '-child';
          graph.addNode(child, id);
        }
        const instance = createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: { x: 0, y: 0, rotation: 0, width: 40, height: 20 },
        });
        instance.id = 'instance';
        graph.addNode(instance, 'frame');
        const fill = createNode('rect', {
          transform: { x: 40, width: 60, height: 20 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          },
        });
        fill.id = 'fill';
        graph.addNode(fill, 'frame');
      });
      receive(f, (graph) => {
        if (kind === 'override')
          graph.updateComponent('instance', 'instanceOverrides', {
            properties: [
              {
                layerPath: [],
                property: {
                  kind: 'component-field',
                  component: 'children',
                  path: ['flexLayout', 'padding', 'left'],
                },
                value: { kind: 'value', value: 9 },
              },
            ],
          });
        else if (kind === 'source')
          graph.updateComponent('variant-child', 'transform', { width: 34 });
        else
          graph.updateComponent('instance', 'instance', {
            variantId: 'variant2',
          });
      });
      f.mutate(true, () =>
        f.graph.updateComponent('frame', 'transform', { width: 110 }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'instance', 'fill']);
      expect(
        f.localScene.getEffectiveNode('fill')!.components.transform.width,
      ).toBe(66);
      expect(f.updates).toHaveLength(0);
      f.system.destroy();
    },
  );

  it('F4 cross-page source resolution stays unproved beside an owned outer allocation', () => {
    const sourceDoc = new Y.Doc();
    const source = new SceneGraph(sourceDoc, sourceDoc.getMap('nodes'), {});
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    source.addNode(set);
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { width: 40, height: 20 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    variant.id = 'variant';
    source.addNode(variant, 'set');
    const child = createNode('rect', {
      transform: { x: 5, y: 5, width: 30, height: 10 },
      componentLayer: { id: componentLayerId('source-child') },
    });
    child.id = 'source-child';
    source.addNode(child, 'variant');
    const f = fixture(
      'auto-width',
      false,
      undefined,
      (graph) => {
        row(graph);
        graph.removeNode('a');
        graph.removeNode('b');
        graph.updateComponent('frame', 'children', {
          flexLayout: {
            ...graph.getNode('frame')!.components.children!.flexLayout!,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        });
        const instance = createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: { x: 0, y: 0, rotation: 0, width: 40, height: 20 },
        });
        instance.id = 'instance';
        graph.addNode(instance, 'frame');
        const fill = createNode('rect', {
          transform: { x: 40, width: 60, height: 20 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          },
        });
        fill.id = 'fill';
        graph.addNode(fill, 'frame');
      },
      undefined,
      () => ({
        ...createTestComponentIndex(source, 'source'),
        resolveComponentSet: ({ nodeId }) =>
          nodeId === 'set'
            ? {
                address: { pageId: 'source', nodeId },
                node: source.getNode('set')!,
                scene: source,
              }
            : undefined,
      }),
    );
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(sourceDoc));
    const peerGraph = new SceneGraph(peer, peer.getMap('nodes'), {});
    const vector = Y.encodeStateVector(sourceDoc);
    peerGraph.updateComponent('source-child', 'transform', { width: 34 });
    Y.applyUpdate(sourceDoc, Y.encodeStateAsUpdate(peer, vector), {});
    f.mutate(true, () =>
      f.graph.updateComponent('frame', 'transform', { width: 110 }),
    );
    f.updates.length = 0;
    f.frame(['frame', 'instance', 'fill']);
    expect(
      f.localScene.getEffectiveNode('fill')!.components.transform.width,
    ).toBe(66);
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
    sourceDoc.destroy();
    peer.destroy();
  });

  it('F5 fixed text baseline retains owned work while metrics are unavailable', () => {
    const f = fixture('fixed', false, undefined, (graph) => {
      const frame = createNode('frame', {
        transform: { width: 200, height: 100 },
      });
      frame.id = 'frame';
      graph.addNode(frame);
      graph.updateComponent('frame', 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'baseline' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      });
      graph.moveNode('text', 'frame');
      const rect = createNode('rect', {
        transform: { x: 50, width: 50, height: 50 },
      });
      rect.id = 'rect';
      graph.addNode(rect, 'frame');
    });
    f.baseline(10, true);
    f.mutate(true, () =>
      xml(f.graph).text.format(0, 4, {
        fontSize: { value: 32, tokenRef: null },
      }),
    );
    f.updates.length = 0;
    f.frame(['frame', 'text', 'rect']);
    expect(f.updates).toHaveLength(0);
    f.baseline(10);
    f.frame(['frame', 'text', 'rect']);
    expect(f.graph.getNode('text')!.components.transform.y).toBe(30);
    expect(f.updates).toHaveLength(1);
    f.baseline(15);
    f.mutate(true, () =>
      f.graph.updateComponent('rect', 'transform', { height: 60 }),
    );
    f.updates.length = 0;
    f.frame(['frame', 'text', 'rect']);
    expect(f.localScene.getEffectiveNode('text')!.components.transform.y).toBe(
      33,
    );
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });
});

it('bounds ledger observation to changed nodes and resets parent, stroke and resource snapshots on rebind/disposal', () => {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
  row(graph);
  graph.batchUpdate(() => {
    for (let index = 0; index < 100; index += 1) {
      const node = createNode('rect');
      node.id = `unrelated-${index}`;
      graph.addNode(node);
    }
  });
  const ledger = new GeometryInputLedger();
  ledger.bind(graph);
  const all = vi.spyOn(graph, 'getAllNodes');
  const reads = vi.spyOn(graph, 'getNode');
  const unsubscribe = graph.subscribeAll(
    (_ids, info) => {
      if (info?.facts) ledger.record(graph, info.facts, null);
    },
    { causal: true },
  );
  graph.removeNode('b');
  expect(all).not.toHaveBeenCalled();
  // The observer, including SceneGraph's own removal, stays independent of
  // the hundred untouched roots. No page traversal is hidden in causal ingress.
  expect(reads.mock.calls.length).toBeLessThan(20);
  expect(ledger.causes({ nodeId: 'b', quantity: 'allocated-inline' })).toEqual(
    [],
  );
  expect(
    ledger.causes({ nodeId: 'frame', quantity: 'allocated-inline' }),
  ).toHaveLength(1);
  ledger.baselineResource('a', {});
  ledger.baselineResource('a', {});
  expect(ledger.causes({ nodeId: 'a', quantity: 'baseline' })).toHaveLength(1);
  ledger.bind(graph);
  expect(
    ledger.causes({ nodeId: 'frame', quantity: 'allocated-inline' }),
  ).toEqual([]);
  expect(ledger.causes({ nodeId: 'a', quantity: 'baseline' })).toEqual([]);
  ledger.baselineResource('a', {});
  // First availability after binding is a new unowned resource, not trust
  // inherited from the prior binding's observation.
  expect(ledger.causes({ nodeId: 'a', quantity: 'baseline' })).toHaveLength(1);
  const replacement = createNode('rect');
  replacement.id = 'b';
  graph.addNode(replacement, 'other');
  ledger.clear();
  ledger.bind(graph);
  graph.removeNode('b');
  expect(
    ledger.causes({ nodeId: 'frame', quantity: 'allocated-inline' }),
  ).toEqual([]);
  expect(
    ledger.causes({ nodeId: 'other', quantity: 'allocated-inline' }),
  ).toHaveLength(1);
  ledger.dispose();
  expect(
    ledger.causes({ nodeId: 'other', quantity: 'allocated-inline' }),
  ).toEqual([]);
  unsubscribe();
  all.mockRestore();
  reads.mockRestore();
  doc.destroy();
});

function baselineRow(graph: SceneGraph) {
  const frame = createNode('frame', {
    transform: { width: 200, height: 100 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'baseline' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 0 },
      },
    },
  });
  frame.id = 'frame';
  graph.addNode(frame);
  graph.moveNode('text', 'frame');
  const rect = createNode('rect', {
    transform: { x: 50, width: 50, height: 50 },
  });
  rect.id = 'rect';
  graph.addNode(rect, 'frame');
}

describe('residual F5 first baseline provenance', () => {
  it.each(['absent', 'unavailable'] as const)(
    'keeps first %s resource private beside an owned sibling and permits a fresh semantic request',
    (initialProvider) => {
      const f = fixture(
        'fixed',
        false,
        undefined,
        baselineRow,
        undefined,
        undefined,
        initialProvider,
      );
      f.baseline(10);
      f.provider(true);
      f.mutate(true, () =>
        f.graph.updateComponent('rect', 'transform', { height: 60 }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'text', 'rect']);
      expect(
        f.localScene.getEffectiveNode('text')!.components.transform.y,
      ).toBe(38);
      expect(f.updates).toHaveLength(0);
      // A new actual text request under this same resource may own its answer;
      // the synthetic resource cause must not become permanent taint.
      f.mutate(true, () =>
        xml(f.graph).text.format(0, 4, {
          fontSize: { value: 32, tokenRef: null },
        }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'text', 'rect']);
      expect(f.graph.getNode('text')!.components.transform.y).toBe(38);
      expect(f.updates).toHaveLength(1);
      f.baseline(15);
      f.mutate(true, () =>
        f.graph.updateComponent('rect', 'transform', { height: 70 }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'text', 'rect']);
      expect(
        f.localScene.getEffectiveNode('text')!.components.transform.y,
      ).toBe(41);
      expect(f.updates).toHaveLength(0);
      f.mutate(true, () =>
        xml(f.graph).text.format(0, 4, {
          fontSize: { value: 40, tokenRef: null },
        }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'text', 'rect']);
      expect(f.graph.getNode('text')!.components.transform.y).toBe(41);
      expect(f.updates).toHaveLength(1);
      f.system.destroy();
    },
  );

  it('does not mistake owned participation for a pending text measurement', () => {
    const f = fixture(
      'fixed',
      false,
      undefined,
      (graph) => {
        baselineRow(graph);
        graph.updateComponent('text', 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          participation: 'absolute',
        });
      },
      undefined,
      undefined,
      'unavailable',
    );
    f.mutate(true, () => {
      f.graph.updateComponent('text', 'layoutChild', { participation: 'flow' });
      f.graph.updateComponent('rect', 'transform', { height: 60 });
    });
    f.baseline(10);
    f.updates.length = 0;
    f.frame(['frame', 'text', 'rect']);
    expect(f.localScene.getEffectiveNode('text')!.components.transform.y).toBe(
      38,
    );
    expect(f.updates).toHaveLength(0);
    f.system.destroy();
  });

  it.each(['absent', 'unavailable'] as const)(
    'retains an owned font through an initially %s oracle',
    (initialProvider) => {
      const f = fixture(
        'fixed',
        false,
        undefined,
        baselineRow,
        undefined,
        undefined,
        initialProvider,
      );
      f.mutate(true, () =>
        xml(f.graph).text.format(0, 4, {
          fontSize: { value: 32, tokenRef: null },
        }),
      );
      f.updates.length = 0;
      f.frame(['frame', 'text', 'rect']);
      expect(f.updates).toHaveLength(0);
      f.baseline(10);
      f.provider(true);
      f.frame(['frame', 'text', 'rect']);
      expect(f.graph.getNode('text')!.components.transform.y).toBe(30);
      expect(f.updates).toHaveLength(1);
      f.system.destroy();
    },
  );
});

describe('derived-background LocalScene echoes', () => {
  it('recognises only its own in-frame background write as already refed', () => {
    const f = fixture();
    f.mutate(false, () =>
      f.graph.updateComponent('text', 'text', { maxLines: 3 }),
    );
    f.metrics({ width: 153, height: 48 });
    const seen: { owner: unknown; refed: boolean }[] = [];
    const stop = f.localScene.subscribe((change) =>
      seen.push({
        owner: change.owner,
        refed: f.system.refeedsLocalSceneChange(change),
      }),
    );
    const dirty = {
      nodes: new Set(['text']),
      nodeTouches: new Map([['text', new Set(['text'])]]),
      editing: false,
    };
    f.system.update(dirty as never);
    // The private resize reached this frame's consumers with its exact touch…
    expect(dirty.nodeTouches.get('text')).toEqual(
      new Set(['text', 'transform']),
    );
    // …so forwarding its LocalScene change into the next frame is an echo.
    expect(seen.filter((entry) => entry.refed)).toHaveLength(1);
    // Another owner's edit is a real invalidation, inside or outside a frame.
    f.localScene.forOwner('preview').overrideNode('text', {
      appearance: { opacity: 0.5 },
    });
    expect(seen.at(-1)).toEqual({ owner: 'preview', refed: false });
    stop();
    f.system.destroy();
  });
});

/** Collection items are addressed by id: the frame's first stroke's. */
function firstStrokeId(graph: {
  getNode(id: string):
    | {
        components: {
          strokes?: { strokes: readonly { referenceId?: string }[] };
        };
      }
    | undefined;
}): string {
  return graph.getNode('frame')!.components.strokes!.strokes[0]!.referenceId!;
}
