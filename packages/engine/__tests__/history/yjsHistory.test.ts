import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  ABSENT,
  UNRESOLVED,
  attachYjsHistoryRecorder,
  onHistoryCollected,
  YjsHistoryTarget,
  type HistoryStep,
  type HistoryTarget,
} from '../../src/history';

/** A tiny document: one root `nodes` map; every write recorded under 'me'. */
function fixture() {
  const ydoc = new Y.Doc();
  const nodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const roots = new Map([['nodes', nodes]]);
  const batches: HistoryStep[][] = [];
  attachYjsHistoryRecorder(ydoc, {
    roots,
    accepts: () => true,
    onBatch: (batch) => batches.push([...batch.steps]),
    retainDeletions: () => true,
  });
  const target = new YjsHistoryTarget(ydoc, roots);
  return { ydoc, nodes, batches, target };
}

/** Invert recorded steps newest first, as the history manager does. */
function revert(target: HistoryTarget, steps: readonly HistoryStep[]): void {
  target.transact({ undo: true }, () => {
    for (const step of [...steps].reverse()) {
      if (step.kind === 'property') {
        if (target.readProperty(step.entity, step.key) === step.after)
          target.writeProperty(step.entity, step.key, step.before);
      } else if (step.kind === 'lifecycle') {
        const current = target.currentInstance(step.entity);
        if (current === UNRESOLVED) continue;
        const holds =
          step.after === null
            ? current === null
            : current !== null &&
              target.sameInstance(current, step.after, step.entity);
        if (!holds) continue;
        if (step.after) target.removeInstance(step.entity);
        if (step.before)
          target.restoreInstances([
            { entity: step.entity, instance: step.before },
          ]);
      } else target.revertText(step.entity, step.change);
    }
  });
}

function addNode(nodes: Y.Map<Y.Map<unknown>>, id: string): void {
  const node = new Y.Map<unknown>();
  node.set('x', 1);
  const fills = new Y.Array<Y.Map<unknown>>();
  const row = new Y.Map<unknown>();
  row.set('referenceId', 'f1');
  row.set('opacity', 1);
  fills.push([row]);
  node.set('fills', fills);
  const body = new Y.XmlFragment();
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText('hello')]);
  body.insert(0, [paragraph]);
  node.set('text:doc', body);
  nodes.set(id, node);
}

function text(nodes: Y.Map<Y.Map<unknown>>, id: string): Y.XmlText {
  const body = nodes.get(id)!.get('text:doc') as Y.XmlFragment;
  return (body.get(0) as Y.XmlElement).get(0) as Y.XmlText;
}

describe('Yjs history capture', () => {
  it('reports a created entity once, as a lifecycle step, not its contents', () => {
    const { ydoc, nodes, batches } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    expect(batches[0]).toEqual([
      expect.objectContaining({
        kind: 'lifecycle',
        entity: ['nodes', 'a'],
        before: null,
      }),
    ]);
  });

  it('reports properties, collection rows by id and text bodies separately', () => {
    const { ydoc, nodes, batches } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => {
      nodes.get('a')!.set('x', 2);
      const fills = nodes.get('a')!.get('fills') as Y.Array<Y.Map<unknown>>;
      (fills.get(0) as Y.Map<unknown>).set('opacity', 0.5);
      const row = new Y.Map<unknown>();
      row.set('referenceId', 'f2');
      fills.push([row]);
      text(nodes, 'a').insert(0, '>');
    });
    expect(batches[1]).toEqual(
      expect.arrayContaining([
        {
          kind: 'property',
          entity: ['nodes', 'a'],
          key: 'x',
          before: 1,
          after: 2,
        },
        {
          kind: 'property',
          entity: ['nodes', 'a', 'fills', '#f1'],
          key: 'opacity',
          before: 1,
          after: 0.5,
        },
        expect.objectContaining({
          kind: 'lifecycle',
          entity: ['nodes', 'a', 'fills', '#f2'],
          before: null,
        }),
        expect.objectContaining({
          kind: 'text',
          entity: ['nodes', 'a', 'text:doc'],
        }),
      ]),
    );
    expect(batches[1]).toHaveLength(4);
  });

  it('reads a key that did not exist as ABSENT, and an edit inside a removed entity not at all', () => {
    const { ydoc, nodes, batches } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => nodes.get('a')!.set('y', 3));
    ydoc.transact(() => {
      nodes.get('a')!.set('x', 9);
      nodes.delete('a');
    });
    expect(batches[1]).toEqual([
      {
        kind: 'property',
        entity: ['nodes', 'a'],
        key: 'y',
        before: ABSENT,
        after: 3,
      },
    ]);
    expect(batches[2]).toEqual([
      expect.objectContaining({
        kind: 'lifecycle',
        entity: ['nodes', 'a'],
        after: null,
      }),
    ]);
  });
});

