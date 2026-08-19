import { describe, expect, it } from 'vitest';
import type { ObservedNode } from '../../src/protocol';
import type { SyncPropertyBag } from '../../src/properties';
import {
  absorbChanges,
  materializePage,
  noteWrite,
  patchMirror,
  planPageRead,
  replaceMirror,
  type ObservedChange,
} from '../../src/observe';

function node(
  nodeKey: string,
  options: {
    kind?: string;
    parentKey?: string | null;
    index?: number;
    properties?: SyncPropertyBag;
  } = {},
): ObservedNode {
  return {
    nodeKey,
    kind: options.kind ?? 'rect',
    parentKey: options.parentKey ?? null,
    index: options.index ?? 0,
    properties: { name: nodeKey, x: 0, y: 0, ...options.properties },
  };
}

const HERO = node('a', { properties: { name: 'Hero', x: 100, y: 40 } });
const BADGE = node('b', { index: 1, properties: { name: 'Badge', x: 300, y: 300 } });

const at = (source: ObservedNode, properties: SyncPropertyBag): ObservedNode => ({
  ...source,
  properties: { ...source.properties, ...properties },
});

function mirror(): ReturnType<typeof materializePage> {
  return materializePage('page-1', [HERO, BADGE]);
}

function change(nodeKey: string, properties: readonly string[]): ObservedChange {
  return { kind: 'properties', nodeKey, properties };
}

describe('planPageRead', () => {
  it('reads nothing at all for a change to a property sync does not carry', () => {
    // The cheapest possible outcome, and the common one: a person editing
    // something outside the boundary must not cost a page read, let alone a
    // frame on the wire.
    expect(planPageRead([change('a', ['exportSettings', 'reactions'])], mirror())).toEqual({
      kind: 'none',
      removed: [],
    });
  });

  it('reads only the nodes the event named', () => {
    expect(planPageRead([change('a', ['x', 'y'])], mirror())).toEqual({
      kind: 'nodes',
      nodeKeys: ['a'],
      removed: [],
    });
  });

  it('names each node once however many of its properties moved', () => {
    const plan = planPageRead([change('a', ['x']), change('a', ['y']), change('b', ['name'])], mirror());
    expect(plan).toEqual({ kind: 'nodes', nodeKeys: ['a', 'b'], removed: [] });
  });

  it('recognises a host that reports a move as its transform', () => {
    // Figma reports a placement change on `relativeTransform`. A client that
    // only knew the word "x" would read nothing and go silent on every drag.
    expect(planPageRead([change('a', ['relativeTransform'])], mirror())).toMatchObject({
      kind: 'nodes',
      nodeKeys: ['a'],
    });
  });

  it('recognises every carried property, not only the geometric ones', () => {
    for (const word of ['fills', 'strokes', 'effects', 'characters', 'blendMode', 'cornerRadius', 'opacity', 'visible', 'locked']) {
      expect(planPageRead([change('a', [word])], mirror())).toMatchObject({ kind: 'nodes', nodeKeys: ['a'] });
    }
  });

  it('reads a node that moved in the TREE, which is not a property change', () => {
    expect(planPageRead([change('a', ['parent'])], mirror())).toMatchObject({ kind: 'nodes', nodeKeys: ['a'] });
    expect(planPageRead([change('a', ['order'])], mirror())).toMatchObject({ kind: 'nodes', nodeKeys: ['a'] });
  });

  it('reads only the new node when one is created, never the whole page', () => {
    // The criterion this whole module exists for: after the baseline read, a
    // page read is bounded by pairing rather than by editing speed.
    expect(planPageRead([{ kind: 'created', nodeKey: 'c' }], mirror())).toEqual({
      kind: 'nodes',
      nodeKeys: ['c'],
      removed: [],
    });
  });

  it('needs no read at all for a removal — the event IS the fact', () => {
    expect(planPageRead([{ kind: 'removed', nodeKey: 'a' }], mirror())).toEqual({
      kind: 'none',
      removed: ['a'],
    });
  });

  it('does not read a node that was created and removed in the same batch', () => {
    const plan = planPageRead(
      [{ kind: 'created', nodeKey: 'c' }, { kind: 'removed', nodeKey: 'c' }],
      mirror(),
    );
    expect(plan).toEqual({ kind: 'none', removed: ['c'] });
  });

  it('reads a node created earlier in the same batch when a later event names it', () => {
    const plan = planPageRead(
      [{ kind: 'created', nodeKey: 'c' }, change('c', ['x'])],
      mirror(),
    );
    expect(plan).toEqual({ kind: 'nodes', nodeKeys: ['c'], removed: [] });
  });

  it('re-materializes rather than guessing when it is told about a node it does not know', () => {
    expect(planPageRead([change('unknown', ['x'])], mirror())).toEqual({ kind: 'page' });
  });

  it('answers an empty batch with no read', () => {
    expect(planPageRead([], mirror())).toEqual({ kind: 'none', removed: [] });
  });
});

