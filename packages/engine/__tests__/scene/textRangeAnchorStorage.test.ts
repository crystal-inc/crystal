import { cssToRgba, type Fill } from '@repo/paint';
function fills(css: string): Fill[] {
  return [
    {
      referenceId: 'text-fill',
      paint: { type: 'solid', color: cssToRgba(css)! },
      opacity: 1,
      visible: true,
    },
  ];
}
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  captureTextRange,
  createStandaloneTextFragment,
  textRangeId,
  textRangeIdentity,
  textFragmentToPmJson,
  type TextRange,
} from '../../src/nodes';
import type { BaseNode } from '../../src/nodes/types';
import {
  bindingTargetKey,
  parseBindingTargetKey,
  writeResolvedValue,
} from '../../src/tokens';
import {
  VALUE_SOURCES,
  VALUE_SOURCES_RANGE_ANCHOR_PREFIX,
} from '../../src/scene/keys';
import { deepCloneSubtree } from '../../src/scene';
import { prepareDuplicateForest } from '../../src/operations';
import type { SceneGraph } from '../../src/scene/SceneGraph';

const GREEN = { type: 'color', rgba: { r: 0, g: 1, b: 0, a: 1 } } as const;

function textNode(): BaseNode {
  const node = createTestNode('text');
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'redblue',
            marks: [{ type: 'fills', attrs: { value: fills('#0000ff') } }],
          },
        ],
      },
    ],
  });
  return node;
}

function yNodeOf(graph: SceneGraph, id: string): Y.Map<unknown> {
  return (graph as unknown as { yNodes: Y.Map<Y.Map<unknown>> }).yNodes.get(
    id,
  )!;
}

function bindRed(
  graph: SceneGraph,
  id: string,
): { key: string; range: TextRange } {
  const range = captureTextRange(graph.getNode(id)!.components.text!.doc, {
    from: 1,
    to: 4,
  });
  const key = bindingTargetKey({
    kind: 'fill',
    fillKey: 'text-fill',
    field: 'paint',
    range,
  });
  graph.updateComponent(id, 'valueSources', {
    sources: { [key]: { source: '{brand.green}' } },
  });
  return { key, range };
}

function rangedKey(node: BaseNode): string {
  const keys = Object.keys(node.components.valueSources?.sources ?? {});
  expect(keys).toHaveLength(1);
  return keys[0]!;
}

function insertAtStart(graph: SceneGraph, id: string, text: string): void {
  const paragraph = graph.getNode(id)!.components.text!.doc.get(0);
  if (!(paragraph instanceof Y.XmlElement))
    throw new Error('Expected a paragraph');
  const run = paragraph.get(0);
  if (!(run instanceof Y.XmlText)) throw new Error('Expected a text run');
  graph.batchUpdate(() => run.insert(0, text));
}

/** Recolor through the stored binding and report each run's colour. */
function recolorRuns(graph: SceneGraph, id: string) {
  writeResolvedValue(
    graph,
    id,
    parseBindingTargetKey(rangedKey(graph.getNode(id)!)),
    GREEN,
    16,
    'brand.green',
  );
  return (
    textFragmentToPmJson(graph.getNode(id)!.components.text!.doc).content![0]!
      .content as { text: string; marks?: { attrs: { value: Fill[] } }[] }[]
  ).map((run) => [run.text, run.marks?.[0]?.attrs.value]);
}

