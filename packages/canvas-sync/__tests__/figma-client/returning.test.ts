/**
 * Reopening the plugin, through the REAL figma client.
 *
 * Every session-level test of this feature drives a fake client: it can prove
 * Crystal ANSWERED something, never that the shipped plugin asks it. The thing
 * most worth proving here is a negative — that reopening cannot rebuild a file,
 * whatever the person had selected — and a negative asserted against a fake is a
 * negative about the fake.
 *
 * So this runs the real client, its real `figma.ui` protocol, the real SDK
 * adapter, the real session and the real bounded parser in both directions, and
 * watches a real figma document.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairFigma, type PairedFigma } from './_pairedFigma';

describe('reopening the plugin on a file that is already paired', () => {
  let paired: PairedFigma | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    paired?.dispose();
    vi.useRealTimers();
  });

  it('asks first, then returns without pairing again', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });
    const carried = paired!.pairing()?.mappedNodes;
    expect(carried).toBeGreaterThan(0);

    await paired.reopen();

    // The ask comes before the binding, and the binding is the frame that
    // cannot adopt. A second `file.pair` here would mean the shortcut was never
    // taken and the whole exchange bought nothing.
    expect(paired.clientKinds).toEqual([
      // A FIRST connection: ask, hear no, and pair with the adoption the person
      // chose.
      'session.hello',
      'session.status',
      'file.pair',
      // A RETURN: ask, hear yes, and send the frame that cannot adopt. A second
      // `file.pair` here would mean the shortcut was never taken and the whole
      // exchange bought nothing.
      'session.hello',
      'session.status',
      'session.reconnect',
    ]);
    expect(paired!.pairing()).toMatchObject({ mappedNodes: carried, connected: true });
  });

  it('cannot rebuild the file, whichever side the person would have chosen', async () => {
    // THE negative. On a return the panel stops asking which side wins, because
    // the frame that returns has no field to answer with. This drives the answer
    // the person would have given — "rebuild figma from Crystal" — and proves it
    // reaches nothing.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });
    // Read as the FILE, page by page, and not through `figma.currentPage`:
    // adoption removes the losing side's pages, so a reading taken from the
    // current page would be a reading of a page the file no longer holds — which
    // is exactly how a destructive rebuild could pass for a no-op here.
    const file = (): unknown =>
      paired!.pages().map((page) => ({ id: page.id, children: page.children.map((node) => node.id) }));
    const before = file();
    expect(before).toEqual([{ id: 'page', children: ['fake-1'] }]);

    await paired.reopen('document');

    expect(file()).toEqual(before);
    // And the reason it reaches nothing is that the frame carrying it was never
    // sent: exactly one `file.pair` crossed, on the first connection. This
    // assertion is the load-bearing one — a client mutated to pair again instead
    // of returning still leaves the file alone, because `handlePair`'s resume
    // branch ignores adoption for a file it already knows. That is a welcome
    // second line, and it is not the line this ticket is about.
    expect(paired.clientKinds.filter((kind) => kind === 'file.pair')).toHaveLength(1);
    expect(paired.clientKinds).toContain('session.reconnect');
  });

  it('will not pair on an adoption the person was never shown', async () => {
    // The panel hides the adoption question the moment there is a token to
    // return with, because a return cannot rebuild anything. Whether the return
    // is ON is Crystal's answer, not the panel's guess — so when Crystal says no
    // to a client whose question was hidden, `adopt` is a radio default nobody
    // saw, and `file.pair` acts on it. Nothing may be sent until it is answered.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });
    // Crystal lets the pairing go while the plugin is closed, so the answer to
    // the ask is now `false`.
    const before = paired.pages().map((page) => ({ id: page.id, children: page.children.map((node) => node.id) }));
    paired.unpair();

    await paired.reopen('document', false);

    expect(paired.clientKinds.filter((kind) => kind === 'file.pair')).toHaveLength(1);
    expect(paired.clientKinds).not.toContain('session.reconnect');
    // The question went back up, and the file was not touched.
    expect(paired.askedToChoose()).toBe(true);
    expect(paired.pages().map((page) => ({ id: page.id, children: page.children.map((node) => node.id) }))).toEqual(
      before,
    );
    expect(paired.statuses().join('\n')).toContain('Choose how the two should meet');
  });

  it('pairs normally when the person WAS asked and Crystal says this is not a return', async () => {
    // The other half of the same rule: an answer that was really given is acted
    // on, so a first pairing is not made to press Connect twice.
    paired = await pairFigma();
    paired.unpair();

    await paired.reopen('client', true);

    expect(paired.clientKinds.filter((kind) => kind === 'file.pair')).toHaveLength(2);
    expect(paired.askedToChoose()).toBe(false);
  });

  it('will not return without a code when figma will not say which file this is', async () => {
    // The ordinary artifact today. `figma.fileKey` needs `enablePrivatePluginApi`
    // and `figma.root.id` is `0:0` in every file, so this build has nothing that
    // identifies a file — and the honest answer is the code, not a shortcut
    // taken on a constant. The capability that would let Crystal offer to reopen
    // the file is the same one that would let it return; without it, neither.
    paired = await pairFigma({ fileKey: null });
    expect(paired.pairing()?.fileLink).toBeNull();

    await paired.reopen('client', true);

    expect(paired.clientKinds).not.toContain('session.reconnect');
    expect(paired.clientKinds.filter((kind) => kind === 'file.pair')).toHaveLength(2);
  });

  it('tells the person it is returning rather than pairing', async () => {
    paired = await pairFigma();

    await paired.reopen();

    expect(paired.statuses().join('\n')).toContain('Nothing is rebuilt.');
  });
});