describe('patchMirror', () => {
  it('reads our own write back as our own write', () => {
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'a', properties: { x: 500, y: 260 } }]);
    // What the host actually hands back after normalizing through its matrix.
    const patched = patchMirror(written, [at(HERO, { x: 499.99999, y: 260.000004 })]);

    expect(patched.changed).toBe(false);
    // And it keeps the value we WROTE rather than adopting the noise, so a
    // thousand echoes cannot ratchet the position away one rounding at a time.
    expect(patched.mirror.nodes[0]?.properties).toMatchObject({ x: 500, y: 260 });
  });

  it('sees a real drag', () => {
    const patched = patchMirror(mirror(), [at(HERO, { x: 420, y: 260 })]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]?.properties).toMatchObject({ x: 420, y: 260 });
  });

  it('does not swallow a genuine edit that arrives while our write is in flight', () => {
    // Crystal's change has been applied and is waiting for its echo. Before that
    // echo lands the person drags the same rectangle somewhere else. The node's
    // CURRENT value is theirs, not ours, so it is a real edit — a mute window
    // for the duration of our write would lose exactly this.
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'a', properties: { x: 500, y: 260 } }]);
    const patched = patchMirror(written, [at(HERO, { x: 120, y: 120 })]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]?.properties).toMatchObject({ x: 120, y: 120 });
  });

  it('does not swallow a genuine edit to another node while our write is in flight', () => {
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'a', properties: { x: 500, y: 260 } }]);
    const patched = patchMirror(written, [
      at(HERO, { x: 499.99999, y: 260.000004 }),
      at(BADGE, { x: 12, y: 12 }),
    ]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]?.properties).toMatchObject({ x: 500, y: 260 });
    expect(patched.mirror.nodes[1]?.properties).toMatchObject({ x: 12, y: 12 });
  });

  it('retires an expectation once it has been read back, so the position can come home', () => {
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'a', properties: { x: 500, y: 260 } }]);
    const settled = patchMirror(written, [at(HERO, { x: 499.99999, y: 260.000004 })]);
    // The person now drags it back to where it was before Crystal moved it.
    const dragged = patchMirror(settled.mirror, [HERO]);

    expect(dragged.changed).toBe(true);
  });

  it('sees a rename, which no length tolerance could hide', () => {
    const patched = patchMirror(mirror(), [at(HERO, { name: 'Hero renamed' })]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]?.properties.name).toBe('Hero renamed');
  });

  it('sees every carried property, not only the geometric ones', () => {
    for (const [property, value] of [
      ['opacity', 0.5],
      ['visible', false],
      ['locked', true],
      ['blendMode', 'multiply'],
      ['cornerRadius', 8],
      ['fills', [{ type: 'solid' }]],
      ['characters', 'Hello'],
    ] as const) {
      const patched = patchMirror(mirror(), [at(HERO, { [property]: value } as SyncPropertyBag)]);
      expect(patched.changed, property).toBe(true);
    }
  });

  it('adopts only the properties that actually moved', () => {
    const patched = patchMirror(mirror(), [at(HERO, { x: 100.0000001, y: 900 })]);

    // `x` came back as noise and stays as it was; `y` genuinely moved.
    expect(patched.mirror.nodes[0]?.properties).toMatchObject({ x: 100, y: 900 });
  });

  it('sees a node that moved to another parent', () => {
    const patched = patchMirror(mirror(), [{ ...HERO, parentKey: 'b' }]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]?.parentKey).toBe('b');
  });

  it('takes a node it has never seen as news, and gives it a real place in the order', () => {
    const patched = patchMirror(mirror(), [node('c', { index: 1, properties: { name: 'New' } })]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes.map((entry) => [entry.nodeKey, entry.index])).toEqual([
      ['a', 0],
      ['b', 2],
      ['c', 1],
    ]);
  });

  it('forgets a removed node without a read, and takes its subtree with it', () => {
    const tree = materializePage('page-1', [
      node('frame', { kind: 'frame' }),
      node('child', { parentKey: 'frame' }),
      node('grandchild', { parentKey: 'child' }),
    ]);
    const patched = patchMirror(tree, [], ['frame']);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes).toEqual([]);
  });

  it('closes the gap a removal leaves in the sibling order', () => {
    const three = materializePage('page-1', [node('a'), node('b', { index: 1 }), node('c', { index: 2 })]);
    const patched = patchMirror(three, [], ['b']);

    expect(patched.mirror.nodes.map((entry) => [entry.nodeKey, entry.index])).toEqual([
      ['a', 0],
      ['c', 1],
    ]);
  });

  it('reports no change for an empty read and no removals', () => {
    expect(patchMirror(mirror(), []).changed).toBe(false);
  });
});

