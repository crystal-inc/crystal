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
import { radialGradient } from '@crystal/universal-plugin';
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
const RADIAL_FILL = [
  radialGradient({
    stops: [
      { position: 0, color: '#ff0000' },
      { position: 1, color: '#0000ff' },
    ],
  }),
] as unknown as SyncPropertyValue;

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

    paired.draw(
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
    paired.draw(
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
   *
   * And now a THIRD reader, who is none of those people. The host's refusal
   * arrives as `Capability "node.radialGradientFill" is unavailable on host
   * "figma": …` — a sentence written for whoever maintains the capability
   * registry. It used to be concatenated straight onto both panels, which is
   * precisely what Community review means by using a developer error message to
   * communicate with an end user, and the person reading it had installed a
   * plugin without ever having heard of any of those words.
   *
   * So the audiences are split rather than one being chosen over the other:
   * this asserts what a designer is shown, that it carries none of the
   * developer's vocabulary, AND that the developer's vocabulary survives
   * somewhere they can still reach it. Dropping the detail would have passed
   * the first two on its own, which is why the third assertion is here.
   */
  it('names the element in a designer’s words, and keeps the host’s own words for a developer', async () => {
    const warnings: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...parts: unknown[]) => {
      warnings.push(parts.map((part) => String(part)).join(' '));
    });

    try {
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
      // WHICH element, not only why. A create's key is a temporary ref that
      // exists nowhere a designer can look, so a refusal that carried only the
      // key would answer the one question they do not have and none of the one
      // they do.
      expect(refusals[0]?.name).toBe('Sunset');

      // ...and the plugin's panel, which is what is in front of them in figma.
      const panel = paired.statuses().join('\n');
      expect(panel).toContain('Sunset');

      // Neither surface carries the registry's vocabulary. Asserted FIRST,
      // because this is the criterion — an exact-value check below would also
      // catch today's leak, but it would report it as a string mismatch rather
      // than as "a capability id is on a designer's screen", and the panel is
      // the surface that actually reaches a stranger. Asserted as the SHAPES
      // that leak rather than as one example string, so a different capability
      // refusing tomorrow is caught by the same test.
      for (const [surface, where] of [
        [panel, 'the plugin panel'],
        [refusals[0]?.detail ?? '', "Crystal's pairing list"],
      ] as const) {
        expect(surface, where).not.toMatch(/radialGradientFill/);
        expect(surface, where).not.toMatch(/Capability "/);
        expect(surface, where).not.toMatch(/unavailable on host/);
        expect(surface, where).not.toMatch(/\bnode\.[a-zA-Z]/);
      }
      expect(refusals[0]?.detail).toBe('the change was not accepted');
      // And it names no file, because both panels render it and only one of
      // their readers is looking at the file it would be naming.
      expect(refusals[0]?.detail).not.toMatch(/\bfile\b/);

      // WHERE, in the voice of the surface reading it. This is the assertion
      // that pins the CALL SITE rather than the wording function: a voice is an
      // argument, so passing the wrong one compiles, ships, and is silent — the
      // plugin would calmly report its own refusals as having happened
      // somewhere else. `losses.test.ts` pins the two sentences; this pins
      // which of them each surface actually asks for.
      expect(panel).toContain('Could not be applied in this file: Sunset');
      expect(panel).not.toContain('paired file');


      // Dropped nowhere: the host's own words are in the developer channel,
      // where somebody debugging this plugin is already looking.
      expect(warnings.join('\n')).toMatch(/radialGradientFill/);
    } finally {
      warn.mockRestore();
    }
  });

  /**
   * A deletion still carries its detach when the frame has to be retried.
   *
   * Deleting a component detaches every instance of it first, so the design a
   * designer can see stays on the canvas instead of pointing at a component that
   * is gone. That detach is a DIRECT host call rather than a staged operation,
   * which means a failed attempt does not put it back — the retry has to cope
   * with a node it has already detached rather than ask for it twice.
   *
   * The guard that copes with it is not itself pinned here: the session re-derives
   * the deletion on its next pass, so removing the guard still converges. It is
   * kept because the alternative is a refusal round-trip for nothing.
   */
  it('still deletes a component, and detaches its instance, through the retry', async () => {
    paired = await pairFigma({
      figmaSeed: (fake) => {
        // A component lives inside a SET on both sides — a lone one is cut, and
        // rightly, so the fixture is the shape a real design system has.
        const set = fake.makeNode('COMPONENT_SET');
        set.name = 'Button';
        fake.page.appendChild(set);
        const variant = fake.makeNode('COMPONENT');
        variant.name = 'Size=Large';
        variant.variantProperties = { Size: 'Large' };
        set.appendChild!(variant);
        const instance = variant.createInstance!();
        instance.name = 'Button instance';
        fake.page.appendChild(instance);
      },
    });

    const component = paired.document.nodes().find((node) => node.properties.name === 'Button');
    expect(component, 'the component set should have been adopted into Crystal').toBeDefined();

    // A poisoned element rides in the same frame as the deletion, forcing the
    // retry — which is exactly the case that used to detach twice.
    paired.draw(
      documentNode('doc-gradient', {
        kind: 'rect',
        index: 5,
        properties: { name: 'Sunset', x: 0, y: 0, fills: RADIAL_FILL },
      }),
    );
    paired.document.remove(component!.id);
    await paired.settle();

    expect(paired.named('Button')).toBeUndefined();
    // The design a designer can see stays on the canvas, as a plain frame.
    expect(paired.named('Button instance')?.type).toBe('FRAME');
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