describe('Yjs history target', () => {
  it('restores a removed entity as the SAME incarnation, so older text steps still apply', () => {
    const { ydoc, nodes, batches, target } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => text(nodes, 'a').insert(5, ' world'));
    ydoc.transact(() => nodes.delete('a'));

    revert(target, batches[2]!); // undo delete
    expect(text(nodes, 'a').toString()).toBe('hello world');
    revert(target, batches[1]!); // undo the typing, recorded before the delete
    expect(text(nodes, 'a').toString()).toBe('hello');
  });

  it('never restores a value both created and removed by the removing transaction', () => {
    const { ydoc, nodes, batches, target } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => nodes.get('a')!.set('x', 5));
    // One transaction writes x again and removes the node: Yjs merges the two
    // adjacent deleted x items, which must not bring the transient one back.
    ydoc.transact(() => {
      nodes.get('a')!.set('x', 6);
      nodes.delete('a');
    });
    revert(target, batches[2]!);
    expect(nodes.get('a')!.get('x')).toBe(5);
  });

  it('keeps a value another writer stored over ours (theirs wins)', () => {
    const { ydoc, nodes, batches, target } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => nodes.get('a')!.set('x', 2));
    nodes.get('a')!.set('x', 7); // another writer
    revert(target, batches[1]!);
    expect(nodes.get('a')!.get('x')).toBe(7);
  });

  it('reverts a text change character-wise, keeping concurrent text', () => {
    const { ydoc, nodes, batches, target } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => text(nodes, 'a').insert(5, '!'));
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
    const peerText = (
      (
        peer
          .getMap<Y.Map<unknown>>('nodes')
          .get('a')!
          .get('text:doc') as Y.XmlFragment
      ).get(0) as Y.XmlElement
    ).get(0) as Y.XmlText;
    peerText.insert(0, '>');
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(peer), 'peer');

    revert(target, batches[1]!);
    expect(text(nodes, 'a').toString()).toBe('>hello');
  });

  it('follows a row by its current identity between two uses of one path', () => {
    const { ydoc, nodes, target } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    const path = ['nodes', 'a', 'fills', '#f1'];
    target.transact({ undo: true }, () => {
      target.writeProperty(path, 'opacity', 0.5);
      target.writeProperty(path, 'referenceId', 'f9');
      expect(target.readProperty(path, 'opacity')).toBe(UNRESOLVED);
      target.writeProperty(path, 'opacity', 0.1);
    });
    const fills = nodes.get('a')!.get('fills') as Y.Array<Y.Map<unknown>>;
    expect(fills.get(0).toJSON()).toEqual({ referenceId: 'f9', opacity: 0.5 });
  });

  it('sees an entity come back and go again between two uses of one path', () => {
    const { ydoc, nodes, batches, target } = fixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => nodes.delete('a'));
    const removal = batches[1]![0]!;
    if (removal.kind !== 'lifecycle' || !removal.before)
      throw new Error('expected a removal');
    const instance = removal.before;
    const path = ['nodes', 'a'];
    target.transact({ undo: true }, () => {
      expect(target.readProperty(path, 'x')).toBe(UNRESOLVED);
      target.restoreInstances([{ entity: path, instance }]);
      expect(target.readProperty(path, 'x')).toBe(1);
      target.removeInstance(path);
      expect(target.readProperty(path, 'x')).toBe(UNRESOLVED);
    });
  });
});

