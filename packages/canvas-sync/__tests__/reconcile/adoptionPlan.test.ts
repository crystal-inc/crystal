/**
 * A first pairing, in all three of its modes, as a table over literals.
 *
 * Two questions, and they are different:
 *
 * 1. What does each mode DO — which is the reconciler's answer, and is asserted
 *    against the operations it emits.
 * 2. What does the PLAN say it does — which is the surfaces' answer, and must be
 *    the same answer, because a person deciding whether to destroy their work
 *    reads the second one.
 *
 * Nothing here constructs a document, a socket or a host.
 */

import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import { createCapabilityBoundary } from '../../src/capability';
import {
  ADOPTION_ORDER,
  EMPTY_BASELINE,
  needsClientConsent,
  planAdoption,
  planEveryAdoption,
  planFor,
  reconcile,
  removesFromClient,
  removesFromDocument,
  SYNC_ADOPTIONS,
  type AdoptionPlanInput,
  type SyncAdoption,
  type SyncFileState,
  type SyncNodeState,
  type SyncPageState,
} from '../../src/reconcile';
import type { SyncPropertyBag } from '../../src/properties';

const boundary = createCapabilityBoundary({ registry: CAPABILITIES, hosts: ['crystal', 'figma'] });

const pageRef = (pageKey: string, name = pageKey, index = 0): SyncPageState => ({ pageKey, name, index });

interface NodeOptions {
  readonly pageKey?: string;
  readonly parentKey?: string | null;
  readonly kind?: string;
  readonly index?: number;
  readonly properties?: SyncPropertyBag;
}

/** A 100 × 100 box at the origin unless a case says otherwise. */
const node = (nodeKey: string, pageKey: string, options: NodeOptions = {}): SyncNodeState => ({
  nodeKey,
  pageKey,
  kind: options.kind ?? 'rect',
  parentKey: options.parentKey ?? null,
  index: options.index ?? 0,
  properties: { name: nodeKey, x: 0, y: 0, width: 100, height: 100, ...options.properties },
});

const file = (pages: readonly SyncPageState[], nodes: readonly SyncNodeState[]): SyncFileState => ({
  observedAt: 1_000,
  pages,
  nodes,
});

const input = (client: SyncFileState, document: SyncFileState): AdoptionPlanInput => ({
  baseline: EMPTY_BASELINE,
  boundary,
  client,
  document,
});

/**
 * Two files that both hold work, and both call their page `Page 1`.
 *
 * The ticket's own scenario, and the one every automatic matching rule gets
 * wrong. Every case below is measured against it unless it says otherwise.
 */
const CLIENT = file(
  [pageRef('c-page', 'Page 1'), pageRef('c-page-2', 'Page 2', 1)],
  [
    node('c1', 'c-page', { properties: { name: 'Frame 1' } }),
    node('c2', 'c-page', { properties: { name: 'Frame 1', x: 400 } }),
    node('c3', 'c-page-2', { properties: { name: 'Icons' } }),
  ],
);
const DOCUMENT = file(
  [pageRef('d-page', 'Page 1')],
  [
    node('d1', 'd-page', { properties: { name: 'Frame 1' } }),
    node('d2', 'd-page', { properties: { name: 'Hero', x: 800 } }),
  ],
);

