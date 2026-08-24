import { describe, expect, it } from 'vitest';
import type { ObservedNode, ObservedPage } from '../../src/protocol';
import type { SyncPropertyBag } from '../../src/properties';
import {
  absorbChanges,
  materializeFile,
  noteWrite,
  patchMirror,
  planFileRead,
  replaceMirror,
  type ObservedChange,
} from '../../src/observe';

/**
 * The page every one-page case sits on.
 *
 * A mirror spans a FILE, so even a case about one page has to say which. Naming
 * it once keeps every test below about the thing it is testing, and it is the
 * reduction that has to hold: a file with one page behaves as the one-page
 * mirror did.
 */
const PAGE = 'page-1';
const FILE = 'file-1';
const pageRef = (pageKey: string, name = pageKey, index = 0): ObservedPage => ({ pageKey, name, index });
const ONE_PAGE: readonly ObservedPage[] = [pageRef(PAGE, 'Page 1')];

function node(
  nodeKey: string,
  options: {
    kind?: string;
    pageKey?: string;
    parentKey?: string | null;
    index?: number;
    properties?: SyncPropertyBag;
  } = {},
): ObservedNode {
  return {
    nodeKey,
    pageKey: options.pageKey ?? PAGE,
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

function mirror(): ReturnType<typeof materializeFile> {
  return materializeFile(FILE, ONE_PAGE, [HERO, BADGE]);
}

function change(nodeKey: string, properties: readonly string[]): ObservedChange {
  return { kind: 'properties', nodeKey, properties };
}

/**
 * A client that can perform the two reads, and remembers which it was asked for.
 *
 * `unreadable` names nodes it still HOLDS but can no longer describe — they are
 * absent from what a read returns and named in its refusal list, which is the
 * distinction the mirror is built on.
 */
function reader(
  nodes: readonly ObservedNode[],
  unreadable: readonly string[] = [],
  fileKey = FILE,
  pages: readonly ObservedPage[] = ONE_PAGE,
) {
  const calls: string[] = [];
  const refused = new Set(unreadable);
  return {
    calls,
    reader: {
      readFile: async () => {
        calls.push('file');
        return { fileKey, pages, nodes: nodes.filter((entry) => !refused.has(entry.nodeKey)), unreadable };
      },
      readPages: async () => {
        calls.push('pages');
        return pages;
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

describe('planFileRead', () => {
  it('reads nothing at all for a change to a property sync does not carry', () => {
    // The cheapest possible outcome, and the common one: a person editing
    // something outside the boundary must not cost a page read, let alone a
    // frame on the wire.
    expect(planFileRead([change('a', ['exportSettings', 'reactions'])], mirror())).toEqual({
      kind: 'none',
      removed: [],
      pages: false,
    });
  });

  it('reads only the nodes the event named', () => {
    expect(planFileRead([change('a', ['x', 'y'])], mirror())).toEqual({
      kind: 'nodes',
      nodeKeys: ['a'],
      removed: [],
      pages: false,
    });
  });

  it('names each node once however many of its properties moved', () => {
    const plan = planFileRead([change('a', ['x']), change('a', ['y']), change('b', ['name'])], mirror());
    expect(plan).toEqual({ kind: 'nodes', nodeKeys: ['a', 'b'], removed: [], pages: false });
  });

  it('recognises a host that reports a move as its transform', () => {
    // Figma reports a placement change on `relativeTransform`. A client that
    // only knew the word "x" would read nothing and go silent on every drag.
    expect(planFileRead([change('a', ['relativeTransform'])], mirror())).toMatchObject({
      kind: 'nodes',
      nodeKeys: ['a'],
    });
  });

  it('recognises every carried property, not only the geometric ones', () => {
    for (const word of ['fills', 'strokes', 'effects', 'characters', 'blendMode', 'cornerRadius', 'opacity', 'visible', 'locked']) {
      expect(planFileRead([change('a', [word])], mirror())).toMatchObject({ kind: 'nodes', nodeKeys: ['a'] });
    }
  });

  it('reads a node that moved in the TREE, which is not a property change', () => {
    expect(planFileRead([change('a', ['parent'])], mirror())).toMatchObject({ kind: 'nodes', nodeKeys: ['a'] });
    expect(planFileRead([change('a', ['order'])], mirror())).toMatchObject({ kind: 'nodes', nodeKeys: ['a'] });
  });

  it('reads only the new node when one is created, never the whole page', () => {
    // The criterion this whole module exists for: after the baseline read, a
    // page read is bounded by pairing rather than by editing speed.
    expect(planFileRead([{ kind: 'created', nodeKey: 'c' }], mirror())).toEqual({
      kind: 'nodes',
      nodeKeys: ['c'],
      removed: [],
      pages: false,
    });
  });

  it('needs no read at all for a removal — the event IS the fact', () => {
    expect(planFileRead([{ kind: 'removed', nodeKey: 'a' }], mirror())).toEqual({
      kind: 'none',
      removed: ['a'],
      pages: false,
    });
  });

  it('does not read a node that was created and removed in the same batch', () => {
    const plan = planFileRead(
      [{ kind: 'created', nodeKey: 'c' }, { kind: 'removed', nodeKey: 'c' }],
      mirror(),
    );
    expect(plan).toEqual({ kind: 'none', removed: ['c'], pages: false });
  });

  it('reads a node created earlier in the same batch when a later event names it', () => {
    const plan = planFileRead(
      [{ kind: 'created', nodeKey: 'c' }, change('c', ['x'])],
      mirror(),
    );
    expect(plan).toEqual({ kind: 'nodes', nodeKeys: ['c'], removed: [], pages: false });
  });

  it('re-materializes rather than guessing when it is told about a node it does not know', () => {
    expect(planFileRead([change('unknown', ['x'])], mirror())).toEqual({ kind: 'file' });
  });

  it('answers an empty batch with no read', () => {
    expect(planFileRead([], mirror())).toEqual({ kind: 'none', removed: [], pages: false });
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
    const tree = materializeFile(FILE, ONE_PAGE, [
      node('frame', { kind: 'frame' }),
      node('child', { parentKey: 'frame' }),
      node('grandchild', { parentKey: 'child' }),
    ]);
    const patched = patchMirror(tree, [], ['frame']);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes).toEqual([]);
  });

  it('closes the gap a removal leaves in the sibling order', () => {
    const three = materializeFile(FILE, ONE_PAGE, [node('a'), node('b', { index: 1 }), node('c', { index: 2 })]);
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
    expect(calls).not.toContain('file');
    expect(held.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'c']);
  });

  it('falls back to the whole page only for a node it has never heard of', async () => {
    const { reader: pageReader, calls } = reader([HERO]);
    const update = await absorbChanges(mirror(), [change('never-seen', ['x'])], pageReader);

    expect(calls).toEqual(['file']);
    expect(update.changed).toBe(true);
  });
});

describe('replaceMirror', () => {
  it('is quiet when the whole page comes back as it was', () => {
    const replaced = replaceMirror(mirror(), FILE, ONE_PAGE, [at(HERO, { x: 99.99999, y: 40.000004 }), BADGE]);

    expect(replaced.changed).toBe(false);
    expect(replaced.mirror.nodes[0]?.properties).toMatchObject({ x: 100, y: 40 });
  });

  it('notices a node that has gone', () => {
    const replaced = replaceMirror(mirror(), FILE, ONE_PAGE, [HERO]);

    expect(replaced.changed).toBe(true);
    expect(replaced.mirror.nodes).toEqual([HERO]);
  });

  it('notices a node that has arrived', () => {
    const replaced = replaceMirror(mirror(), FILE, ONE_PAGE, [HERO, BADGE, node('c', { index: 2 })]);

    expect(replaced.changed).toBe(true);
  });

  it('treats a different file as entirely new', () => {
    const replaced = replaceMirror(mirror(), 'file-2', ONE_PAGE, [HERO, BADGE]);

    expect(replaced.changed).toBe(true);
    expect(replaced.mirror.fileKey).toBe('file-2');
  });
});

describe('noteWrite', () => {
  it('ignores an operation for a node the page does not hold', () => {
    const written = noteWrite(mirror(), [{ kind: 'update', nodeKey: 'gone', properties: { x: 1 } }]);

    expect(written.nodes).toEqual([HERO, BADGE]);
  });

  it('records a node we created, so its announcement reads as our own', () => {
    const written = noteWrite(mirror(), [
      { kind: 'create', nodeKey: 'c', nodeKind: 'ellipse', pageKey: PAGE, parentKey: null, index: 2, properties: { name: 'New', x: 5, y: 5 } },
    ]);

    expect(written.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b', 'c']);
    expect(patchMirror(written, [node('c', { kind: 'ellipse', index: 2, properties: { name: 'New', x: 5, y: 5 } })]).changed).toBe(false);
  });

  it('records a node we deleted, along with its subtree', () => {
    const tree = materializeFile(FILE, ONE_PAGE, [node('frame', { kind: 'frame' }), node('child', { parentKey: 'frame' })]);
    expect(noteWrite(tree, [{ kind: 'delete', nodeKey: 'frame' }]).nodes).toEqual([]);
  });

  it('records a node we reparented', () => {
    const written = noteWrite(mirror(), [{ kind: 'place', nodeKey: 'a', pageKey: PAGE, parentKey: 'b', index: 0 }]);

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
    const before = materializeFile(FILE, ONE_PAGE, [bound('button')]);
    const after = await absorbChanges(before, [change('use', ['name'])], {
      readFile: async () => ({ fileKey: FILE, pages: ONE_PAGE, nodes: [], unreadable: [] }),
      readPages: async () => ONE_PAGE,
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
    const before = materializeFile(FILE, ONE_PAGE, [bound('button')]);
    const after = await absorbChanges(before, [change('use', ['name'])], {
      readFile: async () => ({ fileKey: FILE, pages: ONE_PAGE, nodes: [], unreadable: [] }),
      readPages: async () => ONE_PAGE,
      readNodes: async () => ({ nodes: [bound('badge')], unreadable: [] }),
    });

    expect(after.changed).toBe(true);
    expect(after.mirror.nodes[0]?.componentKey).toBe('badge');
  });
});

describe('a node that stops being readable is news, not silence', () => {
  /** The shared harness, told which nodes this client can no longer describe. */
  const refusing = (unreadable: readonly string[]) => reader([HERO, BADGE], unreadable).reader;

  it('reports a change when a re-read comes back with nothing but a refusal', async () => {
    // The defect: an empty read and no removals ended the batch reporting no
    // change at all, which is exactly what "every node we asked about refused"
    // looks like. Nothing was sent, the mirror kept its old values, and the two
    // pages differed with nobody told.
    const update = await absorbChanges(mirror(), [change('a', ['fills'])], refusing(['a']));

    expect(update.changed).toBe(true);
    expect(update.mirror.unreadable).toEqual(['a']);
  });

  it('KEEPS the node, because a page reported without it reads as a deletion', async () => {
    const update = await absorbChanges(mirror(), [change('a', ['fills'])], refusing(['a']));

    expect(update.mirror.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b']);
    expect(update.mirror.nodes[0]?.properties).toMatchObject({ x: 100, y: 40 });
  });

  it('says so once, not on every later batch', async () => {
    const stuck = refusing(['a']);
    const first = await absorbChanges(mirror(), [change('a', ['fills'])], stuck);
    const second = await absorbChanges(first.mirror, [change('a', ['fills'])], stuck);

    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);
  });

  it('is news again the moment it can be read', async () => {
    const first = await absorbChanges(mirror(), [change('a', ['fills'])], refusing(['a']));
    const back = await absorbChanges(first.mirror, [change('a', ['fills'])], refusing([]));

    expect(back.changed).toBe(true);
    expect(back.mirror.unreadable).toEqual([]);
  });

  it('keeps it through a WHOLE-page re-read too, and forgets one that is really gone', async () => {
    // The same trap on the wider path. A node the fresh read refused is still
    // on the page; a node it simply did not mention has been deleted. The kept
    // one goes back where it was rather than onto the end, so the array still
    // reads as the page.
    const kept = replaceMirror(mirror(), FILE, ONE_PAGE, [BADGE], ['a']);
    expect(kept.mirror.nodes.map((entry) => entry.nodeKey)).toEqual(['a', 'b']);
    expect(kept.mirror.unreadable).toEqual(['a']);
    expect(kept.changed).toBe(true);

    const gone = replaceMirror(mirror(), FILE, ONE_PAGE, [BADGE]);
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

describe('the mirror spans a FILE, and pages echo like everything else', () => {
  const TWO_PAGES: readonly ObservedPage[] = [pageRef(PAGE, 'Page 1', 0), pageRef('page-2', 'Page 2', 1)];

  it('plans a page read, and only a page read, for a page change', () => {
    expect(planFileRead([{ kind: 'pages' }], mirror())).toEqual({ kind: 'none', removed: [], pages: true });
  });

  it('reads the page list ONCE however many page events arrive in one batch', async () => {
    const { calls, reader: source } = reader([HERO, BADGE]);
    await absorbChanges(mirror(), [{ kind: 'pages' }, { kind: 'pages' }, { kind: 'pages' }], source);

    expect(calls).toEqual(['pages']);
  });

  it('is quiet when the page list comes back exactly as it was — our own write', async () => {
    const { reader: source } = reader([HERO, BADGE]);
    const update = await absorbChanges(mirror(), [{ kind: 'pages' }], source);

    expect(update.changed).toBe(false);
    expect(update.mirror.pages).toEqual(ONE_PAGE);
  });

  it('reports a page that arrived', async () => {
    const { reader: source } = reader([HERO, BADGE], [], FILE, TWO_PAGES);
    const update = await absorbChanges(mirror(), [{ kind: 'pages' }], source);

    expect(update.changed).toBe(true);
    expect(update.mirror.pages.map((page) => page.pageKey)).toEqual([PAGE, 'page-2']);
  });

  it('reports a page that was renamed, and one that was reordered', async () => {
    const renamed = await absorbChanges(mirror(), [{ kind: 'pages' }], reader([], [], FILE, [pageRef(PAGE, 'Landing')]).reader);
    expect(renamed.changed).toBe(true);
    expect(renamed.mirror.pages[0]?.name).toBe('Landing');

    const start = materializeFile(FILE, TWO_PAGES, []);
    const reordered = await absorbChanges(start, [{ kind: 'pages' }], reader([], [], FILE, [
      pageRef('page-2', 'Page 2', 0),
      pageRef(PAGE, 'Page 1', 1),
    ]).reader);
    expect(reordered.changed).toBe(true);
    expect(reordered.mirror.pages.map((page) => page.pageKey)).toEqual(['page-2', PAGE]);
  });

  it('does not read the page list at all when nothing said pages moved', async () => {
    const { calls, reader: source } = reader([HERO, BADGE]);
    await absorbChanges(mirror(), [change('a', ['x'])], source);

    expect(calls).toEqual(['nodes:a']);
  });

  it('ranks each page\'s top level on its OWN page', () => {
    // Two first children, one per page. A mirror that grouped every parentless
    // node together would renormalize one of them to index 1 and report a move
    // nobody made.
    const two = materializeFile(FILE, TWO_PAGES, [
      node('a', { pageKey: PAGE, index: 0 }),
      node('b', { pageKey: 'page-2', index: 0 }),
    ]);
    const patched = patchMirror(two, [node('a', { pageKey: PAGE, index: 0 })]);

    expect(patched.changed).toBe(false);
    expect(patched.mirror.nodes.map((entry) => [entry.nodeKey, entry.index])).toEqual([
      ['a', 0],
      ['b', 0],
    ]);
  });

  it('treats a node moved to another page as changed, not as the same node', () => {
    const patched = patchMirror(mirror(), [{ ...HERO, pageKey: 'page-2' }]);

    expect(patched.changed).toBe(true);
    expect(patched.mirror.nodes[0]?.pageKey).toBe('page-2');
  });

  it('records a page we created, so its announcement reads as our own', async () => {
    const written = noteWrite(mirror(), [], [
      { kind: 'create-page', pageKey: 'page-2', name: 'Drafts', index: 1 },
    ]);

    expect(written.pages.map((page) => page.pageKey)).toEqual([PAGE, 'page-2']);
    const echo = await absorbChanges(written, [{ kind: 'pages' }], reader([], [], FILE, [
      pageRef(PAGE, 'Page 1', 0),
      pageRef('page-2', 'Drafts', 1),
    ]).reader);
    expect(echo.changed).toBe(false);
  });

  it('records a page we deleted, and takes its content with it', () => {
    const two = materializeFile(FILE, TWO_PAGES, [
      node('a', { pageKey: PAGE }),
      node('b', { pageKey: 'page-2' }),
    ]);
    const written = noteWrite(two, [], [{ kind: 'delete-page', pageKey: 'page-2' }]);

    expect(written.pages.map((page) => page.pageKey)).toEqual([PAGE]);
    expect(written.nodes.map((entry) => entry.nodeKey)).toEqual(['a']);
  });

  it('records a rename and a reorder we wrote', () => {
    const renamed = noteWrite(mirror(), [], [{ kind: 'rename-page', pageKey: PAGE, name: 'Landing' }]);
    expect(renamed.pages[0]?.name).toBe('Landing');

    const two = materializeFile(FILE, TWO_PAGES, []);
    const moved = noteWrite(two, [], [{ kind: 'move-page', pageKey: 'page-2', index: -1 }]);
    expect(moved.pages.map((page) => [page.pageKey, page.index])).toEqual([
      ['page-2', 0],
      [PAGE, 1],
    ]);
  });

  it('carries a subtree with the node whose page we moved', () => {
    const two = materializeFile(FILE, TWO_PAGES, [
      node('frame', { kind: 'frame', pageKey: PAGE }),
      node('child', { pageKey: PAGE, parentKey: 'frame' }),
    ]);
    const written = noteWrite(two, [{ kind: 'place', nodeKey: 'frame', pageKey: 'page-2', parentKey: null, index: 0 }]);

    expect(written.nodes.map((entry) => [entry.nodeKey, entry.pageKey])).toEqual([
      ['frame', 'page-2'],
      ['child', 'page-2'],
    ]);
  });
});
