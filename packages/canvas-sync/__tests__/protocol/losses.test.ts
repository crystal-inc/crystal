/**
 * How a pairing's losses are said, once, to both surfaces.
 *
 * The rule under test is not cosmetic. A refused value on a real page is not an
 * exception — a document built from one styled component refuses the same value
 * on every instance of it, so it is a hundred identical exceptions — and a line
 * each would bury the pairing's own status and hide the one genuinely unusual
 * loss.
 *
 * The fixture below said `PASS_THROUGH` until CRY-168, when figma's default
 * container blend stopped being refused at all (it reads as `normal`, matching the
 * `.fig` importer). A fixture naming a value that is no longer refused documents
 * behaviour the code no longer has, so it names one that still is.
 */

import { describe, expect, it } from 'vitest';
import {
  describeCut,
  describePageRejection,
  describeUnreadableGroup,
  groupUnreadableValues,
  UNREADABLE_NAMES_SHOWN,
  type RejectedNode,
  type UnreadableValue,
} from '../../src/protocol';
import { SYNC_PAGE_KIND } from '../../src/reconcile';

const refusal = (nodeKey: string, name: string, over: Partial<UnreadableValue> = {}): UnreadableValue => ({
  nodeKey,
  kind: 'FRAME',
  name,
  property: 'blendMode',
  detail: 'figma blend mode "LINEAR_BURN" has no neutral reading',
  ...over,
});

describe('groupUnreadableValues', () => {
  it('says one loss once, however many elements had it', () => {
    const groups = groupUnreadableValues([
      refusal('f1', 'Frame 1'),
      refusal('f2', 'Frame 2'),
      refusal('f3', 'Frame 3'),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.names).toEqual(['Frame 1', 'Frame 2', 'Frame 3']);
  });

  it('keeps two reasons for one property apart', () => {
    // A sentence that merged these would attach one reason to elements it is
    // not true of — the same silent inaccuracy this channel exists to prevent.
    const groups = groupUnreadableValues([
      refusal('r1', 'Sweep', { property: 'fills', detail: 'cannot read figma paint type: GRADIENT_ANGULAR' }),
      refusal('t1', 'Label', { property: 'fills', detail: 'fills vary across this node' }),
    ]);

    expect(groups.map((group) => group.names)).toEqual([['Sweep'], ['Label']]);
  });

  it('falls back to the element key when the element has no name', () => {
    expect(groupUnreadableValues([refusal('f1', '')])[0]?.names).toEqual(['f1']);
  });
});

describe('describeUnreadableGroup', () => {
  it('says the element crossed, which is the whole distinction', () => {
    const [group] = groupUnreadableValues([refusal('f1', 'Frame 1')]);

    const sentence = describeUnreadableGroup(group!);
    expect(sentence).toBe(
      'Carried without blendMode: Frame 1 — figma blend mode "LINEAR_BURN" has no neutral reading',
    );
    // "not carried" would send a designer looking for elements that are there.
    expect(sentence).not.toContain('Not carried');
  });

  it('names a few elements and counts the rest, rather than listing a page', () => {
    const many = Array.from({ length: 50 }, (_, at) => refusal(`f${at}`, `Frame ${at}`));
    const [group] = groupUnreadableValues(many);

    const sentence = describeUnreadableGroup(group!);
    expect(sentence).toContain('Frame 0, Frame 1, Frame 2 and 47 more');
    expect(UNREADABLE_NAMES_SHOWN).toBe(3);
  });

  it('counts nothing when every element fits', () => {
    const [group] = groupUnreadableValues([refusal('f1', 'Frame 1'), refusal('f2', 'Frame 2')]);

    expect(describeUnreadableGroup(group!)).toContain('Frame 1, Frame 2 —');
    expect(describeUnreadableGroup(group!)).not.toContain('more');
  });
});

describe('one cut, one rendering, whether it is a page or an element', () => {
  const cut = (over: Partial<RejectedNode> = {}): RejectedNode => ({
    nodeKey: 'sk-1',
    name: 'Hero',
    kind: 'rect',
    reason: 'UnsupportedNodeKind',
    detail: 'node.create.polygon is not a capability this build carries',
    ...over,
  });

  it('names an element by its kind, and a page by nothing but its name', () => {
    expect(describeCut(cut())).toBe(
      'Not carried: Hero (rect) — node.create.polygon is not a capability this build carries',
    );
    expect(
      describeCut(cut({ kind: SYNC_PAGE_KIND, name: 'Explorations', detail: 'no room' })),
    ).toBe('Page not carried: Explorations — no room');
  });

  it('falls back to the key when the thing has no name to show', () => {
    expect(describeCut(cut({ name: '' }))).toContain('sk-1');
  });

  it('spells the page kind the way the reconciler does', () => {
    // `losses.ts` restates the word rather than importing the reconciler, so
    // this is what stops one moving without the other — the whole cut list is
    // rendered by kind, and a mismatch would print every page cut as an element.
    expect(describeCut(cut({ kind: SYNC_PAGE_KIND, name: 'X', detail: 'y' }))).toContain('Page not carried');
  });
});

describe('a page that did not cross reads as one sentence', () => {
  it('says the page limit and the refusal differently, and carries the host words either way', () => {
    expect(
      describePageRejection({
        pageKey: 'sk-4',
        name: 'Explorations',
        reason: 'PageLimitReached',
        detail: 'Cannot create a page: this file is on the Starter plan',
      }),
    ).toBe(
      'Page not carried: Explorations — the paired file cannot hold another page. ' +
        'Cannot create a page: this file is on the Starter plan',
    );

    expect(
      describePageRejection({ pageKey: 'sk-5', name: 'Scratch', reason: 'WriteRefused', detail: 'the page is locked' }),
    ).toBe('Page not carried: Scratch — the paired file refused to make it. the page is locked');
  });

  it('falls back to the key when the page has no name to show', () => {
    expect(describePageRejection({ pageKey: 'sk-6', name: '', reason: 'WriteRefused', detail: 'no' })).toContain('sk-6');
  });
});