describe('the three modes, as the reconciler performs them', () => {
  const kinds = (operations: readonly { kind: string }[]) => operations.map((operation) => operation.kind);

  it('merges by creating each side on the other, and deleting nothing anywhere', () => {
    const result = reconcile({ ...input(CLIENT, DOCUMENT), adopt: 'merge' });

    // Everything the client holds is created here; everything this document
    // holds is created there. Not one deletion in either direction.
    expect(kinds(result.document)).toEqual(['create', 'create', 'create']);
    expect(kinds(result.client)).toEqual(['create', 'create']);
    expect(kinds(result.documentPages)).toEqual(['create-page', 'create-page']);
    expect(kinds(result.clientPages)).toEqual(['create-page']);
    expect(result.rejected).toEqual([]);
  });

  it('lands every arriving element on a page that arrived with it', () => {
    // The whole reason a merge is liveable without an offset nobody asked for:
    // a page is carried content, so content from the other file arrives on
    // pages created for it, where nothing is already drawn.
    const result = reconcile({ ...input(CLIENT, DOCUMENT), adopt: 'merge' });
    const madeHere = new Set(
      result.documentPages.flatMap((operation) => (operation.kind === 'create-page' ? [operation.pageKey] : [])),
    );
    for (const operation of result.document) {
      expect(operation.kind).toBe('create');
      if (operation.kind === 'create') expect(madeHere.has(operation.pageKey)).toBe(true);
    }
  });

  it('rebuilds the document from the client, removing this document\'s pages', () => {
    const result = reconcile({ ...input(CLIENT, DOCUMENT), adopt: 'client' });
    expect(kinds(result.documentPages)).toEqual(['create-page', 'create-page', 'delete-page']);
    expect(result.client).toEqual([]);
    expect(result.clientPages).toEqual([]);
  });

  it('rebuilds the client from the document, the mirror image', () => {
    const result = reconcile({ ...input(CLIENT, DOCUMENT), adopt: 'document' });
    expect(kinds(result.clientPages)).toEqual(['create-page', 'delete-page', 'delete-page']);
    expect(result.document).toEqual([]);
    expect(result.documentPages).toEqual([]);
  });

  it('treats an absent mode exactly as a merge, which is what makes the promise structural', () => {
    // "After a merge, ordinary reconciliation takes over with no special case"
    // is true because `merge` IS the state ordinary reconciliation is in: no
    // side is authoritative. Two runs, one naming the mode and one not.
    const named = reconcile({ ...input(CLIENT, DOCUMENT), adopt: 'merge' });
    const ordinary = reconcile(input(CLIENT, DOCUMENT));
    expect(ordinary.document).toEqual(named.document);
    expect(ordinary.client).toEqual(named.client);
    expect(ordinary.documentPages).toEqual(named.documentPages);
    expect(ordinary.clientPages).toEqual(named.clientPages);
  });

  it('cannot be pushed into a mode by a value off the prototype chain', () => {
    // `constructor`, `toString` and `__proto__` all answer `true` to `in`, and
    // the parser's closed set used to be checked with `in`. A mode that got
    // through anyway must behave as the one that deletes nothing.
    for (const smuggled of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const result = reconcile({ ...input(CLIENT, DOCUMENT), adopt: smuggled as SyncAdoption });
      expect(kinds(result.document).every((kind) => kind === 'create')).toBe(true);
      expect(kinds(result.client).every((kind) => kind === 'create')).toBe(true);
      expect(Object.hasOwn(SYNC_ADOPTIONS, smuggled)).toBe(false);
    }
  });
});

describe('the plan says what the pass will do, in the numbers a person reads', () => {
  it('reports a merge as everything arriving and nothing going', () => {
    const plan = planAdoption(input(CLIENT, DOCUMENT), 'merge');

    expect(plan.document).toMatchObject({
      holds: 2,
      holdsPages: 1,
      arriving: 3,
      arrivingPages: 2,
      arrivingPageNames: ['Page 1', 'Page 2'],
      removed: 0,
      removedPages: 0,
      overlapping: 0,
      unmeasured: 0,
    });
    expect(plan.client).toMatchObject({
      holds: 3,
      holdsPages: 2,
      arriving: 2,
      arrivingPages: 1,
      arrivingPageNames: ['Page 1'],
      removed: 0,
      removedPages: 0,
      overlapping: 0,
    });
  });

  it('counts the elements a REBUILD takes away, including the ones a page carries off', () => {
    // The number that used to read zero. A page deletion carries its content
    // with it and the reconciler emits no per-element deletion for that content
    // — so counting only explicit deletions reported "0 elements removed" for a
    // rebuild that removes a whole file's worth of work.
    const plan = planAdoption(input(CLIENT, DOCUMENT), 'client');
    expect(plan.document).toMatchObject({ arriving: 3, arrivingPages: 2, removed: 2, removedPages: 1 });
    expect(plan.client).toMatchObject({ arriving: 0, removed: 0, removedPages: 0 });

    const mirrored = planAdoption(input(CLIENT, DOCUMENT), 'document');
    expect(mirrored.client).toMatchObject({ arriving: 2, arrivingPages: 1, removed: 3, removedPages: 2 });
    expect(mirrored.document).toMatchObject({ arriving: 0, removed: 0, removedPages: 0 });
  });

  it('plans every mode, in the order they are offered, merge first', () => {
    const plans = planEveryAdoption(input(CLIENT, DOCUMENT));
    expect(plans.map((plan) => plan.mode)).toEqual([...ADOPTION_ORDER]);
    expect(plans[0]?.mode).toBe('merge');
    expect(planFor(plans, 'client')?.mode).toBe('client');
    // A mode nobody planned, and a name off the prototype chain, are both
    // absences rather than somebody else's plan.
    expect(planFor(plans, 'nonsense')).toBeUndefined();
    expect(planFor(plans, 'constructor')).toBeUndefined();
  });
});

