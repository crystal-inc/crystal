import { describe, expect, it } from 'vitest';
import {
  changedProperties,
  pickProperties,
  sameValue,
  SYNC_PROPERTIES,
  SYNC_PROPERTY_TOLERANCE,
  SYNC_PROPERTY_TYPES,
  toleranceFor,
} from '../../src/properties';
import { LOCAL_API_CHANNEL, LOCAL_API_PROTOCOL_VERSION } from '../../src/protocol';
import { parseClientFrame } from '../../src/protocol/parse';

describe('synced property types', () => {
  it('gives every carried property a type, so a new one cannot arrive untyped', () => {
    for (const property of SYNC_PROPERTIES) {
      expect(SYNC_PROPERTY_TYPES[property]).toBeDefined();
      expect(SYNC_PROPERTY_TOLERANCE[SYNC_PROPERTY_TYPES[property]]).not.toBeUndefined();
    }
  });

  it('derives the property list from the type table rather than restating it', () => {
    expect(SYNC_PROPERTIES).toEqual(Object.keys(SYNC_PROPERTY_TYPES));
    expect(SYNC_PROPERTIES).toContain('characters');
    // Structure is deliberately NOT a property: a parent or a sibling order is
    // what a place operation is about, and folding it in here would let a
    // structural difference be answered with a property update.
    expect(SYNC_PROPERTIES).not.toContain('parentKey');
    expect(SYNC_PROPERTIES).not.toContain('index');
    expect(SYNC_PROPERTIES).not.toContain('kind');
  });

  it('has no single epsilon that could be applied to every property', () => {
    // The point of the table. Four different answers, and two of them are not
    // numbers at all. A build that ever reduces this to one epsilon fails here.
    expect(toleranceFor('x')).toBe(0.001);
    expect(toleranceFor('rotation')).toBe(0.001);
    expect(toleranceFor('opacity')).toBe(0.000001);
    expect(toleranceFor('name')).toBeNull();
    expect(toleranceFor('visible')).toBeNull();
    expect(toleranceFor('fills')).toBeNull();
  });

  it('keys the tolerance on the property TYPE, not on the property', () => {
    expect(SYNC_PROPERTY_TYPES.x).toBe(SYNC_PROPERTY_TYPES.width);
    expect(toleranceFor('x')).toBe(SYNC_PROPERTY_TOLERANCE['length-px']);
    expect(SYNC_PROPERTY_TYPES.name).toBe(SYNC_PROPERTY_TYPES.characters);
  });

  it('does not let a degree borrow a pixel tolerance, or a ratio either', () => {
    expect(SYNC_PROPERTY_TYPES.rotation).not.toBe(SYNC_PROPERTY_TYPES.x);
    expect(SYNC_PROPERTY_TYPES.opacity).not.toBe(SYNC_PROPERTY_TYPES.x);
    expect(SYNC_PROPERTY_TOLERANCE.ratio).toBeLessThan(SYNC_PROPERTY_TOLERANCE['length-px']);
  });
});

