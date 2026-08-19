import { describe, expect, it } from 'vitest';
import type { ObservedNode } from '../../src/protocol';
import {
  absorbChanges,
  materializePage,
  noteWrite,
  patchMirror,
  planPageRead,
  replaceMirror,
  type ObservedChange,
} from '../../src/observe';

function node(nodeKey: string, x: number, y: number, name = nodeKey): ObservedNode {
  return { nodeKey, kind: 'rectangle', name, x, y };
}

const HERO = node('a', 100, 40, 'Hero');
const BADGE = node('b', 300, 300, 'Badge');

function mirror(): ReturnType<typeof materializePage> {
  return materializePage('page-1', [HERO, BADGE]);
}

function change(nodeKey: string, properties: readonly string[]): ObservedChange {
  return { kind: 'properties', nodeKey, properties };
}

describe('planPageRead', () => {
  it('reads nothing at all for a change to a property sync does not carry', () => {
    // The cheapest possible outcome, and the common one: a person editing a
    // fill must not cost a page read, let alone a frame on the wire.
    expect(planPageRead([change('a', ['fills', 'effects'])], mirror())).toEqual({ kind: 'none' });
  });

  it('reads only the nodes the event named', () => {
    expect(planPageRead([change('a', ['x', 'y'])], mirror())).toEqual({ kind: 'nodes', nodeKeys: ['a'] });
  });

  it('names each node once however many of its properties moved', () => {
    const plan = planPageRead(
      [change('a', ['x']), change('a', ['y']), change('b', ['name'])],
      mirror(),
    );
    expect(plan).toEqual({ kind: 'nodes', nodeKeys: ['a', 'b'] });
  });

  it('recognises a host that reports a move as its transform', () => {
    // Figma reports a placement change on `relativeTransform`. A client that
    // only knew the word "x" would read nothing and go silent on every drag.
    expect(planPageRead([change('a', ['relativeTransform'])], mirror())).toEqual({
      kind: 'nodes',
      nodeKeys: ['a'],
    });
  });

  it('re-materializes the whole page when the node set moved', () => {
    expect(planPageRead([{ kind: 'created', nodeKey: 'c' }], mirror())).toEqual({ kind: 'page' });
    expect(planPageRead([{ kind: 'removed', nodeKey: 'a' }], mirror())).toEqual({ kind: 'page' });
  });

  it('re-materializes rather than guessing when it is told about a node it does not know', () => {
    expect(planPageRead([change('unknown', ['x'])], mirror())).toEqual({ kind: 'page' });
  });

  it('answers an empty batch with no read', () => {
    expect(planPageRead([], mirror())).toEqual({ kind: 'none' });
  });
});

describe('patchMirror', () => {
  it('reads our own write back as our own write', () => {
    const written = noteWrite(mirror(), [{ kind: 'move', nodeKey: 'a', x: 500, y: 260 }]);
    // What the host actually hands back after normalizing through its matrix.
    const patched = patchMirror(written, [node('a', 499.99999, 260.000004, 'Hero')]);

    expect(patched.changed).toBe(false);
    // And it keeps the value we WROTE rather than adopting the noise, so a
    // thousand echoes cannot ratchet the position away one rounding at a time.
    expect(patched.mirror.nodes).toEqual([node('a', 500, 260, 'Hero'), BADGE]);
  });

  it('sees a real drag', () => {
    const patched = patchMirror(mirror(), [node('a', 420, 260, 'Hero')]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes).toEqual([node('a', 420, 260, 'Hero'), BADGE]);
  });

  it('does not swallow a genuine edit that arrives while our write is in flight', () => {
    // Crystal's move has been applied and is waiting for its echo. Before that
    // echo lands the person drags the same rectangle somewhere else. The node's
    // CURRENT value is theirs, not ours, so it is a real edit — a mute window
    // for the duration of our write would lose exactly this.
    const written = noteWrite(mirror(), [{ kind: 'move', nodeKey: 'a', x: 500, y: 260 }]);
    const patched = patchMirror(written, [node('a', 120, 120, 'Hero')]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]).toEqual(node('a', 120, 120, 'Hero'));
  });

  it('does not swallow a genuine edit to another node while our write is in flight', () => {
    const written = noteWrite(mirror(), [{ kind: 'move', nodeKey: 'a', x: 500, y: 260 }]);
    const patched = patchMirror(written, [node('a', 499.99999, 260.000004, 'Hero'), node('b', 12, 12, 'Badge')]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes).toEqual([node('a', 500, 260, 'Hero'), node('b', 12, 12, 'Badge')]);
  });

  it('retires an expectation once it has been read back, so the position can come home', () => {
    const written = noteWrite(mirror(), [{ kind: 'move', nodeKey: 'a', x: 500, y: 260 }]);
    const settled = patchMirror(written, [node('a', 499.99999, 260.000004, 'Hero')]);
    // The person now drags it back to where it was before Crystal moved it.
    const dragged = patchMirror(settled.mirror, [node('a', 100, 40, 'Hero')]);

    expect(dragged.changed).toBe(true);
  });

  it('sees a rename, which no length tolerance could hide', () => {
    const patched = patchMirror(mirror(), [node('a', 100, 40, 'Hero renamed')]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]).toEqual(node('a', 100, 40, 'Hero renamed'));
  });

  it('adopts only the properties that actually moved', () => {
    const patched = patchMirror(mirror(), [node('a', 100.0000001, 900, 'Hero')]);

    // `x` came back as noise and stays as it was; `y` genuinely moved.
    expect(patched.mirror.nodes[0]).toEqual(node('a', 100, 900, 'Hero'));
  });

  it('takes a node it has never seen as news', () => {
    const patched = patchMirror(mirror(), [node('c', 1, 1, 'New')]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b', 'c']);
  });

  it('reports no change for an empty read', () => {
    expect(patchMirror(mirror(), []).changed).toBe(false);
  });
});

