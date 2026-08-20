/// <reference types="@figma/plugin-typings" />

/**
 * A gesture carried while it HAPPENS, driven through the real figma client, the
 * real SDK adapter and the real session.
 *
 * Every other suite in this package stops at a fake client: it can prove Crystal
 * asked for something, never that anything landed. Two of this ticket's claims
 * are only about what lands over there — that a drag moves the element in figma
 * while the pointer is still down, and that the ticks leave figma's undo history
 * alone until exactly one commit at the end — so they are asserted here or they
 * are not asserted at all.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeFigma } from '@crystal/universal-plugin/testing/figma';
import { pairFigma, propertyChange, type PairedFigma } from './_pairedFigma';
import { documentNode } from '../session/_fakeDocument';

describe('a gesture in figma, carried into Crystal while the pointer is down', () => {
  let paired: PairedFigma | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    paired?.dispose();
    paired = undefined;
    vi.useRealTimers();
  });

  const seedOne = (fake: FakeFigma): void => {
    const rectangle = fake.makeNode('RECTANGLE');
    rectangle.name = 'Hero';
    rectangle.x = 0;
    rectangle.y = 0;
    fake.page.appendChild(rectangle);
  };

  /** Where Crystal's document holds the element, by the name a designer reads. */
  const inCrystal = (name: string): { x?: unknown; y?: unknown } => {
    const node = paired!.document.nodes().find((candidate) => candidate.properties.name === name);
    if (node === undefined) throw new Error(`Crystal has no node called "${name}"`);
    return node.properties;
  };

  it('moves the element in Crystal before the pointer comes up', async () => {
    paired = await pairFigma({ figmaSeed: seedOne });
    const hero = paired.named('Hero')!;

    // Ten frames of a held pointer. The element is nowhere near where it started
    // and nobody has let go.
    for (let frame = 1; frame <= 10; frame += 1) {
      await paired.dragInFigma(hero, frame * 40, frame * 20);
    }

    // The claim, before the drop: Crystal has followed. Not to the last frame
    // necessarily — the stream is carried at a rate — but demonstrably past the
    // start, which is the difference between following and jumping.
    expect(inCrystal('Hero').x).toBeGreaterThan(0);

    await paired.dropInFigma();
    expect(inCrystal('Hero')).toMatchObject({ x: 400, y: 200 });
  });

  it('applies the ticks as previews and commits the gesture exactly once', async () => {
    paired = await pairFigma({ figmaSeed: seedOne });
    const hero = paired.named('Hero')!;
    const before = paired.document.commits.length;

    for (let frame = 1; frame <= 10; frame += 1) {
      await paired.dragInFigma(hero, frame * 40, frame * 20);
    }
    const during = paired.document.commits.slice(before);
    // Everything that landed while the pointer was down is a preview.
    expect(during.length).toBeGreaterThan(0);
    expect(during.every((commit) => commit.phase === 'live')).toBe(true);

    await paired.dropInFigma();
    const settled = paired.document.commits.slice(before).filter((commit) => commit.phase === 'settle');
    // ONE settle for one gesture, however many ticks preceded it.
    expect(settled).toHaveLength(1);
  });

  it('goes quiet the moment the hand stops', async () => {
    paired = await pairFigma({ figmaSeed: seedOne });
    const hero = paired.named('Hero')!;

    for (let frame = 1; frame <= 6; frame += 1) {
      await paired.dragInFigma(hero, frame * 25, 0);
    }
    await paired.dropInFigma();

    // Nothing has touched either document since the drop. Whatever they are
    // doing now they are doing to each other — so nothing is what they must do.
    const frames = paired.sent.length;
    const commits = paired.document.commits.length;
    await paired.settle();
    await paired.settle();

    expect(paired.sent.length).toBe(frames);
    expect(paired.document.commits.length).toBe(commits);
  });

  it('does not take its own preview back as news', async () => {
    paired = await pairFigma({ figmaSeed: seedOne });
    const hero = paired.named('Hero')!;

    for (let frame = 1; frame <= 8; frame += 1) {
      await paired.dragInFigma(hero, frame * 30, frame * 30);
      // Figma announces the plugin's OWN writes indistinguishably from the
      // user's hand, and during a stream that is the load that turns a small
      // echo leak into an oscillation. Announced explicitly rather than left to
      // the fake, because that is the platform's actual behaviour.
      paired.announce([propertyChange(hero, ['x', 'y'])]);
    }
    await paired.dropInFigma();

    expect(paired.named('Hero')).toMatchObject({ x: 240, y: 240 });
    expect(inCrystal('Hero')).toMatchObject({ x: 240, y: 240 });
  });
});

describe('a gesture in Crystal, carried into figma while the pointer is down', () => {
  let paired: PairedFigma | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    paired?.dispose();
    paired = undefined;
    vi.useRealTimers();
  });

  const seed = [documentNode('doc-1', { properties: { name: 'Badge', x: 0, y: 0 } })];

  it('leaves figma no undo entry while the hand is moving, and exactly one when it stops', async () => {
    paired = await pairFigma({ adopt: 'document', documentSeed: seed });
    expect(paired.named('Badge')).toBeDefined();
    // Whatever the pairing itself committed is not this gesture's business.
    const before = paired.undoCommits();

    // Three ticks of a Crystal drag. `pump` past the live interval so the tick
    // fires, but the document never says the hand stopped.
    for (let frame = 1; frame <= 3; frame += 1) {
      paired.document.drag('doc-1', { x: frame * 50, y: frame * 10 });
      await paired.pump(600);
    }

    // The element has followed in figma…
    expect(paired.named('Badge')?.x).toBeGreaterThan(0);
    // …and figma's undo history has not moved. This is the criterion, and it is
    // free rather than clever: figma does not commit a plugin's changes unless
    // it is asked to.
    expect(paired.undoCommits()).toBe(before);

    // The pointer comes up.
    paired.document.endDrag();
    await paired.settle();

    expect(paired.named('Badge')).toMatchObject({ x: 150, y: 30 });
    // ONE press of undo takes the whole movement back, not one per tick.
    expect(paired.undoCommits()).toBe(before + 1);
  });

  it('commits what arrived when the connection dies mid-gesture', async () => {
    paired = await pairFigma({ adopt: 'document', documentSeed: seed });
    const before = paired.undoCommits();

    paired.document.drag('doc-1', { x: 90, y: 90 });
    await paired.pump(600);
    expect(paired.undoCommits()).toBe(before);

    // The socket goes away with the gesture still in flight. Nothing will ever
    // settle it, and what arrived is in the person's file either way — so the
    // only question is whether they can take it back.
    paired.figma.ui.send({ type: 'ui.disconnected', reason: 'closed' });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(paired.undoCommits()).toBe(before + 1);
  });
});
