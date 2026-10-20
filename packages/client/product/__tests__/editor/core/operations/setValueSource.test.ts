import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  SELECTION_KEY,
  type SelectionSnapshot,
} from '@/features/editor/core/workspace/selectionSnapshot';
import { uniformValue } from '@repo/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  resolveInstanceCollectionItems,
  type SceneGraph,
} from '@repo/engine/scene';
import type { Token, TokenSet } from '@repo/engine/tokens';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { createDefaultStroke } from '@repo/paint';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setValueSource } from '@/features/editor/core/operations/values';
import { addTestSet, setTestToken } from '../../../_tokenTestUtils';

/**
 * Integration tests for `setValueSource`. Each test boots
 * a fresh in-memory `WorkspaceDoc` (no IDB), attaches the scene store shim,
 * adds a node, then asserts against the GRAPH (resolved component value AND
 * the `valueSources` entry) — engine truth, not spies.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});
async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `ws-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detachScene = attachSceneGraph(page.sceneGraph);
  cleanups.push(() => {
    detachScene();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph: page.sceneGraph };
}

function makeSet(id: string, tokens: Record<string, Token>): TokenSet {
  return { id, name: id, tokens };
}

async function addNode(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  node: BaseNode,
): Promise<void> {
  await doc.atomic('add node', () => graph.addNode(node));
}

async function addToken(doc: WorkspaceDoc, setId: string, token: Token) {
  await doc.atomic('seed token', () => {
    if (!doc.tokenStore.getSet(setId)) {
      addTestSet(doc.tokenStore, makeSet(setId, {}));
    }
    setTestToken(doc.tokenStore, setId, token.name, token);
  });
}

const WIDTH = { kind: 'transform', field: 'width' } as const;

describe('setValueSource', () => {
  it('expression "25 + 3" → width 28 + entry stored', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 10, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);
    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: '25 + 3',
    });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(28);
    expect(
      updated.components.valueSources?.sources['transform:width']?.source,
    ).toBe('25 + 3');
  });

  it('unit literal "1rem" (base 16) → width 16 + entry stored', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 10, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);
    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: '1rem',
    });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(16);
    expect(
      updated.components.valueSources?.sources['transform:width']?.source,
    ).toBe('1rem');
  });

  it('plain number "100" → width 100 + NO entry', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 10, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);
    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: '100',
    });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(100);
    expect(
      updated.components.valueSources?.sources['transform:width'],
    ).toBeUndefined();
  });

  it('plain number clears a pre-existing source entry', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 10, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);

    // First set a non-trivial source so an entry exists.
    await setValueSource({ nodeId: node.id, target: WIDTH, text: '1rem' });
    expect(
      graph.getNode(node.id)!.components.valueSources?.sources[
        'transform:width'
      ],
    ).toBeDefined();

    // Now a plain number must drop it.
    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: '100',
    });
    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(100);
    expect(updated.components.valueSources).toBeUndefined();
  });

  it('reference "{spacing.base}" → entry + resolved px', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 10, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);
    await addToken(doc, 'spacing', {
      name: 'spacing.base',
      type: 'sizing',
      value: { type: 'sizing', source: '24' } as Token['value'],
    });

    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: '{spacing.base}',
    });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(24);
    expect(
      updated.components.valueSources?.sources['transform:width']?.source,
    ).toBe('{spacing.base}');
  });

  it('invalid "abc" retains the source and last valid width', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 42, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);
    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: 'abc',
    });

    expect(res.ok).toBe(false);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(42);
    expect(
      updated.components.valueSources?.sources['transform:width']?.source,
    ).toBe('abc');
  });

  it('unresolvable reference retains the source and last valid width', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', {
      transform: { width: 42, x: 0, y: 0, height: 100, rotation: 0 },
    });
    await addNode(doc, graph, node);

    const res = await setValueSource({
      nodeId: node.id,
      target: WIDTH,
      text: '{does.not.exist}',
    });

    expect(res.ok).toBe(false);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(42);
    expect(
      updated.components.valueSources?.sources['transform:width']?.source,
    ).toBe('{does.not.exist}');
  });
});

/**
 * Stroke width is a COLLECTION target (`{ kind:'stroke', strokeKey, field:'width' }`).
 * Unlike transform (which writes straight to the component), the write-back must
 * locate the stroke inside `strokes[]` by its `referenceId`, which every
 * stored stroke carries. The trivial plain-number commit path once skipped the
 * identity step and the typed width was silently dropped — the field reverted
 * to 1. These lock the collection-target commit.
 */