describe('absorbChanges', () => {
  function reader(nodes: readonly ObservedNode[], pageKey = 'page-1') {
    const calls: string[] = [];
    return {
      calls,
      reader: {
        readPage: async () => {
          calls.push('page');
          return { pageKey, nodes };
        },
        readNodes: async (nodeKeys: readonly string[]) => {
          calls.push(`nodes:${nodeKeys.join(',')}`);
          return nodes.filter((entry) => nodeKeys.includes(entry.nodeKey));
        },
      },
    };
  }

  it('reads nothing at all when nothing sync carries changed', async () => {
    const { reader: pageReader, calls } = reader([HERO, BADGE]);
    const update = await absorbChanges(mirror(), [change('a', ['fills'])], pageReader);

    expect(calls).toEqual([]);
    expect(update.changed).toBe(false);
  });

  it('reads only the named node and reports a real move', async () => {
    const { reader: pageReader, calls } = reader([node('a', 420, 260, 'Hero'), BADGE]);
    const update = await absorbChanges(mirror(), [change('a', ['x'])], pageReader);

    expect(calls).toEqual(['nodes:a']);
    expect(update.changed).toBe(true);
    expect(update.mirror.nodes[0]).toEqual(node('a', 420, 260, 'Hero'));
  });

  it('reads the named node and stays silent when it is our own echo', async () => {
    const written = noteWrite(mirror(), [{ kind: 'move', nodeKey: 'a', x: 500, y: 260 }]);
    const { reader: pageReader, calls } = reader([node('a', 499.99999, 260.000004, 'Hero'), BADGE]);
    const update = await absorbChanges(written, [change('a', ['x', 'y'])], pageReader);

    expect(calls).toEqual(['nodes:a']);
    expect(update.changed).toBe(false);
  });

  it('re-materializes the page when the node set moved', async () => {
    const { reader: pageReader, calls } = reader([HERO]);
    const update = await absorbChanges(mirror(), [{ kind: 'removed', nodeKey: 'b' }], pageReader);

    expect(calls).toEqual(['page']);
    expect(update.changed).toBe(true);
    expect(update.mirror.nodes).toEqual([HERO]);
  });
});

describe('replaceMirror', () => {
  it('is quiet when the whole page comes back as it was', () => {
    const replaced = replaceMirror(mirror(), 'page-1', [node('a', 99.99999, 40.000004, 'Hero'), BADGE]);

    expect(replaced.changed).toBe(false);
    expect(replaced.mirror.nodes).toEqual([HERO, BADGE]);
  });

  it('notices a node that has gone', () => {
    const replaced = replaceMirror(mirror(), 'page-1', [HERO]);

    expect(replaced.changed).toBe(true);
    expect(replaced.mirror.nodes).toEqual([HERO]);
  });

  it('notices a node that has arrived', () => {
    const replaced = replaceMirror(mirror(), 'page-1', [HERO, BADGE, node('c', 5, 5, 'New')]);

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
    const written = noteWrite(mirror(), [{ kind: 'move', nodeKey: 'gone', x: 1, y: 1 }]);

    expect(written.nodes).toEqual([HERO, BADGE]);
  });
});
