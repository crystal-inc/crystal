import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  createStandaloneTextFragment,
  editDetachedTextBody,
  readPlainText,
  setPlainTextOnYFragment,
  textBodyRevision,
} from '../../src/nodes';
import type { SceneChangeFact } from '../../src/scene';

function graphWithText(text = 'hello') {
  const graph = createStandaloneSceneGraph();
  const node = { ...createTestNode('text'), id: 't' };
  node.components.text!.doc = createStandaloneTextFragment({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  graph.addNode(node);
  return graph;
}

describe('SceneGraph text-body capability', () => {
  it('edits the stored body in place and reports a textBody fact', () => {
    const graph = graphWithText();
    const live = graph.textBodyFragment('t')!;
    const facts: SceneChangeFact[] = [];
    graph.subscribeAll((_ids, batch) => facts.push(...batch.facts), {
      causal: true,
    });

    expect(graph.editTextBody('t', (body) => body.setPlainText('bye'))).toBe(
      true,
    );

    expect(graph.textBodyFragment('t')).toBe(live);
    expect(graph.getNode('t')!.components.text!.doc).toBe(live);
    expect(readPlainText(live)).toBe('bye');
    expect(graph.readTextBody('t')?.content?.[0]?.content).toEqual([
      { type: 'text', text: 'bye' },
    ]);
    expect(facts).toContainEqual(
      expect.objectContaining({
        kind: 'textBody',
        nodeId: 't',
        replaced: false,
        content: true,
      }),
    );
  });

  it('answers false and writes nothing for a node without a body', () => {
    const graph = graphWithText();
    graph.addNode({ ...createTestNode('rect'), id: 'r' });
    let called = false;
    expect(graph.editTextBody('r', () => (called = true))).toBe(false);
    expect(graph.editTextBody('missing', () => (called = true))).toBe(false);
    expect(called).toBe(false);
    expect(graph.readTextBody('r')).toBeUndefined();
    expect(graph.getTextBodyRevision('r')).toBeUndefined();
  });

  it('advances the body revision for every writer', () => {
    const graph = graphWithText();
    const first = graph.getTextBodyRevision('t')!;
    expect(graph.getTextBodyRevision('t')).toBe(first);

    graph.editTextBody('t', (body) => body.applyMark('fontWeight', 700));
    const afterEdit = graph.getTextBodyRevision('t')!;
    expect(afterEdit).toBeGreaterThan(first);

    // A writer that bypasses the capability — the editor's ySyncPlugin, a
    // remote update — still advances it.
    setPlainTextOnYFragment(graph.textBodyFragment('t')!, 'typed');
    expect(graph.getTextBodyRevision('t')!).toBeGreaterThan(afterEdit);
  });

  it('cannot reuse a pre-edit revision during an unpublished body transaction', () => {
    const graph = graphWithText();
    const fragment = graph.textBodyFragment('t')!;
    const before = graph.getTextBodyRevision('t');
    fragment.doc!.transact(() => {
      setPlainTextOnYFragment(fragment, 'first');
      const first = graph.getTextBodyRevision('t');
      expect(first).not.toBe(before);
      setPlainTextOnYFragment(fragment, 'second');
      expect(graph.getTextBodyRevision('t')).not.toBe(first);
    });
    expect(graph.getTextBodyRevision('t')).toBe(graph.getTextBodyRevision('t'));
  });

  it('gives a replaced body a revision no earlier body had', () => {
    const graph = graphWithText();
    const before = graph.getTextBodyRevision('t')!;
    graph.removeNode('t');
    graph.addNode({ ...createTestNode('text'), id: 't' });
    expect(graph.getTextBodyRevision('t')).not.toBe(before);
  });
});

describe('detached text bodies', () => {
  it('edits a body value through the same vocabulary', () => {
    const fragment = createStandaloneTextFragment({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }],
    });
    const revision = textBodyRevision(fragment);
    editDetachedTextBody(fragment, (body) => body.setPlainText('b'));
    expect(readPlainText(fragment)).toBe('b');
    expect(textBodyRevision(fragment)).toBeGreaterThan(revision);
  });
});
