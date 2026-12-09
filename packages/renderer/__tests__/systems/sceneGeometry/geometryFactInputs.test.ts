import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  type SceneChangeFact,
  type SceneGraphCausalBatchInfo,
} from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  geometryFactInputs,
  replacedComponentFields,
} from '../../../src/systems/sceneGeometry/causalGeometry';
import {
  legacyGeometryEffects,
  type GeometryBatchEffects,
} from './_legacyRawGeometryInputs';

/** The same effects, read from the engine's semantic facts. */
function semanticEffects(
  facts: readonly SceneChangeFact[],
): GeometryBatchEffects {
  const inputs = [];
  const membership = [];
  const removed = [];
  for (const fact of facts) {
    const read = geometryFactInputs(fact);
    if (read.membership) membership.push(fact.nodeId);
    if (fact.kind === 'node' && fact.change === 'removed')
      removed.push(fact.nodeId);
    for (const label of read.labels)
      inputs.push({ nodeId: fact.nodeId, label, partial: read.partial });
  }
  const replaced: Record<string, string[]> = {};
  for (const [id, fields] of replacedComponentFields(facts))
    replaced[id] = [...fields];
  return {
    changed: facts.map((fact) => fact.nodeId),
    removed,
    membership,
    inputs,
    replaced,
  };
}

/** Order-insensitive within one batch: grouping differs, revisions must not. */
function canonical(effects: GeometryBatchEffects) {
  const sorted = (values: readonly string[]) => [...new Set(values)].sort();
  return {
    changed: sorted(effects.changed),
    removed: sorted(effects.removed),
    membership: sorted(effects.membership),
    inputs: effects.inputs
      .map(({ nodeId, label, partial }) => `${nodeId} ${label} ${partial}`)
      .sort(),
    replaced: Object.fromEntries(
      Object.entries(effects.replaced)
        .map(([id, fields]) => [id, sorted(fields)] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
}

function harness() {
  const doc = new Y.Doc();
  const yNodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, yNodes, {});
  const legacy: GeometryBatchEffects[] = [];
  const semantic: GeometryBatchEffects[] = [];
  graph.subscribeAll(
    (_ids, info: SceneGraphCausalBatchInfo) =>
      semantic.push(semanticEffects(info.facts)),
    { causal: true },
  );
  // Registered after the graph: sees the very same events, in a second reading.
  yNodes.observeDeep((events) =>
    legacy.push(legacyGeometryEffects(events, yNodes)),
  );
  const steps: string[] = [];
  return {
    doc,
    yNodes,
    graph,
    step(label: string, write: () => void) {
      const before = legacy.length;
      write();
      steps.push(label);
      expect(legacy.length, label).toBeGreaterThan(before);
    },
    compare() {
      expect(semantic.map(canonical)).toEqual(legacy.map(canonical));
      return { batches: legacy.length, steps: steps.length };
    },
    batches: legacy,
  };
}

function add(
  graph: SceneGraph,
  type: 'frame' | 'rect' | 'text',
  id: string,
  parentId?: string,
): void {
  const node = createNode(type, { transform: { width: 50, height: 20 } });
  node.id = id;
  if (type === 'text')
    node.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Text', marks: [] }] },
    ]);
  graph.addNode(node, parentId);
}