describe('Yjs history retention', () => {
  function retainingFixture() {
    const ydoc = new Y.Doc();
    const nodes = ydoc.getMap<Y.Map<unknown>>('nodes');
    const roots = new Map([['nodes', nodes]]);
    const batches: Array<{ steps: HistoryStep[]; release?: () => void }> = [];
    attachYjsHistoryRecorder(ydoc, {
      roots,
      accepts: () => true,
      onBatch: (batch) =>
        batches.push({
          steps: [...batch.steps],
          release: batch.retention
            ? () => batch.retention!.release()
            : undefined,
        }),
      retainDeletions: () => true,
    });
    return { ydoc, nodes, batches, target: new YjsHistoryTarget(ydoc, roots) };
  }

  it('keeps removed content until the retention is released, then collects it and says so', () => {
    const { ydoc, nodes, batches, target } = retainingFixture();
    const collected = vi.fn();
    const stop = onHistoryCollected(ydoc, collected);
    ydoc.transact(() => addNode(nodes, 'a'));
    const item = nodes._map.get('a')!;
    ydoc.transact(() => nodes.delete('a'));
    expect(item.deleted).toBe(true);
    expect(item.content).toBeInstanceOf(Y.ContentType);
    expect(collected).not.toHaveBeenCalled();
    batches[1]!.release!();
    expect(collected).toHaveBeenCalledOnce();
    // Collected outside any transaction: the removed node's content is gone.
    expect(item.content).not.toBeInstanceOf(Y.ContentType);
    // A retention released twice does nothing more.
    batches[1]!.release!();
    expect(collected).toHaveBeenCalledOnce();
    stop();
    revert(target, batches[1]!.steps);
    expect(nodes.has('a')).toBe(false);
  });

  it('still restores while retained', () => {
    const { ydoc, nodes, batches, target } = retainingFixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => nodes.delete('a'));
    revert(target, batches[1]!.steps);
    expect(text(nodes, 'a').toString()).toBe('hello');
  });

  it('keeps a live ancestor another retention leans on when the one that deleted it is released', () => {
    const { ydoc, nodes, batches, target } = retainingFixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    // The fill row goes first (its retention leans on the live node), then the node.
    ydoc.transact(() =>
      (nodes.get('a')!.get('fills') as Y.Array<unknown>).delete(0, 1),
    );
    const node = nodes._map.get('a')!;
    ydoc.transact(() => nodes.delete('a'));
    batches[2]!.release!();
    expect(node.content).toBeInstanceOf(Y.ContentType);
    revert(target, batches[2]!.steps);
    revert(target, batches[1]!.steps);
    const fills = nodes.get('a')!.get('fills') as Y.Array<Y.Map<unknown>>;
    expect(fills.get(0)?.get('referenceId')).toBe('f1');
  });

  it('reports whether a text change still has content in its body', () => {
    const { ydoc, nodes, batches, target } = retainingFixture();
    ydoc.transact(() => addNode(nodes, 'a'));
    ydoc.transact(() => text(nodes, 'a').insert(5, '!!'));
    const step = batches[1]!.steps.find((s) => s.kind === 'text')!;
    if (step.kind !== 'text') throw new Error('expected a text step');
    expect(target.textChangeIsLive(step.entity, step.change)).toBe(true);
    ydoc.transact(() => text(nodes, 'a').delete(5, 2));
    expect(target.textChangeIsLive(step.entity, step.change)).toBe(false);
  });
});