describe('what arriving content lands on', () => {
  /** Both sides on ONE page, which is the only way arriving content can collide. */
  const overlapping = (clientNodes: readonly SyncNodeState[], documentNodes: readonly SyncNodeState[]) =>
    planAdoption(
      input(file([pageRef('shared', 'Shared')], clientNodes), file([pageRef('shared', 'Shared')], documentNodes)),
      'merge',
    );

  it('counts an arriving element that lands on top of one already here', () => {
    // A shared page key is only reachable AFTER a pairing exists — at a first
    // pairing the two files' pages are separate by construction. Stated
    // directly here because the measurement has to be right whenever it is
    // reached, not only where it happens to read zero.
    const plan = overlapping([node('c1', 'shared')], [node('d1', 'shared')]);
    expect(plan.document.arriving).toBe(1);
    expect(plan.document.overlapping).toBe(1);
  });

  it('does not count elements that merely touch', () => {
    const plan = overlapping([node('c1', 'shared', { properties: { x: 100 } })], [node('d1', 'shared')]);
    expect(plan.document.overlapping).toBe(0);
  });

  it('does not count an element on another page, however alike the coordinates', () => {
    const plan = planAdoption(
      input(file([pageRef('c-page', 'A')], [node('c1', 'c-page')]), file([pageRef('d-page', 'B')], [node('d1', 'd-page')])),
      'merge',
    );
    expect(plan.document.arriving).toBe(1);
    expect(plan.document.overlapping).toBe(0);
  });

  it('does not count a CHILD, whose coordinates are its parent\'s frame', () => {
    // A child overlaps its own parent by construction, so counting children
    // would measure how deeply the incoming file nests rather than what
    // collides. Two arriving elements, one of them nested; one is measured.
    const plan = overlapping(
      [node('c1', 'shared'), node('c2', 'shared', { parentKey: 'c1', kind: 'rect' })],
      [node('d1', 'shared')],
    );
    expect(plan.document.arriving).toBe(2);
    expect(plan.document.overlapping).toBe(1);
  });

  it('does not count an element that is being removed as something to land on', () => {
    // Under a rebuild everything here is going, so nothing arriving can land on
    // it — the page is empty by the time the content arrives.
    const plan = planAdoption(
      input(file([pageRef('shared', 'S')], [node('c1', 'shared')]), file([pageRef('shared', 'S')], [node('d1', 'shared')])),
      'client',
    );
    expect(plan.document.arriving).toBe(1);
    expect(plan.document.overlapping).toBe(0);
  });

  it('reports an unmeasurable element as unmeasured rather than guessing either way', () => {
    const plan = overlapping(
      [
        node('c1', 'shared', { properties: { width: undefined } }),
        node('c2', 'shared', { properties: { x: Number.NaN } }),
      ],
      [node('d1', 'shared')],
    );
    expect(plan.document).toMatchObject({ arriving: 2, overlapping: 0, unmeasured: 2 });
  });
});

describe('the gate turns on the consequence, never on the mode', () => {
  it('says a merge takes nothing from either side', () => {
    const plan = planAdoption(input(CLIENT, DOCUMENT), 'merge');
    expect(removesFromDocument(plan)).toBe(false);
    expect(removesFromClient(plan)).toBe(false);
  });

  it('says a rebuild of a document that holds work takes from it', () => {
    expect(removesFromDocument(planAdoption(input(CLIENT, DOCUMENT), 'client'))).toBe(true);
    expect(removesFromClient(planAdoption(input(CLIENT, DOCUMENT), 'client'))).toBe(false);
  });

  it('says a rebuild of an EMPTY document takes nothing, which is the common case', () => {
    // A new Crystal document is one empty `Page 1`. That page IS replaced —
    // `removedPages` says so — and no work is lost, so nobody is asked. Gating
    // on pages would put a prompt on the most ordinary pairing there is, and a
    // prompt that always appears is one nobody reads.
    const empty = file([pageRef('d-page', 'Page 1')], []);
    const plan = planAdoption(input(CLIENT, empty), 'client');
    expect(plan.document.removed).toBe(0);
    expect(plan.document.removedPages).toBe(1);
    expect(removesFromDocument(plan)).toBe(false);
  });

  it('says a rebuild of the client’s file takes from IT, and not from the document', () => {
    const plan = planAdoption(input(CLIENT, DOCUMENT), 'document');
    expect(removesFromClient(plan)).toBe(true);
    expect(removesFromDocument(plan)).toBe(false);
  });
});

