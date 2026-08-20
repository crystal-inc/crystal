/// <reference types="@figma/plugin-typings" />

/**
 * Crystal → figma, against the real figma adapter.
 *
 * The direction that had no test at all. Every other suite in this feature
 * asserts that Crystal ASKED for something; none of them ever watched a figma
 * document to see whether anything arrived, because none of them had a figma
 * document to watch. See `_pairedFigma.ts` for what is real here and what is not.
 *
 * A move, a create and a delete each get their own case, because they fail
 * independently: the write path resolves a create's parent, a delete's subtree
 * and an update's target through three different routes.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { radialGradient } from '@glaze/universal-plugin';
import { pairFigma, propertyChange, type PairedFigma } from './_pairedFigma';
import { documentNode } from '../session/_fakeDocument';
import type { SyncPropertyValue } from '../../src/properties';

let paired: PairedFigma | undefined;

/**
 * A fill figma can READ into the neutral model and cannot WRITE back.
 *
 * Built by the SDK's own constructor rather than written out here, so it is the
 * value figma's `convertPaintToNeutral` genuinely produces from a
 * `GRADIENT_RADIAL` paint rather than one this test invented. Writing it back is
 * refused — `node.radialGradientFill` is unavailable on figma, because the
 * gradient transform has no mapping yet — so an ordinary figma page with one
 * radial gradient on it puts a value into Crystal that Crystal cannot hand back.
 */
const RADIAL_FILL = [radialGradient({ stops: [{ position: 0, color: '#ff0000' }, { position: 1, color: '#0000ff' }] })] as unknown as SyncPropertyValue;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  paired?.dispose();
  paired = undefined;
  vi.useRealTimers();
});

describe('an edit made in Crystal reaches figma', () => {
  it('moves the rectangle in figma when it moves in Crystal', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });

    const hero = paired.document.nodes().find((node) => node.properties.name === 'Hero');
    expect(hero, 'the pairing should have adopted figma’s rectangle into Crystal').toBeDefined();

    paired.document.edit(hero!.id, { x: 240, y: 120 });
    await paired.settle();

    expect(paired.named('Hero')?.x).toBe(240);
    expect(paired.named('Hero')?.y).toBe(120);
  });

  it('draws in figma what a person draws in Crystal', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });

    paired.document.add(
      documentNode('doc-new', { kind: 'ellipse', index: 1, properties: { name: 'Badge', x: 40, y: 60 } }),
    );
    await paired.settle();

    const badge = paired.named('Badge');
    expect(badge?.type).toBe('ELLIPSE');
    expect(badge?.x).toBe(40);
    expect(badge?.y).toBe(60);
  });

  it('removes from figma what a person deletes in Crystal', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        for (const name of ['Hero', 'Footer']) {
          const rect = fake.makeNode('RECTANGLE');
          rect.name = name;
          fake.page.appendChild(rect);
        }
      },
    });

    const footer = paired.document.nodes().find((node) => node.properties.name === 'Footer');
    expect(footer).toBeDefined();

    paired.document.remove(footer!.id);
    await paired.settle();

    expect(paired.named('Footer')).toBeUndefined();
    expect(paired.named('Hero')).toBeDefined();
  });

  /**
   * The bug this ticket is about, reduced to its smallest form.
   *
   * One element carrying a value the far side cannot write used to refuse the
   * WHOLE frame, so a rectangle with nothing wrong with it never moved — and
   * because Crystal re-derives an outstanding operation on every pass, the same
   * poisoned frame came round again for as long as the pairing lived. That is
   * how a direction ends up dead rather than merely lossy.
   */
  it('still moves the rectangle when another element carries a value figma cannot write', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });

    const hero = paired.document.nodes().find((node) => node.properties.name === 'Hero');
    // A second element arrives in Crystal wearing the unwritable fill, in the
    // same frame as the move — which is what a person editing a real page does.
    paired.document.add(
      documentNode('doc-gradient', {
        kind: 'rect',
        index: 1,
        properties: { name: 'Sunset', x: 0, y: 0, fills: RADIAL_FILL },
      }),
    );
    paired.document.edit(hero!.id, { x: 240 });
    await paired.settle();

    expect(paired.named('Hero')?.x).toBe(240);
  });

  /**
   * ...and the element that could not cross says why, rather than disappearing.
   *
   * Both surfaces, because they are read by different people at different
   * moments: Crystal's pairing list is what a designer looks at, and the
   * plugin's own panel is what is in front of them while they are in figma.
   */
  it('names the element and the host’s own reason when a value cannot be written', async () => {
    paired = await pairFigma({
      adopt: 'document',
      documentSeed: [
        documentNode('doc-gradient', {
          kind: 'rect',
          properties: { name: 'Sunset', x: 0, y: 0, fills: RADIAL_FILL },
        }),
      ],
    });

    // Crystal's own pairing list — the surface a designer paired from.
    const refusals = paired.pairing()?.writeRefusals ?? [];
    expect(refusals.map((entry) => entry.reason)).toContain('WriteRefused');
    expect(refusals[0]?.detail).toMatch(/radialGradientFill/);
    // ...and the plugin's panel, which is what is in front of them in figma.
    expect(paired.statuses().join('\n')).toMatch(/radialGradientFill/);
  });

  it('does not send back as news a change it just wrote into figma', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        const rect = fake.makeNode('RECTANGLE');
        rect.name = 'Hero';
        fake.page.appendChild(rect);
      },
    });

    const hero = paired.document.nodes().find((node) => node.properties.name === 'Hero');
    paired.document.edit(hero!.id, { x: 240 });
    await paired.settle();

    const written = paired.named('Hero')!;
    // The echo is only an echo if the write happened; without this the case
    // passes just as well on a write path that does nothing at all.
    expect(written.x).toBe(240);
    const before = paired.document.node(hero!.id)?.properties.x;
    const commits = paired.document.commits.length;

    // figma announces our own write exactly as it announces the user's hand.
    paired.announce([propertyChange(written, ['x'])]);
    await paired.settle();

    expect(paired.document.commits.length).toBe(commits);
    expect(paired.document.node(hero!.id)?.properties.x).toBe(before);
  });
});