describe('text-colour range identity in valueSources', () => {
  it('persists a ranged key by id with its anchor in the node anchor table', () => {
    const graph = createStandaloneSceneGraph();
    const node = textNode();
    graph.addNode(node);
    const { key, range } = bindRed(graph, node.id);
    const id = textRangeId(range.anchor!);

    const yNode = yNodeOf(graph, node.id);
    const stored = [...(yNode.get(VALUE_SOURCES) as Y.Map<unknown>).keys()];
    expect(stored).toEqual([
      bindingTargetKey({
        kind: 'fill',
        fillKey: 'text-fill',
        field: 'paint',
        range: { from: 1, to: 4, id },
      }),
    ]);
    expect(stored[0]).not.toContain('anchor');
    expect(yNode.get(`${VALUE_SOURCES_RANGE_ANCHOR_PREFIX}${id}`)).toBe(
      range.anchor,
    );
    // The in-memory key is exactly the key that was written.
    expect(rangedKey(graph.getNode(node.id)!)).toBe(key);
    expect(textRangeIdentity({ from: 1, to: 4, id })).toBe(
      textRangeIdentity(range),
    );

    graph.removeComponent(node.id, 'valueSources');
    expect(
      [...yNode.keys()].filter((k) =>
        k.startsWith(VALUE_SOURCES_RANGE_ANCHOR_PREFIX),
      ),
    ).toEqual([]);
  });

  it('follows text inserted before the range', () => {
    const graph = createStandaloneSceneGraph();
    const node = textNode();
    graph.addNode(node);
    bindRed(graph, node.id);
    insertAtStart(graph, node.id, 'XY');
    expect(recolorRuns(graph, node.id)).toEqual([
      ['XY', undefined],
      ['red', fills('#00ff00ff')],
      ['blue', fills('#0000ff')],
    ]);
  });

  it('normalizes an anchored key written directly to storage on the next authored write', () => {
    const graph = createStandaloneSceneGraph();
    const node = textNode();
    graph.addNode(node);
    const legacyKey = bindingTargetKey({
      kind: 'fill',
      fillKey: 'text-fill',
      field: 'paint',
      range: captureTextRange(graph.getNode(node.id)!.components.text!.doc, {
        from: 1,
        to: 4,
      }),
    });
    const yNode = yNodeOf(graph, node.id);
    graph.batchUpdate(() => {
      const sources = new Y.Map<unknown>();
      yNode.set(VALUE_SOURCES, sources);
      sources.set(legacyKey, { source: '{brand.green}' });
    });
    expect(graph.getNode(node.id)!.components.valueSources).toEqual({
      sources: { [legacyKey]: { source: '{brand.green}' } },
    });

    graph.updateComponent(node.id, 'valueSources', {
      sources: { ...graph.getNode(node.id)!.components.valueSources!.sources },
    });
    const stored = [...(yNode.get(VALUE_SOURCES) as Y.Map<unknown>).keys()];
    expect(stored).toHaveLength(1);
    expect(stored[0]).not.toContain('anchor');
    expect(graph.getNode(node.id)!.components.valueSources).toEqual({
      sources: { [legacyKey]: { source: '{brand.green}' } },
    });
    insertAtStart(graph, node.id, 'X');
    expect(recolorRuns(graph, node.id)).toEqual([
      ['X', undefined],
      ['red', fills('#00ff00ff')],
      ['blue', fills('#0000ff')],
    ]);
  });

  it('keeps a clone bound to the same characters of its own text', () => {
    const graph = createStandaloneSceneGraph();
    const node = textNode();
    graph.addNode(node);
    bindRed(graph, node.id);
    const [clone] = deepCloneSubtree(graph, node.id, 'independent');
    graph.addNode(clone!);
    insertAtStart(graph, clone!.id, 'X');
    expect(recolorRuns(graph, clone!.id)).toEqual([
      ['X', undefined],
      ['red', fills('#00ff00ff')],
      ['blue', fills('#0000ff')],
    ]);
    // The source is untouched by the clone's edit.
    expect(recolorRuns(graph, node.id)).toEqual([
      ['red', fills('#00ff00ff')],
      ['blue', fills('#0000ff')],
    ]);
  });

  it('keeps a duplicate bound to the same characters after an edit before the range', () => {
    const graph = createStandaloneSceneGraph();
    const node = textNode();
    graph.addNode(node);
    bindRed(graph, node.id);
    const prepared = prepareDuplicateForest(graph, [node.id]);
    if (!prepared.ok) throw new Error('Expected a prepared duplicate');
    const materialized = prepared.prepared.materialize(graph, new Map());
    expect(materialized.ok).toBe(true);
    const copyId = prepared.prepared.roots[0]!.resultId;
    insertAtStart(graph, copyId, 'Q');
    expect(recolorRuns(graph, copyId)).toEqual([
      ['Q', undefined],
      ['red', fills('#00ff00ff')],
      ['blue', fills('#0000ff')],
    ]);
  });
});
