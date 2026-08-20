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
  describeAdoptionChoice,
  describeAdoptionMode,
  describeAdoptionNeedsConsent,
  describeCut,
  describePageRejection,
  describeUnreadableGroup,
  describeWriteRefusal,
  groupUnreadableValues,
  UNREADABLE_NAMES_SHOWN,
  type RejectedNode,
  type UnreadableValue,
} from '../../src/protocol';
import { SYNC_PAGE_KIND, type AdoptionPlan } from '../../src/reconcile';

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

describe('a refused write names the file the reader is actually looking at', () => {
  const refused = (over: Partial<RejectedNode> = {}): RejectedNode => ({
    nodeKey: 'sk-9',
    name: 'Hero',
    kind: 'rect',
    reason: 'WriteRefused',
    detail: 'this shape cannot take a radial gradient',
    ...over,
  });

  it("says 'the paired file' on Crystal's panel, where the refusal happened elsewhere", () => {
    // Crystal sends the change and the client is the side that could not apply
    // it, so from here the refusal really did happen in the other file.
    expect(describeWriteRefusal(refused(), 'document')).toBe(
      'Could not be applied in the paired file: Hero — this shape cannot take a radial gradient',
    );
  });

  it("says 'this file' on the plugin's panel, where the refusal is its own", () => {
    // The line this replaces said "in the paired file" here too — a precise
    // sentence about a place, wrong on the surface whose own refusals it lists.
    expect(describeWriteRefusal(refused(), 'client')).toBe(
      'Could not be applied in this file: Hero — this shape cannot take a radial gradient',
    );
  });

  it('never tells the plugin its own refusal happened somewhere else', () => {
    // The specific failure, pinned on its own so a rewording cannot lose it
    // while both sentences above still read plausibly.
    expect(describeWriteRefusal(refused(), 'client')).not.toContain('paired file');
  });

  it('falls back to the key when the element has no name, in either voice', () => {
    for (const voice of ['document', 'client'] as const) {
      expect(describeWriteRefusal(refused({ name: '' }), voice)).toContain('sk-9');
    }
  });
});

