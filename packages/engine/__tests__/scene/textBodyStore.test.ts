import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '../../src/testing';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  TEXT_BODY,
  TEXT_DOC,
  VALUE_SOURCES_RANGE_ANCHOR_PREFIX,
} from '../../src/scene/keys';
import {
  copyTextBodyCarrier,
  isTextBodyCarrier,
  MAX_SEEDED_BODY_BYTES,
  textBodyStoreFor,
  type TextBodyCarrier,
} from '../../src/scene/textBodyStore';
import {
  captureTextRange,
  resolvePinnedTextRange,
} from '../../src/nodes/text/textRange';
import {
  hydrateTextFragment,
  textFragmentToPmJson,
} from '../../src/nodes/text/textDocFragment';
import {
  readPlainText,
  setPlainTextOnYFragment,
} from '../../src/nodes/text/plainText';
import type { TextStep } from '../../src/history/types';
import {
  captureYjsTransaction,
  YjsHistoryTarget,
} from '../../src/crdt/yjsHistory';

function peer(clientID?: number) {
  const doc = new Y.Doc();
  if (clientID !== undefined) doc.clientID = clientID;
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, {});
  return { doc, nodes, graph };
}

function sync(from: Y.Doc, to: Y.Doc) {
  Y.applyUpdate(
    to,
    Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)),
    'peer',
  );
}

function textOf(graph: SceneGraph, id: string) {
  return readPlainText(graph.textBodyFragment(id)!);
}

function paragraph(text: string) {
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  };
}

/** A node stored the way documents from before body documents store it. */
function makeLegacy(nodes: Y.Map<Y.Map<unknown>>, id: string, text: string) {
  const yNode = nodes.get(id)!;
  const fragment = new Y.XmlFragment();
  yNode.doc!.transact(() => {
    yNode.delete(TEXT_BODY);
    yNode.set(TEXT_DOC, fragment);
    hydrateTextFragment(fragment, paragraph(text));
  });
  return fragment;
}