describe('absorbChanges', () => {
  function reader(nodes: readonly ObservedNode[], unreadable: readonly string[] = [], pageKey = 'page-1') {
    const calls: string[] = [];
    const refused = new Set(unreadable);
    return {
      calls,
      reader: {
        readPage: async () => {
          calls.push('page');
          return { pageKey, nodes: nodes.filter((entry) => !refused.has(entry.nodeKey)), unreadable };
        },
        readNodes: async (nodeKeys: readonly string[]) => {
          calls.push(`nodes:${nodeKeys.join(',')}`);
          return {
            nodes: nodes.filter((entry) => nodeKeys.includes(entry.nodeKey) && !refused.has(entry.nodeKey)),
            unreadable: nodeKeys.filter((key) => refused.has(key)),
          };
        },
      },
    };
  }

  it('reads nothing at all when nothing sync carries changed', async () => {
    const { reader: pageReader, calls } = reader([HERO, BADGE]);
    const update = await absorbChanges(mirror(), [change('a', ['exportSettings'])], pageReader);

    expect(calls).toEqual([]);
    expect(update.changed).toBe(false);
  });

  it('reads only the named node and reports a real move', async () => {
    const { reader: pageReader, calls } = reader([at(HERO, { x: 420, y: 260 }), BADGE]);
    const update = await absorbChanges(mirror(), [change('a', ['x'])], pageReader);

    expect(calls).toEqual(['nodes:a']);
    expect(update.changed).toBe(true);
    expect(update.mirror.nodes[0]?.properties).toMatchObject({ x: 420, y: 260 });
  });

  it('reads the named node and stays silent when it is our own echo', async () => {
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'a', properties: { x: 500, y: 260 } }]);
    const { reader: pageReader, calls } = reader([at(HERO, { x: 499.99999, y: 260.000004 }), BADGE]);
    const update = await absorbChanges(written, [change('a', ['x', 'y'])], pageReader);

    expect(calls).toEqual(['nodes:a']);
    expect(update.changed).toBe(false);
  });

  it('never reads the whole page again once it has been materialized', async () => {
    // The acceptance criterion, as a table: a long session of creations,
    // removals and edits costs no page read at all.
    const created = node('c', { index: 2, properties: { name: 'New' } });
    const { reader: pageReader, calls } = reader([at(HERO, { x: 1 }), BADGE, created]);

    let held = mirror();
    for (const batch of [
      [{ kind: 'created', nodeKey: 'c' } as ObservedChange],
      [change('a', ['x'])],
      [{ kind: 'removed', nodeKey: 'b' } as ObservedChange],
      [change('a', ['fills'])],
    ]) {
      held = (await absorbChanges(held, batch, pageReader)).mirror;
    }

    expect(calls).toEqual(['nodes:c', 'nodes:a', 'nodes:a']);
    expect(calls).not.toContain('page');
    expect(held.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'c']);
  });

  it('falls back to the whole page only for a node it has never heard of', async () => {
    const { reader: pageReader, calls } = reader([HERO]);
    const update = await absorbChanges(mirror(), [change('never-seen', ['x'])], pageReader);

    expect(calls).toEqual(['page']);
    expect(update.changed).toBe(true);
  });
});

