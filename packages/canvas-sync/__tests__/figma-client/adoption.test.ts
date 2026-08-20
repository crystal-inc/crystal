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

const figmaNames = (): readonly string[] =>
  (paired?.pages() ?? []).flatMap((page) => page.children.map((node) => node.name));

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