describe('text body documents', () => {
  it('stores a new body in its own document, carried by the node map', () => {
    const a = peer();
    const node = createTestNode('text');
    a.graph.addNode(node);
    a.graph.editTextBody(node.id, (body) => body.setPlainText('hello'));
    const yNode = a.nodes.get(node.id)!;
    expect(yNode.has(TEXT_DOC)).toBe(false);
    expect(isTextBodyCarrier(yNode.get(TEXT_BODY))).toBe(true);
    const fragment = a.graph.textBodyFragment(node.id)!;
    expect(fragment.doc).not.toBe(a.doc);
    expect(a.graph.getNode(node.id)!.components.text!.doc).toBe(fragment);

    // A fresh replica rebuilds the same body from the workspace update alone.
    const b = peer();
    sync(a.doc, b.doc);
    expect(textOf(b.graph, node.id)).toBe('hello');
  });

  it('reads a new body from the document it was seeded with, and keeps writing through it', () => {
    const a = peer();
    const node = createTestNode('text');
    a.graph.addNode(node);
    const carrier = a.nodes.get(node.id)!.get(TEXT_BODY) as TextBodyCarrier;
    const seededWith = carrier.get(0);
    // The first read takes the seed rather than integrating its entry again.
    const fragment = a.graph.textBodyFragment(node.id)!;
    expect(fragment.doc!.guid.startsWith('text-body-seed-')).toBe(true);
    expect(fragment.doc!.clientID).toBe(a.doc.clientID);
    expect(textFragmentToPmJson(fragment)).toEqual(
      textFragmentToPmJson(node.components.text!.doc),
    );
    a.graph.editTextBody(node.id, (body) => body.setPlainText('hello'));
    expect(carrier.length).toBe(2);
    expect(carrier.get(0)).toEqual(seededWith);
    const b = peer();
    sync(a.doc, b.doc);
    expect(textOf(b.graph, node.id)).toBe('hello');
    expect(b.graph.textBodyFragment(node.id)!.doc!.guid).not.toMatch(/seed/);
  });

  it('keeps seed documents only up to a byte budget, the oldest going first', () => {
    const a = peer();
    // Each body's seed costs a little over a quarter of the budget.
    const text = 'x'.repeat(Math.ceil(MAX_SEEDED_BODY_BYTES / 16));
    const nodes = Array.from({ length: 5 }, () => {
      const node = createTestNode('text');
      setPlainTextOnYFragment(node.components.text!.doc, text);
      a.graph.addNode(node);
      return node;
    });
    const seeded = nodes.map((node) =>
      a.graph
        .textBodyFragment(node.id)!
        .doc!.guid.startsWith('text-body-seed-'),
    );
    expect(seeded).toEqual([false, false, true, true, true]);
    for (const node of nodes) expect(textOf(a.graph, node.id)).toBe(text);
  });

  it('merges concurrent edits of one body through the workspace updates', () => {
    const a = peer(1);
    const b = peer(2);
    const node = createTestNode('text');
    a.graph.addNode(node);
    a.graph.editTextBody(node.id, (body) => body.setPlainText('ab'));
    sync(a.doc, b.doc);
    const insert = (graph: SceneGraph, at: number, chars: string) =>
      graph.editTextBody(node.id, (body) => {
        const text = (body.fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
        text.insert(at, chars);
      });
    insert(a.graph, 1, 'X');
    insert(b.graph, 2, 'Y');
    sync(a.doc, b.doc);
    sync(b.doc, a.doc);
    expect(textOf(a.graph, node.id)).toBe('aXbY');
    expect(textOf(b.graph, node.id)).toBe('aXbY');
  });

  it('reads a legacy nested body in place and converts it on the first write', () => {
    const a = peer();
    const node = createTestNode('text');
    a.graph.addNode(node);
    const legacy = makeLegacy(a.nodes, node.id, 'colour me');
    expect(a.graph.textBodyFragment(node.id)).toBe(legacy);
    expect(a.graph.readTextBody(node.id)).toEqual(textFragmentToPmJson(legacy));

    // A colour-range anchor into the legacy body.
    const range = captureTextRange(legacy, { from: 1, to: 7 });
    const anchorKey = `${VALUE_SOURCES_RANGE_ANCHOR_PREFIX}r1`;
    a.doc.transact(() => a.nodes.get(node.id)!.set(anchorKey, range.anchor));

    a.graph.editTextBody(node.id, (body) =>
      body.applyMark('fontWeight', 700, { range: { from: 1, to: 3 } }),
    );
    const yNode = a.nodes.get(node.id)!;
    expect(yNode.has(TEXT_DOC)).toBe(false);
    const fragment = a.graph.textBodyFragment(node.id)!;
    expect(fragment).not.toBe(legacy);
    expect(readPlainText(fragment)).toBe('colour me');
    // The anchor now resolves inside the body document, to the same range.
    expect(
      resolvePinnedTextRange(fragment, {
        from: 0,
        to: 0,
        anchor: yNode.get(anchorKey) as string,
      }),
    ).toEqual({ from: 1, to: 7 });
  });

  it('converts identically on two peers and keeps the edits of both', () => {
    const a = peer(1);
    const node = createTestNode('text');
    a.graph.addNode(node);
    makeLegacy(a.nodes, node.id, 'base');
    const b = peer(2);
    sync(a.doc, b.doc);
    // Both convert concurrently (their first write), then edit.
    a.graph.editTextBody(node.id, (body) => body.setPlainText('from a'));
    b.graph.ensureTextBodyDocument(node.id);
    const bFragment = b.graph.textBodyFragment(node.id)!;
    b.graph.editTextBody(node.id, (body) => body.applyMark('fontWeight', 700));
    sync(a.doc, b.doc);
    sync(b.doc, a.doc);
    sync(a.doc, b.doc);
    expect(a.graph.readTextBody(node.id)).toEqual(
      b.graph.readTextBody(node.id),
    );
    expect(textOf(a.graph, node.id)).toBe('from a');
    // The losing peer keeps the body an editor bound to.
    expect(b.graph.textBodyFragment(node.id)).toBe(bFragment);
  });

  it('keeps item identity when a carrier is copied, so positions still resolve', () => {
    const a = peer();
    const node = createTestNode('text');
    a.graph.addNode(node);
    a.graph.editTextBody(node.id, (body) => body.setPlainText('anchored'));
    const range = captureTextRange(a.graph.textBodyFragment(node.id)!, {
      from: 2,
      to: 5,
    });
    const carrier = a.nodes.get(node.id)!.get(TEXT_BODY) as TextBodyCarrier;
    const copy = copyTextBodyCarrier(carrier);
    const other = createTestNode('text');
    a.graph.addNode(other);
    a.doc.transact(() => a.nodes.get(other.id)!.set(TEXT_BODY, copy));
    expect(
      resolvePinnedTextRange(textBodyStoreFor(a.doc).fragment(copy), range),
    ).toEqual({ from: 2, to: 5 });
  });

  it('reports a body edit with the same change facts as a nested body edit', () => {
    const run = (legacy: boolean) => {
      const a = peer();
      const node = createTestNode('text');
      node.id = 'n';
      a.graph.addNode(node);
      a.graph.editTextBody(node.id, (body) => body.setPlainText('abc'));
      const fragment = legacy
        ? makeLegacy(a.nodes, node.id, 'abc')
        : a.graph.textBodyFragment(node.id)!;
      const listener = vi.fn();
      a.graph.subscribeAll(listener, { causal: true });
      const text = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
      const facts: unknown[] = [];
      const step = (fn: () => void) => {
        a.doc.transact(fn);
        facts.push(listener.mock.calls.at(-1)?.[1].facts);
      };
      step(() => text.format(0, 2, { fontSize: 20 }));
      step(() =>
        (fragment.get(0) as Y.XmlElement).setAttribute('textAlign', 'right'),
      );
      step(() => text.insert(1, 'Z'));
      step(() => text.delete(0, 1));
      return facts;
    };
    expect(run(false)).toEqual(run(true));
  });

  it('does not report what a body did while its node was being added as a later edit', () => {
    const a = peer();
    const node = createTestNode('text');
    const facts: unknown[] = [];
    a.graph.subscribeAll((_dirty, batch) => facts.push(batch.facts), {
      causal: true,
    });
    a.graph.batchUpdate(() => {
      a.graph.addNode(node);
      a.graph.editTextBody(node.id, (body) =>
        body.setPlainText('typed while adding'),
      );
    });
    a.graph.editTextBody(node.id, (body) => body.applyMark('fontWeight', 700));
    expect(facts).toEqual([
      [{ kind: 'node', nodeId: node.id, change: 'added' }],
      [
        {
          kind: 'textBody',
          nodeId: node.id,
          replaced: false,
          content: false,
          formats: ['fontWeight'],
        },
      ],
    ]);
  });

  it('records body edits as text history steps and reverts them on the body', () => {
    const a = peer();
    const node = createTestNode('text');
    a.graph.addNode(node);
    a.graph.editTextBody(node.id, (body) => body.setPlainText('one'));
    const roots = new Map([['nodes', a.nodes as Y.AbstractType<unknown>]]);
    const rootNames = new Map([[a.nodes as Y.AbstractType<unknown>, 'nodes']]);
    const steps: ReturnType<typeof captureYjsTransaction> = [];
    const record = (transaction: Y.Transaction) =>
      steps.push(...captureYjsTransaction(transaction, rootNames as never));
    a.doc.on('afterTransaction', record);
    a.doc.transact(() =>
      a.graph.editTextBody(node.id, (body) => body.setPlainText('two')),
    );
    a.doc.off('afterTransaction', record);
    const text = steps.filter((step): step is TextStep => step.kind === 'text');
    expect(text).toHaveLength(1);
    const [{ entity, change }] = text as [TextStep];
    expect(entity).toEqual(['nodes', node.id, TEXT_BODY]);
    const target = new YjsHistoryTarget(a.doc, roots as never);
    expect(target.textChangeIsLive(entity, change)).toBe(true);
    target.transact({}, () => {
      expect(target.revertText(entity, change)).toBe(true);
    });
    expect(textOf(a.graph, node.id)).toBe('one');
    // The revert itself travels to peers like any body change.
    const b = peer();
    sync(a.doc, b.doc);
    expect(textOf(b.graph, node.id)).toBe('one');
  });
});