describe('replaceMirror', () => {
  it('is quiet when the whole page comes back as it was', () => {
    const replaced = replaceMirror(mirror(), 'page-1', [at(HERO, { x: 99.99999, y: 40.000004 }), BADGE]);

    expect(replaced.changed).toBe(false);
    expect(replaced.mirror.nodes[0]?.properties).toMatchObject({ x: 100, y: 40 });
  });

  it('notices a node that has gone', () => {
    const replaced = replaceMirror(mirror(), 'page-1', [HERO]);

    expect(replaced.changed).toBe(true);
    expect(replaced.mirror.nodes).toEqual([HERO]);
  });

  it('notices a node that has arrived', () => {
    const replaced = replaceMirror(mirror(), 'page-1', [HERO, BADGE, node('c', { index: 2 })]);

    expect(replaced.changed).toBe(true);
  });

  it('treats a different page as entirely new', () => {
    const replaced = replaceMirror(mirror(), 'page-2', [HERO, BADGE]);

    expect(replaced.changed).toBe(true);
    expect(replaced.mirror.pageKey).toBe('page-2');
  });
});

describe('noteWrite', () => {
  it('ignores an operation for a node the page does not hold', () => {
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'gone', properties: { x: 1 } }]);

    expect(written.nodes).toEqual([HERO, BADGE]);
  });

  it('records a node we created, so its announcement reads as our own', () => {
    const written = noteWrite(mirror(), [
      { kind: 'create', nodeKey: 'c', nodeKind: 'ellipse', parentKey: null, index: 2, properties: { name: 'New', x: 5, y: 5 } },
    ]);

    expect(written.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b', 'c']);
    expect(patchMirror(written, [node('c', { kind: 'ellipse', index: 2, properties: { name: 'New', x: 5, y: 5 } })]).changed).toBe(false);
  });

  it('records a node we deleted, along with its subtree', () => {
    const tree = materializePage('page-1', [node('frame', { kind: 'frame' }), node('child', { parentKey: 'frame' })]);
    expect(noteWrite(tree, [{ kind: 'delete', nodeKey: 'frame' }]).nodes).toEqual([]);
  });

  it('records a node we reparented', () => {
    const written = noteWrite(mirror(), [{ kind: 'place', nodeKey: 'a', parentKey: 'b', index: 0 }]);

    expect(written.nodes[0]).toMatchObject({ nodeKey: 'a', parentKey: 'b', index: 0 });
    expect(patchMirror(written, [{ ...HERO, parentKey: 'b', index: 0 }]).changed).toBe(false);
  });
});

describe('an instance is what it is an instance OF', () => {
  const bound = (componentKey: string | null): ObservedNode => ({
    ...node('use', { kind: 'instance' }),
    componentKey,
  });

  it('keeps the binding when it re-reads a node, so it is not lost on the first edit', async () => {
    const before = materializePage('page-1', [bound('button')]);
    const after = await absorbChanges(before, [change('use', ['name'])], {
      readPage: async () => ({ pageKey: 'page-1', nodes: [], unreadable: [] }),
      readNodes: async () => ({
        nodes: [{ ...bound('button'), properties: { name: 'Renamed', x: 0, y: 0 } }],
        unreadable: [],
      }),
    });

    expect(after.changed).toBe(true);
    expect(after.mirror.nodes[0]?.componentKey).toBe('button');
  });

  it('treats a node pointed at a DIFFERENT component as changed, not as the same node', async () => {
    // Nothing else about the node moved: same kind, same name, same position.
    // Only what it is an instance OF changed — which is not a property edit,
    // it makes the node a different thing, so the mirror has to notice.
    const before = materializePage('page-1', [bound('button')]);
    const after = await absorbChanges(before, [change('use', ['name'])], {
      readPage: async () => ({ pageKey: 'page-1', nodes: [], unreadable: [] }),
      readNodes: async () => ({ nodes: [bound('badge')], unreadable: [] }),
    });

    expect(after.changed).toBe(true);
    expect(after.mirror.nodes[0]?.componentKey).toBe('badge');
  });
});