describe('who has to have agreed, per mode', () => {
  /**
   * The table `needsClientConsent` is, stated as the table it is.
   *
   * Two things decide it and neither is sufficient alone: whether the mode takes
   * content away from the client's file, and whether the client is the one who
   * asked for that mode. The second is the whole asymmetry — a person choosing a
   * rebuild of their own file is in that tool looking at it, and their own panel
   * says what it removes.
   */
  const CASES: readonly {
    readonly mode: SyncAdoption;
    readonly requested: SyncAdoption;
    readonly consent: boolean;
    readonly why: string;
  }[] = [
    { mode: 'document', requested: 'client', consent: true, why: 'the opposite of what was asked — the case this exists for' },
    { mode: 'document', requested: 'merge', consent: true, why: 'still not what was asked, whatever else was' },
    { mode: 'document', requested: 'document', consent: false, why: 'the client asked for its own file to be rebuilt' },
    { mode: 'merge', requested: 'client', consent: false, why: 'a merge removes nothing anywhere' },
    { mode: 'client', requested: 'merge', consent: false, why: 'this one rebuilds the DOCUMENT, which is the other gate' },
  ];

  for (const { mode, requested, consent, why } of CASES) {
    it(`${mode} asked for as ${requested}: ${consent ? 'needs' : 'does not need'} the client — ${why}`, () => {
      expect(needsClientConsent(planAdoption(input(CLIENT, DOCUMENT), mode), requested)).toBe(consent);
    });
  }

  it('needs the client when its file holds only PAGES, because a page is not nothing', () => {
    // This case used to assert the opposite, and asserting it is what licensed
    // the loss. A client file of named-but-empty pages reports `removed === 0`,
    // so an element-only gate let Crystal delete and replace every one of them
    // unasked — somebody's structure, named by somebody, gone on a press taken
    // in the other tool.
    //
    // It is also the same clause that closes the case this whole ticket is
    // about, from the other direction: a page whose content the client could
    // not describe reports `removed === 0` for exactly the same reason.
    const pagesOnly = file([pageRef('c-page', 'Explorations')], []);
    const plan = planAdoption(input(pagesOnly, DOCUMENT), 'document');
    expect(plan.client.removed).toBe(0);
    expect(plan.client.removedPages).toBe(1);
    expect(needsClientConsent(plan, 'client')).toBe(true);
  });

  it('still asks nobody when the client’s file has nothing to lose at all', () => {
    // The gate is the CONSEQUENCE, not the mode, and this is the case that
    // proves the widened clause did not turn it into "always". A file holding
    // neither an element nor a page loses neither, so nobody is asked.
    const nothing = file([], []);
    const plan = planAdoption(input(nothing, DOCUMENT), 'document');
    expect(plan.client.removed).toBe(0);
    expect(plan.client.removedPages).toBe(0);
    expect(needsClientConsent(plan, 'client')).toBe(false);
  });

  it('asks nobody extra for the modes an ordinary pairing actually uses', () => {
    // The cost of the widened clause, measured rather than asserted. It can only
    // fire once `mode !== requested` has already established that Crystal is
    // pressing the opposite of what the client asked, so the ordinary routes —
    // the client's own choice, and the merge that destroys nothing — are
    // untouched however many pages either file holds.
    for (const mode of ['client', 'document', 'merge'] as const) {
      expect(needsClientConsent(planAdoption(input(CLIENT, DOCUMENT), mode), mode)).toBe(false);
    }
    expect(needsClientConsent(planAdoption(input(CLIENT, DOCUMENT), 'merge'), 'client')).toBe(false);
  });
});

