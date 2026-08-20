/// <reference types="@figma/plugin-typings" />

/**
 * How the two files meet, end to end, against the real figma client.
 *
 * Every other suite in this package can prove Crystal ASKED for something.
 * This one proves what ARRIVED: the real `figma-client/source/main.ts` through
 * its own `figma.ui` message protocol, the real SDK adapter over the real fake
 * figma host, the real session, the real encoder and the real bounded parser in
 * both directions. A rectangle asserted here was created by `figma.createRect()`
 * and a page here was created by `figma.createPage()`.
 *
 * It is the suite that matters most for this feature, because a merge that
 * looked right in operations and quietly duplicated or destroyed content on the
 * far side would pass every table test there is.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, type PairedFigma, type PairFigmaOptions } from './_pairedFigma';
import { describeAdoptionChoice, describeAdoptionSide } from '../../src/protocol';
import { needsClientConsent } from '../../src/reconcile';
import { documentNode } from '../session/_fakeDocument';

let paired: PairedFigma | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  paired?.dispose();
  paired = undefined;
  vi.useRealTimers();
});

/** Both files hold work, and both call their element `Frame 1`. */
const bothHoldWork = {
  figmaSeed: (fake: Parameters<NonNullable<PairFigmaOptions['figmaSeed']>>[0]) => {
    const frame = fake.makeNode('RECTANGLE');
    frame.name = 'Frame 1';
    frame.x = 0;
    frame.y = 0;
    frame.width = 100;
    frame.height = 100;
    fake.page.appendChild(frame);
  },
  documentSeed: [
    documentNode('doc-a', {
      properties: { name: 'Frame 1', x: 0, y: 0, width: 100, height: 100 },
    }),
  ],
} as const;

/**
 * Each file holds work of its OWN, so a rebuild's damage is visible.
 *
 * {@link bothHoldWork} deliberately gives both sides one element called
 * `Frame 1`, which is what criterion 5 is about — and it is exactly the wrong
 * seed for asking whether a rebuild destroyed anything, because rebuilding
 * either side from the other leaves one `Frame 1` standing and the count
 * unchanged. Here the two elements are named apart, so "the Figma file still
 * holds its own work" is a thing a test can actually see.
 */
const eachHoldsItsOwn = {
  figmaSeed: (fake: Parameters<NonNullable<PairFigmaOptions['figmaSeed']>>[0]) => {
    const own = fake.makeNode('RECTANGLE');
    own.name = 'Only in Figma';
    own.x = 0;
    own.y = 0;
    own.width = 100;
    own.height = 100;
    fake.page.appendChild(own);
  },
  documentSeed: [
    documentNode('doc-a', {
      properties: { name: 'Only in Crystal', x: 0, y: 0, width: 100, height: 100 },
    }),
  ],
} as const;

/**
 * A figma page holding one GROUP, which is content the client cannot describe.
 *
 * The shape of an ORDINARY figma page rather than an exotic one, and that is
 * the whole point. `GROUP` has no neutral kind — nor do `VECTOR`,
 * `BOOLEAN_OPERATION`, `SECTION` and `SLICE` — so the client's read reports it
 * in `dropped` and reports its whole subtree there behind it, leaving `nodes`
 * empty. A file full of work therefore reports zero elements, and every count
 * derived from `nodes` alone agrees that there is nothing here to lose.
 *
 * Four elements, so that "the group survived" is a number rather than a
 * boolean: a rebuild that took the page would take the mark with it.
 */
const figmaHoldsAGroup = {
  figmaSeed: (fake: Parameters<NonNullable<PairFigmaOptions['figmaSeed']>>[0]) => {
    const logo = fake.makeNode('GROUP');
    logo.name = 'Logo';
    fake.page.appendChild(logo);
    for (const part of ['Mark', 'Wordmark', 'Tagline']) {
      const piece = fake.makeNode('RECTANGLE');
      piece.name = part;
      logo.appendChild?.(piece);
    }
  },
  documentSeed: [
    documentNode('doc-a', {
      properties: { name: 'Only in Crystal', x: 0, y: 0, width: 100, height: 100 },
    }),
  ],
} as const;

const figmaNames = (): readonly string[] =>
  (paired?.pages() ?? []).flatMap((page) => page.children.map((node) => node.name));

/**
 * EVERY element in the figma file, however deeply nested, in no particular order.
 *
 * {@link figmaNames} reads only what sits directly on a page, so a group's
 * contents are invisible to it — and the content this ticket is about is
 * precisely the content inside a container the client could not describe.
 */
