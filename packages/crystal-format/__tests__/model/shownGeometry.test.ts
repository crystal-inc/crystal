import { describe, expect, it } from 'vitest';
import { diff } from '../../src/diff/diff';
import { merge3 } from '../../src/diff/merge3';
import { documentEquals, withNode } from '../../src/model/document';
import {
  restoreShownGeometry,
  shownGeometry,
  withShownGeometry,
} from '../../src/model/shownGeometry';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

function doc(body: string): CrystalDocument {
  const result = parse(
    `<Crystal version="1"><Page id="p" name="P">${body}</Page></Crystal>`,
    { mode: 'strict' },
  );
  expect(result.diagnostics).toEqual([]);
  return result.doc;
}

/** A hug column card whose stored boxes are what an author first wrote, not what layout made. */
const CARD = `<Frame id="hero" name="A Hero" x={0} y={0} w={1440} h={900}>
  <Frame id="card" name="Card" x={0} y={0} w={360} h={100} layout="column" gap={12} padding={24} sizeH="hug">
    <Text id="t1" name="Title" x={0} y={0} w={100} h={100}>Pricing</Text>
    <Text id="t2" name="Body" x={0} y={0} w={100} h={100}>Plans for every team size</Text>
  </Frame>
  <Rect id="badge" name="Badge" x={40} y={30} w={120} h={40} />
</Frame>`;

/** What auto layout and text measurement resolve for CARD. */
const RESOLVED = new Map([
  ['hero', { x: 0, y: 0, width: 1440, height: 900 }],
  ['card', { x: 0, y: 0, width: 271.2234, height: 98 }],
  ['t1', { x: 24, y: 24, width: 81.4297, height: 19 }],
  ['t2', { x: 24, y: 55, width: 223.2234, height: 19 }],
  ['badge', { x: 40, y: 30, width: 120, height: 40 }],
]);

const attrsOf = (d: CrystalDocument, id: string) => d.nodes.get(id)!.attrs;

/** The agent's text for the shown document, parsed back as an edit would. */
function echo(shownDoc: CrystalDocument): CrystalDocument {
  const result = parse(print(shownDoc), { mode: 'strict' });
  expect(result.diagnostics).toEqual([]);
  return result.doc;
}

describe('shownGeometry', () => {
  it('shows the resolved box only where it differs from the stored one, in hundredths', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    expect([...shown.keys()].sort()).toEqual(['card', 't1', 't2']);
    expect(shown.get('card')).toEqual({ w: 271.22, h: 98 });
    expect(shown.get('t1')).toEqual({ x: 24, y: 24, w: 81.43, h: 19 });
    expect(shown.get('t2')).toEqual({ x: 24, y: 55, w: 223.22, h: 19 });
  });

  it('limits itself to the ids asked for', () => {
    const shown = shownGeometry(doc(CARD), RESOLVED, ['t1', 'badge']);
    expect([...shown.keys()]).toEqual(['t1']);
  });

  it('prints the shown values as x y w h', () => {
    const d = doc(CARD);
    const shown = withShownGeometry(d, shownGeometry(d, RESOLVED));
    expect(attrsOf(shown, 't1')).toMatchObject({
      x: 24,
      y: 24,
      w: 81.43,
      h: 19,
    });
    expect(attrsOf(shown, 'card')).toMatchObject({ x: 0, y: 0, w: 271.22 });
    // Nothing else of the node changes, and an unshown node is the same object.
    expect(attrsOf(shown, 'card').sizeH).toBe('hug');
    expect(shown.nodes.get('badge')).toBe(d.nodes.get('badge'));
  });
});

describe('restoreShownGeometry', () => {
  it('reads an unchanged echo of the shown geometry as no change', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const restored = restoreShownGeometry(
      d,
      echo(withShownGeometry(d, shown)),
      shown,
    );
    expect(documentEquals(restored, d)).toBe(true);
    expect(diff(d, restored)).toEqual([]);
  });

  it('never stores a layout-flow position or turns hug into a fixed size on an echo', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    // The agent echoes the card while changing its title's copy.
    const edited = echo(withShownGeometry(d, shown));
    const t1 = edited.nodes.get('t1')!;
    const candidate = withNode(
      edited,
      {
        ...t1,
        attrs: { ...t1.attrs, name: 'Heading' },
      },
      0,
    );
    const patch = diff(d, restoreShownGeometry(d, candidate, shown));
    expect(patch).toEqual([
      { op: 'set', id: 't1', attrs: { name: 'Heading' }, unset: [] },
    ]);
  });

  it('keeps a value the agent changed', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const echoed = echo(withShownGeometry(d, shown));
    const t2 = echoed.nodes.get('t2')!;
    const candidate = withNode(echoed, {
      ...t2,
      attrs: { ...t2.attrs, w: 300 },
    });
    expect(
      attrsOf(restoreShownGeometry(d, candidate, shown), 't2'),
    ).toMatchObject({ w: 300, x: 0, y: 0, h: 100 });
  });

  it('pins a flow child where it was shown when it becomes absolute', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const t1 = d.nodes.get('t1')!;
    // A `set` writes only `absolute`: x / y stay as stored in the candidate.
    const candidate = withNode(d, {
      ...t1,
      attrs: { ...t1.attrs, absolute: true },
    });
    expect(
      attrsOf(restoreShownGeometry(d, candidate, shown), 't1'),
    ).toMatchObject({ absolute: true, x: 24, y: 24, w: 81.43, h: 19 });
  });

  it('keeps the shown size when sizing becomes fixed', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const card = d.nodes.get('card')!;
    const candidate = withNode(d, {
      ...card,
      attrs: { ...card.attrs, wSizing: 'fixed', hSizing: 'fixed' },
    });
    expect(
      attrsOf(restoreShownGeometry(d, candidate, shown), 'card'),
    ).toMatchObject({ w: 271.22, h: 98, x: 0, y: 0 });
  });

  it('keeps laid-out children out of storage when their parent only turns from column to row', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const card = d.nodes.get('card')!;
    const candidate = withNode(
      d,
      { ...card, attrs: { ...card.attrs, layout: 'row' } },
      0,
    );
    const patch = diff(d, restoreShownGeometry(d, candidate, shown));
    expect(patch).toEqual([
      { op: 'set', id: 'card', attrs: { layout: 'row' }, unset: [] },
    ]);
  });

  it('leaves a node that moved to another parent as the agent wrote it', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const t1 = d.nodes.get('t1')!;
    const candidate = withNode(d, {
      ...t1,
      parentId: 'hero',
      attrs: { ...t1.attrs, x: 24, y: 24 },
    });
    expect(
      attrsOf(restoreShownGeometry(d, candidate, shown), 't1'),
    ).toMatchObject({ x: 24, y: 24 });
  });

  it('lets a concurrent move stand: merged over the live document an echo changes nothing', () => {
    const d = doc(CARD);
    const shown = shownGeometry(d, RESOLVED);
    const badge = d.nodes.get('badge')!;
    const live = withNode(d, {
      ...badge,
      attrs: { ...badge.attrs, x: 600, y: 400 },
    });
    const restored = restoreShownGeometry(
      d,
      echo(withShownGeometry(d, shown)),
      shown,
    );
    const merged = merge3(d, restored, live, { sameAttr: 'ours' });
    expect(merged.patch).toEqual([]);
    expect(merged.conflicts).toEqual([]);
  });
});