describe('one cut, one rendering, whether it is a page or an element', () => {
  const cut = (over: Partial<RejectedNode> = {}): RejectedNode => ({
    nodeKey: 'sk-1',
    name: 'Hero',
    kind: 'rect',
    reason: 'UnsupportedNodeKind',
    // A sentence written for a designer by the side that refused — which is
    // what a `detail` is allowed to be. It used to be a registry capability
    // id, and these functions put it straight in front of a person.
    detail: 'this pairing has no way to carry it',
    ...over,
  });

  it('names an element by its kind, and a page by nothing but its name', () => {
    expect(describeCut(cut())).toBe('Not carried: Hero (rect) — this pairing has no way to carry it');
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
  it('says the page limit and the refusal differently, and carries the detail either way', () => {
    expect(
      describePageRejection(
        {
          pageKey: 'sk-4',
          name: 'Explorations',
          reason: 'PageLimitReached',
          // NOT the host's own words. The side that refused classified them into
          // the closed `reason` above and sent a sentence, because this text
          // lands on a designer's panel on both sides.
          detail: 'the change to the page list was not accepted',
        },
        'client',
      ),
    ).toBe(
      'Page not carried: Explorations — this file cannot hold another page. ' +
        'the change to the page list was not accepted',
    );

    expect(
      describePageRejection(
        { pageKey: 'sk-5', name: 'Scratch', reason: 'WriteRefused', detail: 'the page is locked' },
        'client',
      ),
    ).toBe('Page not carried: Scratch — this file refused to make it. the page is locked');
  });

  it('says it in the words of the surface reading it, like every sentence beside it', () => {
    // A page rejection is always the CLIENT's: Crystal asks for a page and the
    // client either makes it or cannot. So the two voices name the same file by
    // its two names, exactly as `describeWriteRefusal` does — one table, one
    // fact, stated once.
    const refusal = { pageKey: 'sk-7', name: 'Explorations', reason: 'PageLimitReached', detail: 'x' } as const;

    expect(describePageRejection(refusal, 'document')).toContain('the paired file cannot hold another page');
    expect(describePageRejection(refusal, 'client')).toContain('this file cannot hold another page');
  });

  it('never tells the plugin its own refusal happened somewhere else', () => {
    // The specific failure, pinned the same way its neighbour above is. The
    // plugin's own status line is the ONLY surface that renders this sentence,
    // and it used to open "the paired file" — a confident, precise sentence
    // about a place, wrong for the one person who reads it, about a refusal
    // that side had just produced itself.
    for (const reason of ['PageLimitReached', 'WriteRefused'] as const) {
      const said = describePageRejection({ pageKey: 'sk-8', name: 'Explorations', reason, detail: 'x' }, 'client');

      expect(said, reason).not.toContain('paired file');
    }
  });

  it('falls back to the key when the page has no name to show, in either voice', () => {
    for (const voice of ['document', 'client'] as const) {
      expect(
        describePageRejection({ pageKey: 'sk-6', name: '', reason: 'WriteRefused', detail: 'no' }, voice),
      ).toContain('sk-6');
    }
  });
});

/**
 * A mode only the far side can agree to, in each side's own words.
 *
 * Two surfaces render this — Crystal's panel and the plugin's status line — so
 * it is written once, here, for the same reason every other loss above is. And
 * the two voices are checked TOGETHER in each case, because the way to get this
 * wrong is to get it backwards: a sentence naming the wrong file as the one
 * being emptied would be read by the person about to press the button.
 */
describe('describeAdoptionChoice / describeAdoptionNeedsConsent', () => {
  const outcome = (over: Partial<AdoptionPlan['client']> = {}): AdoptionPlan['client'] => ({
    holds: 3,
    holdsPages: 1,
    arriving: 0,
    arrivingPages: 0,
    arrivingPageNames: [],
    removed: 0,
    removedPages: 0,
    overlapping: 0,
    unmeasured: 0,
    unreported: 0,
    ...over,
  });

  /** `document` adoption: Crystal is authoritative, so the client's file goes. */
  const rebuildTheClient: AdoptionPlan = {
    mode: 'document',
    document: outcome(),
    client: outcome({ holds: 2, removed: 2, removedPages: 1, arriving: 3, arrivingPages: 1 }),
  };

  it('marks the button as an ASK when only the other side can agree', () => {
    expect(describeAdoptionChoice('document', 'document', true)).toBe(
      'Ask — Rebuild the paired file from this document',
    );
    // And leaves it exactly as it was otherwise, because the label a person
    // reads for an ordinary choice must not move when an unrelated mode changes.
    expect(describeAdoptionChoice('document', 'document', false)).toBe('Rebuild the paired file from this document');
    expect(describeAdoptionChoice('merge', 'client', false)).toBe(describeAdoptionMode('merge', 'client'));
  });

  it('tells the side that pressed that nothing happened, and who was asked', () => {
    const said = describeAdoptionNeedsConsent(rebuildTheClient, 'document');
    expect(said).toContain('Not applied');
    expect(said).toContain('REMOVE 2 elements and 1 page from the paired file');
    expect(said).toContain('only somebody there can agree to it — they have been asked');
    expect(said).toContain('Nothing has been changed in either file.');
  });

  it('tells the side being asked what it would cost THEM, and what to do', () => {
    const said = describeAdoptionNeedsConsent(rebuildTheClient, 'client');
    // Its own file, named as its own — the same fact as above, and a different
    // sentence, because the two people are in different moments.
    expect(said).toContain('Rebuild this file from the Crystal document');
    expect(said).toContain('somebody in the Crystal document has asked for this');
    expect(said).toContain('would REMOVE 2 elements and 1 page here');
    expect(said).toContain('Choose it here if you agree.');
    // Never the other file's numbers. Getting this backwards would show a person
    // a loss that is not theirs on the screen where they agree to take it.
    expect(said).not.toContain('3 elements');
  });

  it('counts one element and one page in the singular, on both surfaces', () => {
    const one: AdoptionPlan = {
      ...rebuildTheClient,
      client: outcome({ holds: 1, removed: 1, removedPages: 1 }),
    };
    expect(describeAdoptionNeedsConsent(one, 'document')).toContain('1 element and 1 page');
    expect(describeAdoptionNeedsConsent(one, 'client')).toContain('1 element and 1 page');
  });
});
