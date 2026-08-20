/// <reference types="@figma/plugin-typings" />

/**
 * Pages, end to end, against the real figma client and the real figma adapter.
 *
 * Every other suite here watches ELEMENTS cross. This one watches PAGES cross,
 * which is the thing CRY-172 added and the thing nothing else would notice: a
 * pairing that carried every element on the first page and quietly ignored the
 * second would pass every test in this directory.
 *
 * The two sides are the real ones — `figma-client/source/main.ts` through its
 * own `figma.ui` protocol, the SDK's figma backend, the real session, the real
 * bounded parser — so a page that is reported here was read off a figma
 * document, and a page that appears here was made by `figma.createPage()`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, type PairedFigma } from './_pairedFigma';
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

describe('a pairing binds the FILE, so every page carries', () => {
  it('adopts every one of figma’s pages into Crystal, content and all', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const hero = fake.makeNode('RECTANGLE');
        hero.name = 'Hero';
        fake.page.appendChild(hero);

        const settings = fake.makePage('figma-settings', 'Settings');
        const toggle = fake.makeNode('ELLIPSE');
        toggle.name = 'Toggle';
        settings.appendChild(toggle);
      },
    });

    expect(paired.document.pages().map((page) => page.name)).toEqual(['Page 1', 'Settings']);
    // Content on the page nobody is looking at crossed too, which is the whole
    // of the ticket: the second page is not a special case, it is the ordinary
    // one.
    const byPage = new Map(paired.document.pages().map((page) => [page.id, page.name]));
    expect(
      paired.document.nodes().map((node) => [byPage.get(node.pageId), node.properties.name]),
    ).toEqual([
      ['Page 1', 'Hero'],
      ['Settings', 'Toggle'],
    ]);
    expect(paired.pairing()?.mappedPages).toBe(2);
  });

  it('makes a page in figma when one is made in Crystal, and puts the content on it', async () => {
    paired = await pairFigma();
    const before = paired.pages().length;

    // The page and the thing drawn on it in ONE settle, which is how a person
    // makes a page and starts working. This used to have to be two, because two
    // Crystal mutations inside one settle each produced their own write frame
    // before the client had answered the first and the far side built the
    // content twice — CRY-173's duplication. It is one settle again now.
    paired.document.addPage('doc-explorations', 'Explorations');
    paired.document.add(
      documentNode('doc-sketch', { pageId: 'doc-explorations', properties: { name: 'Sketch', x: 5, y: 6 } }),
    );
    await paired.settle();

    expect(paired.pages()).toHaveLength(before + 1);
    const made = paired.pages().find((page) => page.name === 'Explorations');
    expect(made, 'figma should have been asked to make the page').toBeDefined();
    expect(paired.pairing()?.mappedPages).toBe(2);

    // The element landed on the page that was made FOR it, not on whichever
    // page figma happened to have open — which is the one thing `placeNode`
    // could not say, and the reason the client places a top-level node itself.
    const filled = paired.pages().find((page) => page.name === 'Explorations');
    expect(filled?.children.map((child) => child.name)).toEqual(['Sketch']);
    expect(paired.figma.figma.currentPage.name).toBe('Page 1');
  });

  it('carries a rename made in Crystal', async () => {
    paired = await pairFigma();
    const pageId = paired.document.pages()[0]!.id;

    paired.document.renamePage(pageId, 'Landing');
    await paired.settle();

    expect(paired.pages().map((page) => page.name)).toEqual(['Landing']);
  });

  it('carries a page removed in Crystal, and its content goes with it', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const settings = fake.makePage('figma-settings', 'Settings');
        const toggle = fake.makeNode('ELLIPSE');
        toggle.name = 'Toggle';
        settings.appendChild(toggle);
      },
    });
    expect(paired.pages()).toHaveLength(2);

    const going = paired.document.pages().find((page) => page.name === 'Settings')!;
    paired.document.removePage(going.id);
    await paired.settle();

    expect(paired.pages().map((page) => page.name)).toEqual(['Page 1']);
    expect(paired.named('Toggle')).toBeUndefined();
  });

  it('hears an edit on a page nobody is looking at, in both directions', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const settings = fake.makePage('figma-settings', 'Settings');
        const toggle = fake.makeNode('ELLIPSE');
        toggle.name = 'Toggle';
        toggle.x = 0;
        settings.appendChild(toggle);
      },
    });
    // figma's current page is the FIRST one throughout — nothing here ever
    // navigates, which is exactly the point.
    expect(paired.figma.figma.currentPage.name).toBe('Page 1');

    // figma → Crystal, on the page nobody is viewing.
    const toggle = paired.named('Toggle')!;
    toggle.x = 321;
    paired.announce([
      { type: 'PROPERTY_CHANGE', id: toggle.id, node: toggle, properties: ['x'], origin: 'LOCAL' } as unknown as DocumentChange,
    ]);
    await paired.settle();
    const inCrystal = paired.document.nodes().find((node) => node.properties.name === 'Toggle');
    expect(inCrystal?.properties.x).toBe(321);

    // Crystal → figma, on the same page.
    paired.document.edit(inCrystal!.id, { y: 654 });
    await paired.settle();
    expect(paired.named('Toggle')?.y).toBe(654);
    expect(paired.figma.figma.currentPage.name).toBe('Page 1');
  });

  it('is quiet once the pages agree, rather than pushing them back and forth', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        fake.makePage('figma-settings', 'Settings');
      },
    });

    const before = paired.sent.length;
    await paired.settle();

    // Nothing outstanding, and nothing said. A pairing that re-derived a page
    // operation every pass would never reach this line.
    expect(paired.sent.length).toBe(before);
    expect(paired.pairing()?.pendingClientOperations).toEqual([]);
    expect(paired.pairing()?.rejected).toEqual([]);
  });

  it('names the page AND its content when figma will not make one', async () => {
    const warnings: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...parts: unknown[]) => {
      warnings.push(parts.map((part) => String(part)).join(' '));
    });

    paired = await pairFigma();
    // figma's real refusal is a plan limit, which no fake can have. What CAN be
    // reproduced is the shape of it: `createPage` throws, the client CLASSIFIES
    // the refusal from figma's own words, and Crystal cuts the page and
    // everything that was on it — which is the criterion, and it does not depend
    // on WHY figma refused.
    const surface = paired.figma.figma as unknown as { createPage: () => never };
    const original = surface.createPage;
    surface.createPage = () => {
      throw new Error('Cannot create a page: this file is on the Starter plan');
    };

    // The page and its content in one settle, in the order a person does it.
    paired.document.addPage('doc-fourth', 'Explorations');
    paired.document.add(
      documentNode('doc-sketch', { pageId: 'doc-fourth', properties: { name: 'Sketch' } }),
    );
    await paired.settle();
    surface.createPage = original;

    const cut = paired.pairing()!.rejected;
    expect(cut.map((entry) => [entry.kind, entry.name, entry.reason])).toEqual([
      ['page', 'Explorations', 'UnavailablePage'],
      ['rect', 'Sketch', 'UnavailablePage'],
    ]);
    // figma's own sentence is NOT what crosses. It is an error message written
    // for whoever wrote figma, and this text lands on a designer's panel on both
    // sides — so the closed `reason` above is what carries the decision, and the
    // detail is a sentence somebody can read. The words themselves go to the
    // developer channel, asserted below.
    expect(cut[0]?.detail).not.toContain('Starter plan');
    expect(cut[0]?.detail).not.toContain('Cannot create a page');
    // And the plugin's own panel says it, from its own memory — a loss stated
    // only in Crystal is a loss the designer in figma never hears about.
    const status = paired.statuses().join('\n');
    expect(status).toContain('Page not carried: Explorations');
    // WHERE, in the voice of the surface reading it, and the whole sentence
    // rather than a fragment of it. This pins the CALL SITE rather than the
    // wording function — a voice is an argument, so passing the wrong one
    // compiles, ships, and is silent. It used to be no argument at all, and this
    // panel read "the paired file cannot hold another page. this file would not
    // make the page": two clauses naming two different files, the first of them
    // wrong for the only reader who ever sees it.
    expect(status).toContain(
      'Page not carried: Explorations — this file cannot hold another page. ' +
        'the change to the page list was not accepted',
    );
    expect(status).not.toContain('paired file');
    // And the whole line names a file exactly ONCE, which is the half that pins
    // the DETAIL rather than the voice. A detail travels on the wire and is
    // rendered on both panels, so it may name no file at all — the rule its
    // neighbour `WRITE_REFUSED_DETAIL` already follows and is already pinned on.
    // A second file word appearing here is that rule being broken again, whether
    // or not it happens to agree with the first.
    const line = status.split('\n').find((entry) => entry.includes('Page not carried: Explorations')) ?? '';
    expect(line.split('file').length - 1).toBe(1);
    // Including the ELEMENT that was on it, which the client cannot work out
    // for itself: cutting a page's content is Crystal's derivation, and a write
    // report gets no reply unless the cut list actually moved. Without that
    // reply the plugin named the page and never what was on it.
    expect(status).toContain('Sketch');
    // And the page is named ONCE. The client knows it refused the page and
    // Crystal decides to cut it, so the same loss reaches this panel twice
    // unless the line built from this side's memory stands down for the pages
    // Crystal has already named.
    // And the page is named ONCE in any single rendering. This side knows it
    // refused the page immediately, from its own memory; Crystal decides to cut
    // it and answers a beat later with the page AND its elements. Printing both
    // would say one loss twice, so the line built here stands down for a page
    // Crystal has already named.
    const last = paired.statuses().at(-1) ?? '';
    expect(last).not.toContain('Page not carried: Explorations');
    expect(last.split('Explorations (page)').length - 1).toBe(1);
    // The element's reason names the page too, and that is not a duplicate —
    // it is what tells a designer WHY the element went.
    expect(last).toContain('Sketch (rect) — the page "Explorations" does not cross');
    // Nothing figma said reaches either panel...
    expect(status).not.toContain('Starter plan');
    // ...but it reached the developer channel, so it is not lost. That is the
    // half that makes this a split rather than a deletion: the classification
    // ("cannot hold another page") is still DERIVED from these exact words.
    expect(warnings.join('\n')).toContain('Starter plan');
    warn.mockRestore();
  });

  it('says nothing back to a write report that changed no cut', async () => {
    // The exception above is bounded, or it becomes the acknowledgement-of-an-
    // acknowledgement this protocol refuses. An ordinary write, applied cleanly,
    // still ends the exchange.
    paired = await pairFigma();
    paired.document.add(
      documentNode('doc-plain', { pageId: paired.document.pages()[0]!.id, properties: { name: 'Plain' } }),
    );
    await paired.settle();

    const applied = paired.sent.filter((message) => message.kind === 'file.applied');
    const before = applied.length;
    paired.document.edit(
      paired.document.nodes().find((node) => node.properties.name === 'Plain')!.id,
      { x: 40 },
    );
    await paired.settle();

    // The edit crossed and cut nothing, so Crystal answered its write report
    // with silence — the reply above fires on news, never on every frame.
    expect(paired.named('Plain')?.x).toBe(40);
    expect(paired.sent.filter((message) => message.kind === 'file.applied').length).toBe(before);
  });
});

describe('a page reordered in Crystal lands where Crystal put it', () => {
  it('moves a page FORWARD, which is the case an anchor read before the move gets wrong', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        fake.makePage('figma-b', 'B');
        fake.makePage('figma-c', 'C');
      },
    });
    expect(paired.pages().map((page) => page.name)).toEqual(['Page 1', 'B', 'C']);

    // A → after B. The moving page is BEFORE its anchor, so an index computed
    // while it is still in the list is one seat too far right.
    const order = paired.document.pages();
    const moved = [order[1]!.id, order[0]!.id, order[2]!.id];
    await new Promise<void>((resolve) => {
      void paired!.document.port
        .applyOperations('Reorder', [{ kind: 'move-page', pageId: order[0]!.id, after: order[1]!.id }], [], 'settle')
        .then(() => resolve());
    });
    void moved;
    await paired.settle();

    expect(paired.document.pages().map((page) => page.name)).toEqual(['B', 'Page 1', 'C']);
    expect(paired.pages().map((page) => page.name)).toEqual(['B', 'Page 1', 'C']);
  });
});