const figmaEveryName = (): readonly string[] => {
  const walk = (nodes: readonly { name: string; children?: readonly unknown[] }[]): string[] =>
    nodes.flatMap((node) => [
      node.name,
      ...walk((node.children ?? []) as readonly { name: string; children?: readonly unknown[] }[]),
    ]);
  return (paired?.pages() ?? []).flatMap((page) => walk(page.children));
};

const crystalNames = (): readonly string[] =>
  (paired?.document.nodes() ?? []).map((node) => String(node.properties.name));

describe('a merge takes both files, and takes nothing away from either', () => {
  it('leaves every element on both sides, and puts each on its own page', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'merge' });

    // TWO `Frame 1`s on each side, because they are two rectangles. Nothing
    // decided they were one, and nothing was deleted to make them agree.
    expect(figmaNames()).toEqual(['Frame 1', 'Frame 1']);
    expect(crystalNames()).toEqual(['Frame 1', 'Frame 1']);

    // And each side now holds two pages: its own, and the one that arrived.
    expect(paired.pages()).toHaveLength(2);
    expect(paired.document.pages()).toHaveLength(2);
  });

  it('puts the arriving element on the page that arrived with it, at its own coordinates', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'merge' });

    // One element per page on both sides — which is what "arriving content
    // lands where nothing is already drawn" looks like on a real document.
    expect(paired.pages().map((page) => page.children.length)).toEqual([1, 1]);
    // By page ID, not by page NAME: both pages are called `Page 1`, which is
    // the whole point — the two were never laid over each other despite it.
    expect(new Set(paired.document.nodes().map((node) => node.pageId)).size).toBe(2);
    expect(paired.document.pages().map((page) => page.name)).toEqual(['Page 1', 'Page 1']);

    // Coordinates preserved. Nothing was offset to avoid an overlap that the
    // page separation already prevents.
    for (const page of paired.pages()) {
      for (const node of page.children) {
        expect(node.x).toBe(0);
        expect(node.y).toBe(0);
      }
    }
  });

  it('goes quiet — a merge settles rather than converging over and over', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'merge' });
    const before = paired.sent.length;
    await paired.settle();
    expect(paired.sent.length).toBe(before);
    expect(paired.pairing()?.unsynchronizedNodes).toBe(0);
    expect(paired.pairing()?.pendingClientOperations).toEqual([]);
  });

  it('says what it did, on the plugin’s own panel', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'merge' });
    const said = paired.statuses().join('\n');
    expect(said).toContain('Merge — keep both');
    expect(said).toContain('this file holds 1 element on 1 page');
    expect(said).toContain('nothing is removed');
    expect(said).toContain('Pages arriving:');
  });

  it('then reconciles ordinarily — a hand merge afterwards carries, with no special case', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'merge' });

    // The person tidies up in figma: the duplicate that arrived from Crystal
    // goes. This is an ordinary deletion on an ordinary pass — there is no
    // adoption left in the world.
    const arrived = paired.pages()[1]?.children[0];
    expect(arrived).toBeDefined();
    arrived?.remove();
    paired.announce([{ type: 'DELETE', id: arrived!.id, node: arrived! } as unknown as DocumentChange]);
    await paired.settle();

    expect(crystalNames()).toEqual(['Frame 1']);
    expect(figmaNames()).toEqual(['Frame 1']);
  });
});

describe('a rebuild of a Crystal document that holds work waits for a person there', () => {
  it('writes nothing on either side, and tells the plugin what it is waiting for', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'client', confirm: 'hold' });

    // Untouched. Both files are exactly as they were.
    expect(figmaNames()).toEqual(['Frame 1']);
    expect(crystalNames()).toEqual(['Frame 1']);
    expect(paired.pairing()).toBeUndefined();
    expect(paired.session.proposals()).toHaveLength(1);

    const said = paired.statuses().join('\n');
    expect(said).toContain('Waiting for somebody in');
    expect(said).toContain('would remove content there');
    expect(said).toContain('Nothing has been changed in either file.');
  });

  it('rebuilds Crystal once somebody there confirms it', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'client', confirm: 'requested' });

    expect(crystalNames()).toEqual(['Frame 1']);
    expect(paired.document.pages()).toHaveLength(1);
    expect(paired.pairing()).toBeDefined();
    // Named from the PLUGIN's point of view: the mode says the client's file is
    // authoritative, which over there reads as Crystal being rebuilt.
    expect(paired.statuses().join('\n')).toContain('Rebuild the Crystal document from this file');
  });

  it('merges instead when the person there chooses that, and the plugin is told so', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'client', confirm: 'merge' });

    expect(figmaNames()).toEqual(['Frame 1', 'Frame 1']);
    expect(crystalNames()).toEqual(['Frame 1', 'Frame 1']);
    // The plugin asked for a rebuild and is told a merge happened, because what
    // it is told is what HAPPENED rather than what it asked for.
    expect(paired.statuses().join('\n')).toContain('Merge — keep both');
  });

  it('leaves both files alone when the person there says no, and puts the question back', async () => {
    paired = await pairFigma({ ...bothHoldWork, adopt: 'client', confirm: 'decline' });

    expect(figmaNames()).toEqual(['Frame 1']);
    expect(crystalNames()).toEqual(['Frame 1']);
    expect(paired.pairing()).toBeUndefined();
    expect(paired.session.proposals()).toEqual([]);
    // The way forward is a different mode, so the question comes back — and the
    // stored token is untouched, because it was not the problem.
    expect(paired.askedToChoose()).toBe(true);
    expect(paired.statuses().join('\n')).toContain('declined this pairing');
  });
});