describe('semantic change facts revise exactly the geometry inputs the raw Yjs events did', () => {
  it('across structure, component fields, collections, text bodies and received updates', () => {
    const h = harness();
    const { graph, doc, yNodes } = h;
    h.step('frame', () => add(graph, 'frame', 'frame'));
    h.step('frame2', () => add(graph, 'frame', 'frame2'));
    h.step('child a', () => add(graph, 'rect', 'a', 'frame'));
    h.step('child b', () => add(graph, 'rect', 'b', 'frame'));
    h.step('text', () => add(graph, 'text', 't', 'frame'));
    h.step('flex', () =>
      graph.updateComponent('frame', 'children', {
        flexLayout: { ...DEFAULT_FLEX_LAYOUT },
      }),
    );
    h.step('size', () =>
      graph.updateComponent('a', 'transform', { width: 99, height: 7 }),
    );
    h.step('position', () =>
      graph.updateComponent('a', 'transform', { x: 3, y: 4 }),
    );
    h.step('rotation', () =>
      graph.updateComponent('a', 'transform', { rotation: 15 }),
    );
    h.step('layout child', () =>
      graph.updateComponent('a', 'layoutChild', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        participation: 'absolute',
      }),
    );
    h.step('constraints', () =>
      graph.updateComponent('a', 'constraints', {
        horizontal: 'max',
        vertical: 'scale',
      }),
    );
    h.step('hide', () =>
      graph.updateComponent('b', 'appearance', { visible: false }),
    );
    h.step('opacity', () =>
      graph.updateComponent('b', 'appearance', { opacity: 0.5 }),
    );
    h.step('move', () => graph.moveNode('b', 'frame2'));
    h.step('reorder', () => graph.moveNode('a', 'frame', 0));
    h.step('rename', () => graph.updateNode('a', { name: 'Renamed' }));
    const strokeId = (
      graph.insertCollectionItem as unknown as (
        ...args: unknown[]
      ) => string | undefined
    )('frame', 'strokes', {
      ...createDefaultStroke(),
      position: 'inside',
      weight: uniformValue(4),
    });
    const strokeRef = strokeId ?? 0;
    const updateStroke = graph.updateCollectionItem as unknown as (
      ...args: unknown[]
    ) => void;
    h.step('stroke weight', () =>
      updateStroke.call(graph, 'frame', 'strokes', strokeRef, {
        weight: uniformValue(9),
      }),
    );
    h.step('stroke paint', () =>
      updateStroke.call(graph, 'frame', 'strokes', strokeRef, {
        opacity: 0.5,
      }),
    );
    h.step('fill', () =>
      (
        graph.insertCollectionItem as unknown as (...args: unknown[]) => void
      ).call(graph, 'a', 'fills', {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        opacity: 1,
        visible: true,
      }),
    );
    // The frozen raw reading knows a body nested in the node map, so these
    // steps edit a legacy body (one a document from before body documents
    // carries). A body document's edits report the same facts as the nested
    // body's (`@repo/engine` textBodyStore.test.ts).
    h.step('legacy body', () =>
      doc.transact(() => {
        const node = yNodes.get('t')!;
        const legacy = new Y.XmlFragment();
        node.set('text:doc', legacy);
        legacy.insert(0, [new Y.XmlElement('paragraph')]);
        (legacy.get(0) as Y.XmlElement).insert(0, [new Y.XmlText('')]);
        node.delete('text:body');
      }),
    );
    const body = yNodes.get('t')!.get('text:doc') as Y.XmlFragment;
    const paragraph = body.get(0) as Y.XmlElement;
    const run = paragraph.get(0) as Y.XmlText;
    h.step('type', () => doc.transact(() => run.insert(0, 'ab')));
    h.step('bold', () =>
      doc.transact(() => run.format(0, 3, { bold: { value: true } })),
    );
    h.step('font size', () =>
      doc.transact(() => run.format(0, 3, { fontSize: { value: 30 } })),
    );
    h.step('type + format', () =>
      doc.transact(() => {
        run.insert(1, 'c');
        run.format(0, 2, { letterSpacing: { value: 2 } });
      }),
    );
    h.step('paragraph attrs', () =>
      doc.transact(() => {
        paragraph.setAttribute('textAlign', 'right');
        paragraph.setAttribute('color', 'x');
      }),
    );
    h.step('new paragraph', () =>
      doc.transact(() => body.insert(1, [new Y.XmlElement('paragraph')])),
    );
    h.step('auto resize', () =>
      graph.updateComponent('t', 'text', { autoResize: 'fixed' } as never),
    );
    h.step('replace body', () =>
      graph.updateComponent('t', 'text', {
        doc: buildTextDocFragment([{ runs: [{ text: 'New', marks: [] }] }]),
      } as never),
    );
    h.step('attach body', () =>
      doc.transact(() => yNodes.get('t')!.set('text:doc', new Y.XmlFragment())),
    );
    // A writer that only knows the legacy index key (an older client).
    h.step('legacy reorder', () =>
      doc.transact(() => yNodes.get('a')!.set('sys:index', 'zz')),
    );
    h.step('batched', () =>
      graph.batchUpdate(() => {
        graph.updateComponent('frame2', 'transform', {
          width: 300,
          height: 200,
        });
        graph.updateComponent('frame2', 'appearance', { visible: false });
        graph.moveNode('t', 'frame2');
      }),
    );
    // Received from a peer: the same reading regardless of where it was made.
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    const peerGraph = new SceneGraph(peer, peer.getMap('nodes'), {});
    const vector = Y.encodeStateVector(doc);
    peerGraph.updateComponent('a', 'transform', { width: 1 });
    peerGraph.moveNode('a', 'frame2');
    peerGraph.updateComponent('frame', 'children', {
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, wrap: true } as never,
    });
    h.step('remote', () =>
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, vector), 'network'),
    );
    const replacement = new Y.Map<unknown>();
    for (const [key, value] of yNodes.get('a')!)
      replacement.set(
        key,
        value instanceof Y.AbstractType ? value.clone() : value,
      );
    h.step('recreate', () => doc.transact(() => yNodes.set('a', replacement)));
    h.step('remove', () => graph.removeNode('frame2'));
    const { batches } = h.compare();
    expect(batches).toBeGreaterThanOrEqual(30);
    // The comparison is not vacuous: placement, text, stroke and field inputs ran.
    const labels = new Set(
      h.batches.flatMap((batch) => batch.inputs.map((input) => input.label)),
    );
    for (const label of [
      'node',
      'placement.parent',
      'placement.order',
      'transform.width',
      'transform.x',
      'appearance.visible',
      'layoutChild',
      'constraints.horizontal',
      'children.flexLayout',
      'strokes',
      'text.content',
      'text.format.fontSize',
      'text.format.textAlign',
      'text.autoResize',
      'text.body',
    ])
      expect(labels, label).toContain(label);
  });
});

describe('text layout formats', () => {
  it('a paragraph wrap-strategy edit revises the text intrinsic geometry', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(doc, doc.getMap('nodes'), {});
    add(graph, 'text', 't');
    const labels: string[] = [];
    graph.subscribeAll(
      (_ids, info: SceneGraphCausalBatchInfo) => {
        for (const fact of info.facts)
          labels.push(...geometryFactInputs(fact).labels);
      },
      { causal: true },
    );
    doc.transact(() =>
      graph.editTextBody('t', (body) =>
        body.applyParagraphAttr('textWrapStrategy', 'balance'),
      ),
    );
    expect(labels).toContain('text.format.textWrapStrategy');
  });

  it('paint-only formats revise no geometry', () => {
    for (const key of ['fills', 'textDecoration', 'listSpacing', 'order'])
      expect(
        geometryFactInputs({
          kind: 'textBody',
          nodeId: 't',
          replaced: false,
          content: false,
          formats: [key],
        }).labels,
        key,
      ).toEqual([]);
  });
});