const strokeWidth = (key: string) =>
  ({ kind: 'stroke', strokeKey: key, field: 'width' }) as const;

function firstStroke(graph: SceneGraph, id: string) {
  return graph.getNode(id)!.components.strokes!.strokes[0]!;
}

async function addRectWithStroke(
  doc: WorkspaceDoc,
  graph: SceneGraph,
): Promise<BaseNode> {
  const node = createNode('rect', {
    transform: { width: 100, x: 0, y: 0, height: 100, rotation: 0 },
    strokes: { strokes: [createDefaultStroke()] }, // width 1; minted an id on add
  });
  await addNode(doc, graph, node);
  return node;
}

describe('setValueSource — stroke width (collection target)', () => {
  it('plain number "8" persists to strokes[0].width (was silently reverted to 1)', async () => {
    const { doc, graph } = await setup();
    const node = await addRectWithStroke(doc, graph);

    const res = await setValueSource({
      nodeId: node.id,
      target: strokeWidth(firstStroke(graph, node.id).referenceId!),
      text: '8',
    });

    expect(res.ok).toBe(true);
    expect(firstStroke(graph, node.id).weight).toEqual(uniformValue(8));
    // Plain number keeps NO source metadata.
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });

  it('blur-style plain number "12" persists to strokes[0].width', async () => {
    const { doc, graph } = await setup();
    const node = await addRectWithStroke(doc, graph);
    const res = await setValueSource({
      nodeId: node.id,
      target: strokeWidth(firstStroke(graph, node.id).referenceId!),
      text: '12',
    });
    expect(res.ok).toBe(true);
    expect(firstStroke(graph, node.id).weight).toEqual(uniformValue(12));
  });

  it('unit literal "8px" → width 8 + entry stored (non-trivial path not regressed)', async () => {
    const { doc, graph } = await setup();
    const node = await addRectWithStroke(doc, graph);
    const res = await setValueSource({
      nodeId: node.id,
      target: strokeWidth(firstStroke(graph, node.id).referenceId!),
      text: '8px',
    });

    expect(res.ok).toBe(true);
    expect(firstStroke(graph, node.id).weight).toEqual(uniformValue(8));
    const sources = graph.getNode(node.id)!.components.valueSources!.sources;
    expect(Object.values(sources).map((s) => s.source)).toContain('8px');
  });

  it('plain "8" clears a prior "1rem" stroke entry and still persists width 8', async () => {
    const { doc, graph } = await setup();
    const node = await addRectWithStroke(doc, graph);

    // Prime a non-trivial source (stamps a referenceId + stores the entry).
    await setValueSource({
      nodeId: node.id,
      target: strokeWidth(firstStroke(graph, node.id).referenceId!),
      text: '1rem',
    });
    expect(firstStroke(graph, node.id).weight).toEqual(uniformValue(16));

    // A plain number must drop the entry AND still land — even though clearing
    // the entry strips the stroke's (now-orphan) referenceId.
    const res = await setValueSource({
      nodeId: node.id,
      target: strokeWidth(firstStroke(graph, node.id).referenceId!),
      text: '8',
    });
    expect(res.ok).toBe(true);
    expect(firstStroke(graph, node.id).weight).toEqual(uniformValue(8));
    expect(graph.getNode(node.id)!.components.valueSources).toBeUndefined();
  });

  it('reference "{border.w}" → resolved px + entry (token binding not regressed)', async () => {
    const { doc, graph } = await setup();
    const node = await addRectWithStroke(doc, graph);
    await addToken(doc, 'stroke', {
      name: 'border.w',
      type: 'strokeWidth',
      value: { type: 'strokeWidth', source: '3' } as Token['value'],
    });

    const res = await setValueSource({
      nodeId: node.id,
      target: strokeWidth(firstStroke(graph, node.id).referenceId!),
      text: '{border.w}',
    });

    expect(res.ok).toBe(true);
    expect(firstStroke(graph, node.id).weight).toEqual(uniformValue(3));
    const sources = graph.getNode(node.id)!.components.valueSources!.sources;
    expect(Object.values(sources).map((s) => s.source)).toContain('{border.w}');
  });
});