describe('a node that stops being readable is news, not silence', () => {
  const reader = (nodes: readonly ObservedNode[], unreadable: readonly string[]) => ({
    readPage: async () => ({
      pageKey: 'page-1',
      nodes: nodes.filter((entry) => !unreadable.includes(entry.nodeKey)),
      unreadable,
    }),
    readNodes: async (nodeKeys: readonly string[]) => ({
      nodes: nodes.filter((entry) => nodeKeys.includes(entry.nodeKey) && !unreadable.includes(entry.nodeKey)),
      unreadable: nodeKeys.filter((key) => unreadable.includes(key)),
    }),
  });

  it('reports a change when a re-read comes back with nothing but a refusal', async () => {
    // The defect: an empty read and no removals ended the batch reporting no
    // change at all, which is exactly what "every node we asked about refused"
    // looks like. Nothing was sent, the mirror kept its old values, and the two
    // pages differed with nobody told.
    const update = await absorbChanges(mirror(), [change('a', ['fills'])], reader([HERO, BADGE], ['a']));

    expect(update.changed).toBe(true);
    expect(update.mirror.unreadable).toEqual(['a']);
  });

  it('KEEPS the node, because a page reported without it reads as a deletion', async () => {
    const update = await absorbChanges(mirror(), [change('a', ['fills'])], reader([HERO, BADGE], ['a']));

    expect(update.mirror.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b']);
    expect(update.mirror.nodes[0]?.properties).toMatchObject({ x: 100, y: 40 });
  });

  it('says so once, not on every later batch', async () => {
    const refusing = reader([HERO, BADGE], ['a']);
    const first = await absorbChanges(mirror(), [change('a', ['fills'])], refusing);
    const second = await absorbChanges(first.mirror, [change('a', ['fills'])], refusing);

    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);
  });

  it('is news again the moment it can be read', async () => {
    const first = await absorbChanges(mirror(), [change('a', ['fills'])], reader([HERO, BADGE], ['a']));
    const back = await absorbChanges(first.mirror, [change('a', ['fills'])], reader([HERO, BADGE], []));

    expect(back.changed).toBe(true);
    expect(back.mirror.unreadable).toEqual([]);
  });

  it('keeps it through a WHOLE-page re-read too, and forgets one that is really gone', async () => {
    // The same trap on the wider path. A node the fresh read refused is still
    // on the page; a node it simply did not mention has been deleted. The kept
    // one goes back where it was rather than onto the end, so the array still
    // reads as the page.
    const kept = replaceMirror(mirror(), 'page-1', [BADGE], ['a']);
    expect(kept.mirror.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b']);
    expect(kept.mirror.unreadable).toEqual(['a']);
    expect(kept.changed).toBe(true);

    const gone = replaceMirror(mirror(), 'page-1', [BADGE]);
    expect(gone.mirror.nodes.map((entry) => entry.nodeKey)).toEqual(['b']);
    expect(gone.changed).toBe(true);
  });

  it('does not count a node we WROTE as readable again — only a read can say that', () => {
    // Setting `x` on a node whose fill is an angular gradient leaves the
    // gradient exactly where it was. Clearing the flag here would report the
    // same cut twice as it churned readable and back; the host announces our
    // write, so a read is coming, and the read is what decides.
    const refused = { ...mirror(), unreadable: ['a'] };
    const written = noteWrite(refused, [{ kind: 'update', nodeKey: 'a', properties: { x: 5 } }]);

    expect(written.unreadable).toEqual(['a']);
  });

  it('forgets it when the write DELETED it, because there is nothing left to read', () => {
    const refused = { ...mirror(), unreadable: ['a'] };
    const written = noteWrite(refused, [{ kind: 'delete', nodeKey: 'a' }]);

    expect(written.unreadable).toEqual([]);
  });
});