describe('a rebuild of the FIGMA file is not Crystal’s alone to confirm', () => {
  /**
   * The sequence the mirror gate exists for, driven exactly as it happens.
   *
   * The person in Figma asks for `client` — their file wins — which removes
   * content from the Crystal document, so Crystal holds the pairing and asks.
   * The person in Crystal then presses the OPPOSITE: rebuild the Figma file
   * from this document. Nobody in Figma asked for that, and until this gate
   * existed it went through: `Only in Figma` was deleted from a file whose
   * owner had asked for the exact opposite direction, and the only frame they
   * received said the pairing had succeeded.
   */
  it('leaves the Figma file holding its own work when only Crystal has agreed', async () => {
    paired = await pairFigma({ ...eachHoldsItsOwn, adopt: 'client', confirm: 'document' });

    // The whole criterion, in one line: the Figma file still holds what it held.
    expect(figmaNames()).toEqual(['Only in Figma']);
    // And nothing happened on the other side either — a refused decision is not
    // a half-applied one.
    expect(crystalNames()).toEqual(['Only in Crystal']);
    expect(paired.pairing()).toBeUndefined();
    expect(paired.document.commits).toEqual([]);
  });

  it('tells the person in Figma what was proposed, and puts their question back', async () => {
    paired = await pairFigma({ ...eachHoldsItsOwn, adopt: 'client', confirm: 'document' });

    const said = paired.statuses().join('\n');
    // In the plugin's own voice, naming what it would cost THIS file — because
    // the person being asked to agree is the one whose work goes.
    expect(said).toContain('Rebuild this file from the Crystal document');
    expect(said).toContain('1 element and 1 page');
    expect(said).toContain('Nothing has been changed');
    // Its own branch rather than the catch-all that prints whatever Crystal
    // refused: the catch-all leaves the adoption question hidden, so the person
    // reads a proposal they have no way to accept.
    expect(said).not.toContain('Crystal refused:');
    // The way forward is for them to choose it, so the question comes back.
    expect(paired.askedToChoose()).toBe(true);
  });

  it('leaves the question standing in Crystal, with the refusal named', async () => {
    paired = await pairFigma({ ...eachHoldsItsOwn, adopt: 'client', confirm: 'document' });

    // The press was refused, so the question it answered is still being asked.
    // A press that silently did nothing would be this feature's own never-silent
    // rule failing on the one screen where somebody is deciding.
    const standing = paired.session.proposals();
    expect(standing).toHaveLength(1);
    expect(standing[0]?.refusal).toContain('Not applied');
    expect(standing[0]?.refusal).toContain('only somebody there can agree to it');
    expect(standing[0]?.refusal).toContain('they have been asked');
  });

  it('goes through once the person in Figma chooses it themselves', async () => {
    paired = await pairFigma({ ...eachHoldsItsOwn, adopt: 'client', confirm: 'document' });

    // They read the proposal, agree with it, and connect again asking for it.
    // That is the consent the gate was holding out for — and it arrives through
    // the ordinary `file.pair` route, so no new frame a hostile local page could
    // send had to be invented for it.
    await paired.reopen('document', true);

    expect(figmaNames()).toEqual(['Only in Crystal']);
    expect(crystalNames()).toEqual(['Only in Crystal']);
    expect(paired.pairing()).toBeDefined();
    // And the question that was standing is gone, because it has been answered
    // by the pairing actually happening.
    expect(paired.session.proposals()).toEqual([]);
  });

  it('still merges when the person in Crystal chooses the mode that destroys nothing', async () => {
    // The refusal above is not a dead end: every other answer on that panel
    // still works, which is what makes refusing the destructive one bearable.
    paired = await pairFigma({ ...eachHoldsItsOwn, adopt: 'client', confirm: 'merge' });

    expect([...figmaNames()].sort()).toEqual(['Only in Crystal', 'Only in Figma']);
    expect([...crystalNames()].sort()).toEqual(['Only in Crystal', 'Only in Figma']);
  });
});