describe('setValueSource — inherited instance collection target', () => {
  it('materializes the complete effects collection before editing the addressed effect', async () => {
    const { doc, graph } = await setup();
    const main = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [
          {
            type: 'dropShadow',
            referenceId: 'effect-1',
            visible: true,
            radius: 4,
            spread: 0,
            offset: { x: 0, y: 4 },
          },
          { type: 'blur', visible: true, radius: 7, referenceId: 'effect-2' },
        ],
      },
    });
    const instance = createInstanceNode({
      componentSetId: main.id,
      variantId: main.id,
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
    });
    await doc.atomic('add component fixture', () => {
      graph.addNode(main);
      graph.addNode(instance);
    });

    expect(graph.getNode(instance.id)!.components.effects).toBeUndefined();

    const res = await setValueSource({
      nodeId: instance.id,
      target: {
        kind: 'effect',
        effectKey: 'effect-2',
        field: 'radius',
        itemIndex: 1,
      },
      text: '18',
    });

    expect(res.ok).toBe(true);
    expect(
      graph.getNode(instance.id)!.components.effects?.effects,
    ).toMatchObject([
      { type: 'dropShadow', radius: 4 },
      { type: 'blur', radius: 18 },
    ]);
    expect(graph.getNode(main.id)!.components.effects?.effects).toMatchObject([
      { type: 'dropShadow', radius: 4 },
      { type: 'blur', radius: 7 },
    ]);
  });

  it('committing the value already shown leaves the instance inheriting', async () => {
    // A property field commits on blur, so clicking into any appearance number
    // and clicking away commits the value it already displayed. An override is
    // permanent and invisible — nothing in the UI tells an instance that owns
    // its appearance from one still following its component — so treating that
    // as an edit detaches the instance silently and forever.
    const { doc, graph } = await setup();
    const main = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [
          { type: 'blur', visible: true, radius: 7, referenceId: 'effect-1' },
        ],
      },
    });
    const instance = createInstanceNode({
      componentSetId: main.id,
      variantId: main.id,
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
    });
    await doc.atomic('add component fixture', () => {
      graph.addNode(main);
      graph.addNode(instance);
    });

    const res = await setValueSource({
      nodeId: instance.id,
      target: {
        kind: 'effect',
        effectKey: 'effect-1',
        field: 'radius',
        itemIndex: 0,
      },
      text: '7', // exactly what the field was showing
    });

    expect(res.ok).toBe(true);
    expect(graph.getNode(instance.id)!.components.effects).toBeUndefined();

    // Proven the only way override presence can be: change the component and
    // see whether this instance still follows.
    await doc.atomic('edit main', () => {
      graph.updateCollectionItem(
        main.id,
        'effects',
        graph.getNode(main.id)!.components.effects!.effects[0]!.referenceId!,
        { radius: 21 },
      );
    });
    const node = graph.getNode(instance.id)!;
    expect(
      resolveInstanceCollectionItems(graph, node, 'effects'),
    ).toMatchObject([{ radius: 21 }]);
  });

  it('a real edit through the same path does create the override', async () => {
    // The other half of the rule: the discard must not swallow an actual change.
    const { doc, graph } = await setup();
    const main = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [
          { type: 'blur', visible: true, radius: 7, referenceId: 'effect-1' },
        ],
      },
    });
    const instance = createInstanceNode({
      componentSetId: main.id,
      variantId: main.id,
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
    });
    await doc.atomic('add component fixture', () => {
      graph.addNode(main);
      graph.addNode(instance);
    });

    const res = await setValueSource({
      nodeId: instance.id,
      target: {
        kind: 'effect',
        effectKey: 'effect-1',
        field: 'radius',
        itemIndex: 0,
      },
      text: '18',
    });

    expect(res.ok).toBe(true);
    expect(
      graph.getNode(instance.id)!.components.effects?.effects,
    ).toMatchObject([{ radius: 18 }]);
  });

  it('leaves an inheriting instance inheriting when the edit cannot resolve', async () => {
    // Materializing the collection happens BEFORE the value is resolved, and an
    // unresolvable source returns rather than throwing — so `doc.atomic` never
    // rolls it back. Without an explicit undo the instance would silently stop
    // following its component, with nothing on screen to say so: the collection
    // it now owns is byte-identical to the one it was inheriting a moment ago.
    const { doc, graph } = await setup();
    const main = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [
          { type: 'blur', visible: true, radius: 7, referenceId: 'effect-1' },
        ],
      },
    });
    const instance = createInstanceNode({
      componentSetId: main.id,
      variantId: main.id,
      transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
    });
    await doc.atomic('add component fixture', () => {
      graph.addNode(main);
      graph.addNode(instance);
    });

    const res = await setValueSource({
      nodeId: instance.id,
      target: {
        kind: 'effect',
        effectKey: 'effect-1',
        field: 'radius',
        itemIndex: 0,
      },
      text: '{does.not.exist}',
    });

    expect(res.ok).toBe(false);
    expect(graph.getNode(instance.id)!.components.effects).toBeUndefined();
    expect(graph.getNode(instance.id)!.components.valueSources).toBeUndefined();
  });
});