describe('sameValue on a measured property', () => {
  it('reads a transform-normalized length back as the same length', () => {
    expect(sameValue('x', 100, 99.99999)).toBe(true);
    expect(sameValue('height', 40, 40.000004)).toBe(true);
  });

  it('still sees a real nudge in a length', () => {
    expect(sameValue('x', 100, 100.5)).toBe(false);
    expect(sameValue('width', 100, 100.002)).toBe(false);
  });

  it('puts the boundary either side of the tolerance', () => {
    // The exact boundary is deliberately not pinned: `100.001 - 100` is
    // `0.0010000000000047748` in binary floating point, so a test on the knife
    // edge would be asserting the representation rather than the unit.
    expect(sameValue('x', 100, 100.0009)).toBe(true);
    expect(sameValue('x', 100, 100.0011)).toBe(false);
  });

  it('holds a ratio to a much tighter standard than a pixel', () => {
    expect(sameValue('opacity', 0.5, 0.5000001)).toBe(true);
    expect(sameValue('opacity', 0.5, 0.5005)).toBe(false);
  });

  it('never calls two non-finite lengths equal', () => {
    expect(sameValue('x', Number.NaN, Number.NaN)).toBe(false);
    expect(sameValue('x', Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('lets a caller widen ONE type without touching the others', () => {
    const loose = { 'length-px': 1 } as const;
    expect(sameValue('x', 100, 100.5, loose)).toBe(true);
    expect(sameValue('rotation', 0, 0.5, loose)).toBe(false);
    expect(sameValue('name', 'Hero', 'Hero ', loose)).toBe(false);
  });
});

describe('sameValue on a composite in one unit', () => {
  it('applies the pixel tolerance to every corner', () => {
    expect(sameValue('cornerRadius', [4, 4, 4, 4], [4, 4, 4, 3.9999999])).toBe(true);
    expect(sameValue('cornerRadius', [4, 4, 4, 4], [4, 4, 4, 8])).toBe(false);
    expect(sameValue('cornerRadius', 4, 3.9999999)).toBe(true);
  });

  it('does not call a uniform radius the same as a per-corner one', () => {
    expect(sameValue('cornerRadius', 4, [4, 4, 4, 4])).toBe(false);
  });

  it('refuses a non-numeric member rather than falling back to an exact compare', () => {
    // A mixed structure reaching a numeric type means the TYPE was chosen
    // wrongly. Agreeing would hide that behind a sync that looks correct.
    expect(sameValue('cornerRadius', ['4'] as never, ['4'] as never)).toBe(false);
  });
});

describe('sameValue on a composite in mixed units', () => {
  const solid = (r: number) => [{ type: 'solid', color: { r, g: 0, b: 0 }, opacity: 1 }];

  it('compares a paint set structurally, key order and all', () => {
    expect(sameValue('fills', solid(1), solid(1))).toBe(true);
    expect(sameValue('fills', [{ a: 1, b: 2 }], [{ b: 2, a: 1 }])).toBe(true);
    expect(sameValue('fills', solid(1), solid(0.5))).toBe(false);
  });

  it('does not tolerate a difference at all, because no unit spans the structure', () => {
    // A channel on 0..1 sits beside a gradient stop on 0..1 beside a scale.
    // There is no one number that is noise for all three, so there is no
    // borrowed epsilon here.
    expect(sameValue('fills', solid(1), solid(0.9999999))).toBe(false);
    expect(toleranceFor('fills')).toBeNull();
    expect(toleranceFor('strokes')).toBeNull();
    expect(toleranceFor('effects')).toBeNull();
  });

  it('sees a set that gained or lost a member', () => {
    expect(sameValue('fills', solid(1), [...solid(1), ...solid(0)])).toBe(false);
    expect(sameValue('effects', [], [{ type: 'drop-shadow' }])).toBe(false);
  });

  it('sees a member that gained or lost a field', () => {
    expect(sameValue('strokes', [{ weight: 1 }], [{ weight: 1, align: 'center' }])).toBe(false);
  });
});

describe('sameValue on shapes and absences', () => {
  it('refuses to compare across value shapes rather than coercing', () => {
    expect(sameValue('x', 100, '100')).toBe(false);
    expect(sameValue('name', 'Hero', 7)).toBe(false);
    expect(sameValue('visible', true, 'true')).toBe(false);
  });

  it('does not call an absent property equal to a present one', () => {
    // Absence means "this side cannot report it". Treating that as agreement
    // would let a side that stopped reporting a property silently freeze it.
    expect(sameValue('characters', undefined, 'Hello')).toBe(false);
    expect(sameValue('characters', 'Hello', undefined)).toBe(false);
    expect(sameValue('characters', undefined, undefined)).toBe(true);
  });

  it('compares an unmeasured property exactly, however small the difference', () => {
    expect(sameValue('name', 'Hero', 'Hero ')).toBe(false);
    expect(sameValue('name', 'Hero', 'Hero')).toBe(true);
    expect(sameValue('blendMode', 'normal', 'multiply')).toBe(false);
    expect(sameValue('visible', true, false)).toBe(false);
  });
});

describe('changedProperties', () => {
  it('names every property whose two readings differ, and no others', () => {
    expect(
      changedProperties(
        { x: 10, y: 20, name: 'Hero', visible: true },
        { x: 10.0000001, y: 30, name: 'Hero', visible: false },
      ),
    ).toEqual(['y', 'visible']);
  });

  it('reports nothing for two identical bags', () => {
    expect(changedProperties({ x: 1, fills: [{ type: 'solid' }] }, { x: 1, fills: [{ type: 'solid' }] })).toEqual([]);
  });

  it('reports a property one side stopped reporting', () => {
    expect(changedProperties({ characters: 'Hi' }, {})).toEqual(['characters']);
  });
});

describe('pickProperties', () => {
  it('keeps only what the boundary carries, and drops absent ones', () => {
    const bag = { x: 1, y: 2, characters: 'Hi', fills: undefined };
    expect(pickProperties(bag, (property) => property !== 'characters')).toEqual({ x: 1, y: 2 });
  });
});

/**
 * A carried value arrives as JSON off a loopback socket, so its KEYS are as
 * untrusted as its values, and `__proto__` is a key like any other in JSON. The
 * two halves of the defect it enables live in two modules, which is why this
 * suite reaches across into the parser: neither half is visibly wrong alone.
 *
 * `JSON.parse` makes `__proto__` a real own property, so `Object.entries` yields
 * it; assigning it into a plain-object accumulator invokes `Object.prototype`'s
 * setter and moves it OUT of the accumulator's own keys and INTO its prototype.
 * A structural comparison that then asks `key in right` reads straight through
 * that prototype and answers for a member the object does not have.
 *
 * The consequence is the one this package promises never to produce: two paint
 * sets that are genuinely different are declared the same reading, the
 * reconciler concludes both sides agree, and the difference is neither carried
 * nor reported.
 */
describe('a carried value whose keys came off the wire', () => {
  const carriedFills = (fills: string): unknown => {
    const frame = JSON.stringify({
      channel: LOCAL_API_CHANNEL,
      protocolVersion: LOCAL_API_PROTOCOL_VERSION,
      id: 'f1',
      kind: 'file.state',
      body: {
        fileKey: 'file-1',
        pages: [{ pageKey: 'p1', name: 'Cover', index: 0 }],
        observedAt: 1,
        phase: 'settle',
        nodes: [
          {
            nodeKey: 'n1',
            pageKey: 'p1',
            kind: 'rect',
            parentKey: null,
            index: 0,
            // Injected as TEXT rather than through an object literal on purpose:
            // a literal's `__proto__` is a prototype assignment at parse time,
            // so building the fixture that way would test something else.
            properties: { fills: JSON.parse(fills) },
          },
        ],
        dropped: [],
        unreadable: [],
      },
    });
    const parsed = parseClientFrame(frame);
    if (!parsed.ok || parsed.message.kind !== 'file.state') throw new Error('fixture frame was refused');
    return parsed.message.body.nodes[0]?.properties.fills;
  };

  it('keeps a `__proto__` key as a member instead of letting it become a prototype', () => {
    const fills = carriedFills('{"__proto__":{"type":"solid"},"opacity":0.5}');

    // Both facts matter. The key survived as DATA, which is what makes the
    // comparison below honest; and it did not reach the accumulator's prototype,
    // which is what stops it from answering for a member nobody sent.
    expect(Object.keys(fills as object).sort()).toEqual(['__proto__', 'opacity']);
    expect((fills as { type?: unknown }).type).toBeUndefined();
  });

  it('does not declare two genuinely different paint sets the same reading', () => {
    // A one-member paint set, and a two-member one whose members are `__proto__`
    // and `opacity`. Nothing about them is the same reading. The length guard
    // passes only because the injected key stopped being counted as a member.
    const declared = { type: 'solid' };
    const carried = carriedFills('{"__proto__":{"type":"solid"},"opacity":0.5}');

    expect(sameValue('fills', declared, carried as never)).toBe(false);
    expect(sameValue('fills', carried as never, declared)).toBe(false);
  });

  it('does not read a field through a value’s prototype, however it got there', () => {
    // The parser above is one producer of a carried value; the workspace port and
    // the client's own mirror are others, and `sameValue` is exported. So the
    // comparison has to be right about a value it did not build, and reading a
    // field off a prototype is the way it was wrong: `Object.keys` counts OWN
    // members, so a one-member value compared against a one-member value passes
    // the count guard, and `in` then answers for a member only the prototype has.
    //
    // Here the right-hand value genuinely holds `{ b: 2 }` and genuinely does not
    // hold `a`. Called equal to `{ a: 1 }`, the reconciler is told both sides
    // agree and neither the difference nor a cut is ever reported.
    const inherited = Object.assign(Object.create({ a: 1 }) as object, { b: 2 });

    expect(Object.keys(inherited)).toEqual(['b']);
    expect(sameValue('fills', { a: 1 }, inherited as never)).toBe(false);
    expect(changedProperties({ fills: { a: 1 } }, { fills: inherited as never })).toEqual(['fills']);
  });

  it('reports the difference rather than letting the two sides silently agree', () => {
    const carried = carriedFills('{"__proto__":{"type":"solid"},"opacity":0.5}');

    // The end of the chain, and the reason the first two matter: a reconciler
    // told nothing changed carries nothing and reports nothing, so an edit is
    // lost with no cut, no refusal and no line in the pairing's reply.
    expect(changedProperties({ fills: { type: 'solid' } }, { fills: carried as never })).toEqual(['fills']);
  });
});
