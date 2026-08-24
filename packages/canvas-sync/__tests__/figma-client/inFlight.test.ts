/// <reference types="@figma/plugin-typings" />

/**
 * Somebody edits the Crystal document while a write is still in flight.
 *
 * The one situation nothing in this suite could reach before, and the whole of
 * CRY-177. A pass runs on EVERY document change, and the baseline cannot advance
 * while a write is outstanding — correctly, because banking an agreement the far
 * side has not heard of is how its next report reads as a move back and wins. So
 * every pass until the answer arrives derives the same creations again, and the
 * only thing stopping them being SENT again is the record of what has already
 * been asked for.
 *
 * That record used to be erased by `forgetRefusals`, which runs from the
 * document observer. It survived only by an ordering accident, and during a
 * first-pairing merge of a real file — the client inside `loadAllPagesAsync`
 * plus hundreds of awaited creates — "somebody edits the document" is a person
 * nudging a rectangle.
 *
 * The window is opened the honest way: `holding` keeps the client's `file.written`
 * IN FLIGHT — genuinely sent by the real client, genuinely not yet received by
 * the session — while Crystal's own document is edited underneath it. Nothing
 * reaches into the session to clear its state, because doing that would prove
 * that an internal does what its name says and nothing at all about whether the
 * situation can arise.
 *
 * Through the real client, the real SDK adapter and the real session, because
 * the assertion is about what FIGMA ends up holding. A fake client can only show
 * that Crystal asked for something.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, type PairedFigma } from './_pairedFigma';
import { documentNode } from '../session/_fakeDocument';

/**
 * A client that is busy, which is a client that says nothing.
 *
 * Both of the frames it would otherwise send, because that is what the situation
 * this ticket is about actually looks like: during a first-pairing merge the
 * client is inside `loadAllPagesAsync` plus hundreds of awaited creates, so it
 * is neither answering the write nor reporting its file. Holding only the answer
 * would leave the client chattering its own change events back — a second,
 * different loop, and one that would drown the assertion this case is making.
 */
const SILENT = ['file.written', 'file.state'];

/** Every element on every page of figma's file, by name, pages in order. */
const everything = (paired: PairedFigma): readonly string[] =>
  paired.pages().flatMap((page) => page.children.map((child) => child.name));