it.each([false, true])(
  'preserves captured source history across queued value-source admission (inherited collection: %s)',
  async (inherited) => {
    const { doc, graph } = await setup();
    const template = createNode('frame', {
      effects: {
        effects: [
          { type: 'blur', visible: true, radius: 7, referenceId: 'effect-1' },
        ],
      },
    });
    const node = inherited
      ? createInstanceNode({
          componentSetId: template.id,
          variantId: template.id,
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        })
      : createNode('rect');
    graph.addNode(template);
    graph.addNode(node);
    const page = doc.getPages()[0]!;
    const snapshot: SelectionSnapshot = {
      targets: [{ kind: 'node', nodeId: node.id }],
      hoveredTarget: null,
      editingPathId: null,
    };
    let release!: () => void;
    const pending = runWorkspaceAction(
      doc,
      'External I/O',
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    while (!release) await Promise.resolve();
    const result = setValueSource(
      {
        nodeId: node.id,
        target: inherited
          ? {
              kind: 'effect',
              effectKey: 'effect-1',
              field: 'radius',
              itemIndex: 0,
            }
          : WIDTH,
        text: '18',
      },
      { doc, graph, page, captureSelection: () => snapshot },
      true,
    );
    const completed = result.catch((error) => error);
    try {
      release();
      await pending;
      expect(await completed).toMatchObject({ ok: true });
      expect(
        doc.undo.manager.undoStack.at(-1)?.meta.get(SELECTION_KEY),
      ).toEqual(snapshot);
      if (inherited)
        expect(
          graph.getNode(node.id)?.components.effects?.effects,
        ).toMatchObject([{ radius: 18 }]);
      else expect(graph.getNode(node.id)?.components.transform.width).toBe(18);
    } finally {
      release();
      await pending;
    }
  },
);