describe('what a side could not describe is counted, and counted once', () => {
  /**
   * The number whose absence let a file full of work report itself empty.
   *
   * A figma `GROUP` has no neutral kind, so the client's read reports it — and
   * its whole subtree behind it — as dropped rather than as a node. A real page
   * is mostly groups, so `nodes` comes back empty and every count derived from
   * it agrees the file holds nothing. It does not, and both surfaces now say so
   * from this one number rather than each counting a list for itself.
   */
  it('reports each side’s own blind spot, and neither side’s as the other’s', () => {
    const plan = planAdoption(
      { ...input(CLIENT, DOCUMENT), unreported: { client: 41, document: 2 } },
      'document',
    );
    expect(plan.client.unreported).toBe(41);
    expect(plan.document.unreported).toBe(2);
  });

  it('is zero when a caller declares nothing, because a clean read has nothing to declare', () => {
    const plan = planAdoption(input(CLIENT, DOCUMENT), 'document');
    expect(plan.client.unreported).toBe(0);
    expect(plan.document.unreported).toBe(0);
  });

  it('does not leak into the counts the reconciler produced', () => {
    // Its own number, like `unmeasured` beside it. Folding it into `holds` would
    // claim the pairing can talk about these elements, and folding it into
    // `removed` would need the page each one sits on — which is exactly what
    // nobody could read.
    const bare = planAdoption(input(CLIENT, DOCUMENT), 'document');
    const declared = planAdoption(
      { ...input(CLIENT, DOCUMENT), unreported: { client: 41 } },
      'document',
    );
    expect(declared.client.holds).toBe(bare.client.holds);
    expect(declared.client.removed).toBe(bare.client.removed);
    expect(declared.client.removedPages).toBe(bare.client.removedPages);
  });
});

describe('the plan agrees with the pass, whatever the boundary does', () => {
  it('counts a cut element as neither arriving nor removed', () => {
    // The registry cannot make a polygon between these two hosts, so the
    // reconciler cuts it — and the plan must not promise it. A plan that read
    // the two STATES rather than the operations would count it, and would be
    // wrong by exactly the thing sync is loudest about.
    const client = file(
      [pageRef('c-page', 'P')],
      [node('c1', 'c-page'), node('c2', 'c-page', { kind: 'polygon' })],
    );
    const document = file([pageRef('d-page', 'P')], []);
    const plan = planAdoption(input(client, document), 'merge');
    const result = reconcile({ ...input(client, document), adopt: 'merge' });

    expect(result.rejected.map((cut) => cut.nodeKey)).toEqual(['c2']);
    expect(plan.document.arriving).toBe(1);
    expect(plan.document.arriving).toBe(result.document.filter((operation) => operation.kind === 'create').length);
  });
});

describe('nothing is paired by a name, a coordinate, or any other likeness', () => {
  /**
   * The criterion this whole feature is built around, stated at its hardest.
   *
   * Both files hold two elements called `Frame 1`, at the SAME coordinates, of
   * the same kind, on pages that are both called `Page 1`. Every automatic way
   * of matching them — by name, by position, by tree path, by kind, or by any
   * combination — would pair them. None of them may.
   *
   * Two rectangles at the same spot in two documents are not known to be the
   * same rectangle, and a rule that decided they were would silently move the
   * wrong element. That is worse than not pairing, which is why the answer is
   * that both survive and a person decides.
   */
  const identical = (side: string, pageKey: string) =>
    file(
      [pageRef(pageKey, 'Page 1')],
      [
        node(`${side}1`, pageKey, { properties: { name: 'Frame 1', x: 0, y: 0 } }),
        node(`${side}2`, pageKey, { properties: { name: 'Frame 1', x: 0, y: 0 } }),
      ],
    );

  it('keeps all four when two same-named, same-placed elements meet on both sides', () => {
    const client = identical('c', 'c-page');
    const document = identical('d', 'd-page');
    const result = reconcile({ ...input(client, document), adopt: 'merge' });

    // Four creations, two each way. Not one delete, not one update, not one
    // placement: nothing was decided to BE anything else.
    expect(result.document.map((operation) => [operation.kind, operation.nodeKey])).toEqual([
      ['create', 'c1'],
      ['create', 'c2'],
    ]);
    expect(result.client.map((operation) => [operation.kind, operation.nodeKey])).toEqual([
      ['create', 'd1'],
      ['create', 'd2'],
    ]);

    // And the plan says exactly that, so nobody presses the button believing
    // the two `Frame 1`s will be recognised as one.
    const plan = planAdoption(input(client, document), 'merge');
    expect(plan.document).toMatchObject({ holds: 2, arriving: 2, removed: 0 });
    expect(plan.client).toMatchObject({ holds: 2, arriving: 2, removed: 0 });
  });

  it('keeps the two pages apart even though both are called Page 1', () => {
    const result = reconcile({ ...input(identical('c', 'c-page'), identical('d', 'd-page')), adopt: 'merge' });
    // One page created on each side, and no page renamed, moved or removed —
    // which is what "the two `Page 1`s were never laid over each other" looks
    // like in operations.
    expect(result.documentPages).toEqual([{ kind: 'create-page', pageKey: 'c-page', name: 'Page 1', after: null }]);
    expect(result.clientPages).toEqual([{ kind: 'create-page', pageKey: 'd-page', name: 'Page 1', after: null }]);
  });

  it('does not pair them under a REBUILD either — it removes one side outright', () => {
    // The point of the contrast: a rebuild is destructive and honest about it.
    // What it never is, is a match. `d1` and `d2` are deleted rather than being
    // quietly identified with `c1` and `c2`, which is why the merge exists.
    const result = reconcile({ ...input(identical('c', 'c-page'), identical('d', 'd-page')), adopt: 'client' });
    expect(result.document.map((operation) => [operation.kind, operation.nodeKey])).toEqual([
      ['create', 'c1'],
      ['create', 'c2'],
    ]);
    // `d1` and `d2` need no deletion of their own: the page they are on is
    // going, and every host removes a page's content with the page.
    expect(result.documentPages.map((operation) => operation.kind)).toEqual([
      'create-page',
      'delete-page',
    ]);
    expect(planAdoption(input(identical('c', 'c-page'), identical('d', 'd-page')), 'client').document.removed).toBe(2);
  });
});