describe('a document change while a write is outstanding', () => {
  let paired: PairedFigma | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    paired?.dispose();
    paired = undefined;
    vi.useRealTimers();
  });

  it('does not ask for an element a second time, so figma builds ONE of it', async () => {
    paired = await pairFigma();
    const held = paired;
    held.draw(documentNode('doc-card', { kind: 'frame', index: 0, properties: { name: 'Card' } }));

    await held.holding(SILENT, async () => {
      // The write goes out and the real client really does build the card. Its
      // report is what Crystal has not received.
      await held.settle();
      // A person in Crystal, meanwhile, draws something else. This is the whole
      // event: one ordinary edit, of something entirely unrelated.
      held.draw(documentNode('doc-note', { index: 1, properties: { name: 'Note' } }));
      await held.settle();
    });
    await held.settle();

    // ONE card. Before the fix the second pass re-derived the card's create,
    // figma built it again, and the second report re-bound the card's key to the
    // second copy — orphaning the first, which the next full report presented as
    // unmapped, which Crystal then copied back. Duplication in both directions.
    expect(everything(held)).toEqual(['Card', 'Note']);
  });

  it('does not make a second PAGE, and puts the content on the one it made', async () => {
    // The page half failed in the opposite direction from the node half, which
    // is the tell that neither was tied to a frame: the node set was cleared
    // wholesale, the page set only per reported ref. Both are the same rule now,
    // so both are asserted the same way.
    paired = await pairFigma();
    const held = paired;
    held.document.addPage('doc-explorations', 'Explorations');
    held.document.add(documentNode('doc-one', { pageId: 'doc-explorations', properties: { name: 'One' } }));

    await held.holding(SILENT, async () => {
      await held.settle();
      held.draw(documentNode('doc-elsewhere', { properties: { name: 'Elsewhere' } }));
      await held.settle();
    });
    await held.settle();

    const pages = held.pages().map((page) => page.name);
    expect(pages.filter((name) => name === 'Explorations')).toEqual(['Explorations']);
    expect(everything(held)).toEqual(expect.arrayContaining(['One', 'Elsewhere']));
    expect(everything(held).filter((name) => name === 'One')).toEqual(['One']);
  });

  it('carries the edit that was made while it waited, once the answer arrives', async () => {
    // The other half of the claim, and the one that would fail if the fix were
    // "never ask twice" rather than "wait for the answer". Suppression must cost
    // nothing: the note drawn during the wait has to reach figma.
    paired = await pairFigma();
    const held = paired;
    held.draw(documentNode('doc-card', { kind: 'frame', index: 0, properties: { name: 'Card' } }));

    await held.holding(SILENT, async () => {
      await held.settle();
      held.draw(documentNode('doc-note', { index: 1, properties: { name: 'Note' } }));
      await held.settle();
    });
    await held.settle();

    expect(held.named('Note')).toBeDefined();
    // And nothing is left outstanding — a pairing that suppressed an operation
    // and then forgot to send it would still hold it here.
    expect(held.pairing()?.pendingClientOperations).toEqual([]);
  });

  it('goes quiet afterwards rather than converging over and over', async () => {
    paired = await pairFigma();
    const held = paired;
    held.draw(documentNode('doc-card', { kind: 'frame', index: 0, properties: { name: 'Card' } }));

    await held.holding(SILENT, async () => {
      await held.settle();
      held.draw(documentNode('doc-note', { index: 1, properties: { name: 'Note' } }));
      await held.settle();
    });
    await held.settle();

    const fromCrystal = held.sent.length;
    const fromClient = held.clientKinds.length;
    await held.settle();
    expect(held.sent.length, 'Crystal is still sending').toBe(fromCrystal);
    expect(held.clientKinds.length, 'the client is still sending').toBe(fromClient);
    expect(held.pairing()?.rejected).toEqual([]);
  });

  it('is answered by a report that NAMES the write it answers', async () => {
    // The correlation itself, asserted against the shipped client rather than
    // assumed. The host has a fallback for a client too old to say — the oldest
    // outstanding write — and that fallback is good enough that nothing else in
    // this suite notices the field going missing. So this is the one case that
    // would.
    paired = await pairFigma();
    const held = paired;
    held.draw(documentNode('doc-card', { kind: 'frame', index: 0, properties: { name: 'Card' } }));
    await held.settle();

    const asked = held.sent.filter((message) => message.kind === 'file.write');
    const answered = held.clientFrames.filter((frame) => frame.kind === 'file.written');
    expect(asked.length).toBeGreaterThan(0);
    expect(answered.map((frame) => frame.body.writeId)).toEqual(asked.map((message) => message.id));
  });

  it('survives an unrelated document change with no write in flight at all', async () => {
    // The narrower claim underneath the ones above, stated on its own so that a
    // failure says which half broke: an edit that has nothing to do with the
    // outstanding write must not disturb it. Two edits during the wait rather
    // than one, so the second is answered by a set the first did not clear.
    paired = await pairFigma();
    const held = paired;
    held.draw(documentNode('doc-card', { kind: 'frame', index: 0, properties: { name: 'Card' } }));

    await held.holding(SILENT, async () => {
      await held.settle();
      held.document.edit('doc-card', { x: 40 });
      await held.settle();
      held.document.edit('doc-card', { x: 80 });
      await held.settle();
    });
    await held.settle();

    expect(everything(held)).toEqual(['Card']);
    expect(held.named('Card')?.x).toBe(80);
  });
});
