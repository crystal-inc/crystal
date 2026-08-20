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
    // And Crystal's own half of it: the reconnect was answered by the QUESTION,
    // and the pairing frame arrived only after the press.
    const returning = paired.sent.findIndex((frame) => frame.kind === 'session.returning');
    expect(returning).toBeGreaterThanOrEqual(0);
    expect(paired.sent.slice(returning).map((frame) => frame.kind)).toContain('file.paired');
    expect(paired!.pairing()).toMatchObject({ mappedNodes: carried, connected: true });
  });

  it('binds nothing while the press is still waiting', async () => {
    // THE criterion, through the real client: a stored token, a qualifying
    // pairing, and nobody answering. What the plugin gets is the question and
    // nothing else — no pairing frame, and no write in either direction.
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });
    const before = paired.sent.length;

    await paired.reopen('client', false, 'hold');

    const answered = paired.sent.slice(before).map((frame) => frame.kind);
    expect(answered).toContain('session.returning');
    expect(answered).not.toContain('file.paired');
    expect(paired.session.returnRequests()).toHaveLength(1);
    // The panel says what it is waiting for rather than reporting a success.
    expect(paired.statuses().join('\n')).toContain('Waiting for somebody in Crystal');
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

  it('returns on a Community build, which figma will not tell which file it is in', async () => {
    // THE ticket, end to end through the real client. Figma hands a plugin
    // `figma.fileKey` only under `enablePrivatePluginApi`, which the Community
    // artifact deliberately does not ask for — so this build has nothing that
    // identifies a file, `figma.root.id` being `0:0` in all of them. The old
    // gate required exactly that identity, which made the whole feature
    // unconditionally off on the only distribution it will ship to.
    //
    // A press needs no identity. So: no link, no code, one press, home.
    //
    // `privatePluginApi: false` is the whole artifact, not one absent value: the
    // build's constant goes false AND `figma.fileKey` becomes a property that
    // throws when touched. Figma documents nothing about what an ungranted read
    // does, so the fake models the branch that cannot be ruled out — which turns
    // "the Community build never touches it" into something this pairing
    // completing actually proves. Under the old unguarded read, it did not.
    paired = await pairFigma({ privatePluginApi: false });
    expect(paired.pairing()?.fileLink).toBeNull();

    await paired.reopen('client', false);

    // It RETURNED — the frame that cannot adopt — rather than pairing again.
    expect(paired.clientKinds).toContain('session.reconnect');
    expect(paired.clientKinds.filter((kind) => kind === 'file.pair')).toHaveLength(1);
    expect(paired.sent.map((frame) => frame.kind)).toContain('session.returning');
    expect(paired.pairing()).toMatchObject({ connected: true });
    // And the link is still absent, because the return did not invent one.
    expect(paired.pairing()?.fileLink).toBeNull();
  });

  it('puts the question back when somebody in Crystal declines the return', async () => {
    paired = await pairFigma();

    await paired.reopen('client', false, 'decline');

    expect(paired.session.returnRequests()).toEqual([]);
    // The adoption question comes back, because the ordinary route is the way
    // forward and that route needs an answer this side never gave.
    expect(paired.askedToChoose()).toBe(true);
    expect(paired.statuses().join('\n')).toContain('declined this return');
    // And it did NOT quietly pair instead. A `file.pair` here would be the
    // client acting on a radio default nobody was shown.
    expect(paired.clientKinds.filter((kind) => kind === 'file.pair')).toHaveLength(1);
  });

  it('tells the person it is asking rather than that it has returned', async () => {
    // Tense matters on this line. Until the press, nothing is bound — so a
    // status saying this file IS back would be reporting something that has not
    // happened and may not.
    paired = await pairFigma();

    await paired.reopen('client', false, 'hold');

    const said = paired.statuses().join('\n');
    expect(said).toContain('Asking Crystal to let this file back into the pairing');
    expect(said).toContain('nothing will be rebuilt');
  });
});