describe('after a merge, ordinary reconciliation takes over with no special case', () => {
  /**
   * The whole promise the merge rests on, driven end to end over literals.
   *
   * A person merges two files by hand, on the canvas, where they can see both.
   * What has to be true afterwards is that sync does NOTHING clever about it:
   * their deletion is a deletion, their move is a move, and the pairing never
   * looks back at how the two files came to be together.
   */
  const client = file([pageRef('c-page', 'Page 1')], [node('c1', 'c-page', { properties: { name: 'Keep' } })]);
  const document = file([pageRef('d-page', 'Page 1')], [node('d1', 'd-page', { properties: { name: 'Duplicate' } })]);

  /** What the two sides agree on the moment a merge has landed on both. */
  const merged = (): { client: SyncFileState; document: SyncFileState } => ({
    client: file(
      [pageRef('c-page', 'Page 1'), pageRef('d-page', 'Page 1', 1)],
      [...client.nodes, ...document.nodes],
    ),
    document: file(
      [pageRef('c-page', 'Page 1'), pageRef('d-page', 'Page 1', 1)],
      [...client.nodes, ...document.nodes],
    ),
  });

  it('settles to nothing at all once both sides hold the union', () => {
    const both = merged();
    // No `adopt`, because there is no first pairing any more — this is every
    // pass after it.
    const result = reconcile({ ...input(both.client, both.document), baseline: { pages: both.document.pages, nodes: both.document.nodes } });
    expect(result.document).toEqual([]);
    expect(result.client).toEqual([]);
    expect(result.documentPages).toEqual([]);
    expect(result.clientPages).toEqual([]);
  });

  it('carries the hand merge itself — a page deleted here is deleted there', () => {
    const both = merged();
    const baseline = { pages: both.document.pages, nodes: both.document.nodes };
    // The person tidies up in Crystal: the duplicate page that arrived from the
    // other file goes. Ordinary reconciliation, no adoption, no special case.
    const tidied = file([pageRef('c-page', 'Page 1')], [...client.nodes]);
    const result = reconcile({ ...input(both.client, tidied), baseline });

    expect(result.clientPages).toEqual([{ kind: 'delete-page', pageKey: 'd-page' }]);
    expect(result.documentPages).toEqual([]);
    // The element on that page needs no deletion of its own — the page carries
    // it off — and nothing here is treated as a re-adoption.
    expect(result.client).toEqual([]);
    expect(result.document).toEqual([]);
  });

  it('carries an ordinary edit to content that arrived in the merge', () => {
    const both = merged();
    const baseline = { pages: both.document.pages, nodes: both.document.nodes };
    const moved = file(both.document.pages, [
      both.document.nodes[0]!,
      { ...both.document.nodes[1]!, properties: { ...both.document.nodes[1]!.properties, x: 250 } },
    ]);
    const result = reconcile({ ...input(both.client, moved), baseline, document: moved });

    expect(result.client).toEqual([{ kind: 'update', nodeKey: 'd1', properties: { x: 250 } }]);
    expect(result.document).toEqual([]);
  });
});
