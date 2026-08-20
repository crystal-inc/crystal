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

  it('tells the person it is returning rather than pairing', async () => {
    paired = await pairFigma();

    await paired.reopen();

    expect(paired.statuses().join('\n')).toContain('Nothing is rebuilt.');
  });
});