describe('content the client could not describe is still content, and still protected', () => {
  /**
   * The gate has to see what it protects, and it could not.
   *
   * Everything the consent gate knew came from `message.body.nodes`. A `GROUP`
   * never appears there — it has no neutral kind, so the client reports it, and
   * its whole subtree, in `dropped` — so a figma page full of work reported
   * zero elements and the gate agreed there was nothing to lose. The person in
   * Crystal was shown "0 elements", pressed a button with no `Ask —` on it, and
   * destroyed a file they could not see, belonging to somebody who had asked
   * for the exact opposite direction.
   *
   * The fix is the PAGE rather than a better guess at the elements. A page
   * going takes everything on it, described or not, and how many pages a mode
   * removes is a number the plan already knows exactly.
   */
  it('leaves a Figma group standing when only Crystal has agreed to rebuild the file', async () => {
    paired = await pairFigma({ ...figmaHoldsAGroup, adopt: 'client', confirm: 'document' });

    // The criterion, as a COUNT: four elements went in and four are standing.
    // A rebuild would have taken the page and every one of them with it.
    expect(figmaEveryName()).toEqual(['Logo', 'Mark', 'Wordmark', 'Tagline']);
    expect(figmaEveryName()).toHaveLength(4);
    // The client's read genuinely could not describe any of them — which is what
    // made the file look empty to every count derived from what it DID describe.
    expect(figmaNames()).toEqual(['Logo']);
    // And nothing happened on the other side either: a refused decision is not a
    // half-applied one.
    expect(crystalNames()).toEqual(['Only in Crystal']);
    expect(paired.pairing()).toBeUndefined();
    expect(paired.document.commits).toEqual([]);
  });

  it('does not tell the person in Crystal that the file holds nothing', async () => {
    paired = await pairFigma({ ...figmaHoldsAGroup, adopt: 'client', confirm: 'hold' });

    const rebuild = paired.session.proposals()[0]?.plans.find((plan) => plan.mode === 'document');
    expect(rebuild).toBeDefined();
    // What the panel renders about the file that would be rebuilt. It used to
    // read "the paired file holds 0 elements on 1 page; … 0 elements and 1 page
    // are REMOVED", both halves false of a file holding four elements.
    const said = describeAdoptionSide(rebuild!, 'client', 'document');
    expect(said).not.toContain('holds 0 elements');
    expect(said).toBe(
      'the paired file holds 4 elements on 1 page, 4 of them beyond what this pairing can describe; ' +
        '1 element and 1 page arrive; 0 elements and 1 page are REMOVED.',
    );
  });

  it('marks the button as an ASK, so the press that destroys does not look ordinary', async () => {
    paired = await pairFigma({ ...figmaHoldsAGroup, adopt: 'client', confirm: 'hold' });

    const proposal = paired.session.proposals()[0];
    const rebuild = proposal?.plans.find((plan) => plan.mode === 'document');
    expect(rebuild).toBeDefined();
    // The exact call Crystal's panel makes for this button, through the exact
    // predicate the session refuses on — so the label and the gate cannot come
    // to disagree. Unmarked, this is the press that took the file.
    expect(needsClientConsent(rebuild!, proposal!.requested)).toBe(true);
    expect(describeAdoptionChoice(rebuild!.mode, 'document', needsClientConsent(rebuild!, proposal!.requested))).toBe(
      'Ask — Rebuild the paired file from this document',
    );
  });

  it('says the same thing to the person in Figma, from the same number', async () => {
    paired = await pairFigma({ ...figmaHoldsAGroup, adopt: 'client', confirm: 'document' });

    // The plugin reads its own voice off the SAME plan Crystal's panel reads,
    // so the two surfaces cannot come to describe one file two ways.
    const said = paired.statuses().join('\n');
    expect(said).toContain('this file holds 4 elements on 1 page, 4 of them beyond what this pairing can describe');
    // And the refusal it is handed names the same four rather than the zero the
    // reconciler could count.
    expect(said).toContain('This file also holds 4 elements this pairing cannot describe');
  });
});

describe('an empty Crystal document is rebuilt without anybody being asked', () => {
  it('pairs straight through, which is the ordinary first pairing', async () => {
    // The case the whole feature was built for. Crystal's own `Page 1` IS
    // replaced — and no work is lost, so nobody is prompted.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const hero = fake.makeNode('RECTANGLE');
        hero.name = 'Hero';
        fake.page.appendChild(hero);
      },
      adopt: 'client',
      confirm: 'hold',
    });

    expect(paired.session.proposals()).toEqual([]);
    expect(paired.pairing()).toBeDefined();
    expect(crystalNames()).toEqual(['Hero']);
  });
});
