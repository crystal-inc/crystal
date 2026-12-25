import { describe, expect, it } from 'vitest';
import { probe } from '../src/probe';
import { derive, withIdPrefix } from '../src/derive';
import { emitCrystal } from '../src/emit';
import { designTree } from '../src/designTree';
import { designState } from '../src/design';
import { check } from '../src/check';
import { bindDesign, connectBrief, matchDesign } from '../src/connect';
import { rebuild, render, SOURCES } from './_program';
import { withToken } from './_designEdits';

/**
 * A design that exists before the code connected to it: its own ids
 * (`design-…`), shaped like the program a developer will write.
 */
async function designFirst() {
  const map = await probe(SOURCES, rebuild());
  const derived = derive(map, SOURCES);
  const text = emitCrystal(withIdPrefix(derived, 'design-'), {
    title: 'Pricing',
    viewport: map.baseline.viewport,
  });
  return { map, derived, text };
}

describe('connect project (design first)', () => {
  it('finds every design layer in a program that shows it, and binds the design as it is', async () => {
    const { map, derived, text } = await designFirst();
    const tree = designTree(text);
    const frame = render(SOURCES);
    expect(matchDesign(tree, frame).unmet).toEqual([]);

    const contract = bindDesign(
      tree,
      derived,
      frame,
      map.baseline.viewport,
      null,
    );
    // the designer's ids and token names are the contract's
    expect(
      Object.keys(contract.nodes).every((id) => id.startsWith('design-')),
    ).toBe(true);
    expect(contract.tokens.map((t) => t.path)).toContain('color.accent');
    expect(contract.bindings.some((b) => b.token === 'color.accent')).toBe(
      true,
    );
    // and it starts agreed
    expect(
      check(contract, designState(text, contract), frame, SOURCES).violations,
    ).toEqual([]);
  });

  it('holds a bound attribute to its token, not to the value stored beside the binding', async () => {
    const { text } = await designFirst();
    const radius = designTree(text).tokens.get('size.radius');
    expect(radius).toBeDefined();
    // the token moved; the layers still store the old radius next to their binding
    const moved = withToken(text, 'size.radius', '20px');
    expect(moved).toMatch(/radius=\{14\}/);
    const tree = designTree(moved);
    const bound = tree.layers.filter((l) => l.tokens.radius === 'size.radius');
    expect(bound.length).toBeGreaterThan(0);
    expect(bound.every((l) => l.radius === 20)).toBe(true);
  });

  it('knows what a constant decides on a layer the design does not have', async () => {
    const { map, derived, text } = await designFirst();
    const tree = designTree(text);
    // the second button and its label are not in the design
    const at = tree.layers.map((l) => l.fill).lastIndexOf('#5b3df5');
    expect(tree.layers[at + 1]?.text).toBe('Choose plan');
    const contract = bindDesign(
      {
        ...tree,
        layers: tree.layers.filter((_, i) => i !== at && i !== at + 1),
      },
      derived,
      render(SOURCES),
      map.baseline.viewport,
      null,
    );
    const bound = contract.bindings.find((b) => b.literal.raw === '#5b3df5');
    expect(bound?.literal.alsoDecides).toHaveLength(1);
  });

  it('reports what the program does not show yet, and asks for exactly that', async () => {
    const { text } = await designFirst();
    const wanted = designTree(withToken(text, 'color.accent', '#e8590c'));
    const match = matchDesign(wanted, render(SOURCES));
    expect(match.unmet.length).toBeGreaterThan(0);
    expect(
      match.unmet.every((u) => u.design === '#e8590c' && u.code === '#5b3df5'),
    ).toBe(true);
    const brief = connectBrief(wanted, 'React + Vite', match);
    expect(brief).toContain('Fix exactly these');
    expect(brief).toContain('#e8590c');

    // the next round of code shows it: nothing is left
    const fixed = new Map(SOURCES);
    for (const [f, t] of fixed)
      fixed.set(f, t.replaceAll('#5b3df5', '#e8590c'));
    expect(matchDesign(wanted, render(fixed)).unmet).toEqual([]);
  });
});
