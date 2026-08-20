import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import {
  createCapabilityBoundary,
  describeVerdict,
  SYNC_BUILDABLE_KINDS,
  SYNC_KIND_CAPABILITY,
  SYNC_PAGE_HOSTS,
  SYNC_PAGE_RELOCATE_HOSTS,
  SYNC_PAGE_STRUCTURE,
  SYNC_PROPERTY_CAPABILITY,
  type CapabilityRow,
  type SyncPageChange,
} from '../../src/capability';
import { SYNC_PROPERTIES } from '../../src/properties';

/** The registry as the product ships it, seen through the shape this package needs. */
const REGISTRY: readonly CapabilityRow[] = CAPABILITIES;

/** The two ends of a real pairing: Crystal, and a Figma client. */
const PAIR = ['crystal', 'figma'] as const;

const boundary = (registry: readonly CapabilityRow[] = REGISTRY, hosts: readonly string[] = PAIR) =>
  createCapabilityBoundary({ registry, hosts });

/** A copy of the registry with ONE cell changed, and nothing else touched. */
function withCell(method: string, host: string, support: string): readonly CapabilityRow[] {
  return REGISTRY.map((row) =>
    row.method === method ? { ...row, hosts: { ...row.hosts, [host]: support } } : row,
  );
}

describe('the boundary is the capability registry', () => {
  it('carries the kinds the registry can create, and cuts the ones it cannot', () => {
    const b = boundary();

    // `node.create` is core, so `map` on every host.
    expect(b.carriesKind('rect')).toBe(true);
    expect(b.carriesKind('ellipse')).toBe(true);
    expect(b.carriesKind('frame')).toBe(true);
    expect(b.carriesKind('text')).toBe(true);
    // `node.create.line` exists, and is `map` on both ends of THIS pairing.
    expect(b.carriesKind('line')).toBe(true);

    // No row creates any of these, so they are cut — with no list of exceptions
    // anywhere in this package saying so.
    expect(b.carriesKind('polygon')).toBe(false);
    expect(b.carriesKind('star')).toBe(false);
    expect(b.carriesKind('group')).toBe(false);
    expect(b.carriesKind('image')).toBe(false);
    expect(b.carriesKind('slice')).toBe(false);
  });

  it('cuts a host kind the neutral model has no word for at all', () => {
    const verdict = boundary().kind('BOOLEAN_OPERATION');
    expect(verdict.carried).toBe(false);
    expect(verdict.carried === false && verdict.host).toBeNull();
  });

  it('carries a kind only where BOTH ends of the pairing can create it', () => {
    // `node.create.line` is `unavailable` on penpot and `map` on the other two.
    expect(boundary(REGISTRY, ['crystal', 'figma']).carriesKind('line')).toBe(true);
    expect(boundary(REGISTRY, ['crystal', 'penpot']).carriesKind('line')).toBe(false);
  });

  it('keeps the method and the refusing host on the VERDICT, and out of the sentence', () => {
    // Two audiences, one verdict. Anything reading the verdict — a diagnostic, a
    // test, a developer surface — still has the identifier and the refusing
    // host. What a designer is SHOWN has neither, because a registry method and
    // a capability-host id are written for whoever maintains the registry, and
    // this sentence reaches somebody who installed a plugin from a public
    // listing and has never heard of any of it.
    const verdict = boundary(REGISTRY, ['crystal', 'penpot']).kind('line');
    expect(verdict).toEqual({ carried: false, method: 'node.create.line', host: 'penpot' });

    const sentence = describeVerdict(verdict as Extract<typeof verdict, { carried: false }>);
    expect(sentence).toBe('one of the two tools has no way to carry it');
    expect(sentence).not.toContain('node.create.line');
    expect(sentence).not.toContain('penpot');
  });

  it('carries every property the registry marks available on both ends', () => {
    const b = boundary();
    // `text.setCharacters` is `degrade` everywhere — an audited loss, not an
    // absence, so text content still crosses.
    expect(b.carriesProperty('characters')).toBe(true);
    // …and `node.isMask` is `unavailable` everywhere, so `isMask` does not.
    // That row is DECLARED precisely so it can refuse: without it a mask would
    // cross as a plain rectangle and nothing would say so.
    expect(b.carriesProperty('isMask')).toBe(false);
    // `node.instanceOverrides` is the same shape at a lower stake: the two hosts
    // model a per-layer override so differently that there is no neutral route
    // from an instance root to a layer inside it, so it is declared unavailable
    // and the pairing SAYS so instead of quietly shipping the defaults.
    expect(b.carriesProperty('instanceOverrides')).toBe(false);
    // …and a component-property DEFINITION, for the same kind of reason: no
    // host authors one through the neutral surface, so a definition's default
    // cannot cross even though the values instances carry do.
    expect(b.carriesProperty('componentPropertyDefs')).toBe(false);
    // The two that DO cross, because the registry has real rows for them.
    expect(b.carriesProperty('variantProperties')).toBe(true);
    expect(b.carriesProperty('componentProperties')).toBe(true);
    // …and whether an individual fill is HIDDEN, which the neutral paint has no
    // room for, so a hidden fill reads as a visible one on both sides.
    expect(b.carriesProperty('paintVisibility')).toBe(false);
    // …and a node's binding to a SHARED style, which carries the style's
    // identity rather than a copy of its values. The values still cross as
    // ordinary fills; the link does not, so editing the style afterwards moves
    // one document and not the other, and the pairing says so once.
    expect(b.carriesProperty('styleBinding')).toBe(false);
    // The five the registry has always declared available. Each one used to sit
    // in the third state the fidelity rule has no name for — not cut, because
    // the registry says the hosts can do it, and not carried, because nothing
    // read or wrote it. From a designer's seat that is the silent simplification
    // the whole rule exists to prevent.
    expect(b.carriesProperty('clipContent')).toBe(true);
    expect(b.carriesProperty('constraints')).toBe(true);
    expect(b.carriesProperty('layoutGrids')).toBe(true);
    expect(b.carriesProperty('flexLayout')).toBe(true);
    expect(b.carriesProperty('flexChild')).toBe(true);
    const declaredUnavailable = new Set([
      'isMask',
      'instanceOverrides',
      'componentPropertyDefs',
      'paintVisibility',
      'styleBinding',
    ]);
    expect(b.properties).toEqual(SYNC_PROPERTIES.filter((property) => !declaredUnavailable.has(property)));
  });

  it('names the constitutive properties it refuses, which cut a whole node', () => {
    // An ordinary refused property is simply not carried; a constitutive one
    // takes its node with it, because the node cannot be itself without it.
    expect(boundary().constitutiveRefusals).toEqual(['isMask']);
    const honoured = createCapabilityBoundary({
      registry: [...REGISTRY.filter((row) => row.method !== 'node.isMask'),
        { method: 'node.isMask', hosts: { figma: 'map', crystal: 'map', penpot: 'map' } }],
      hosts: PAIR,
    });
    expect(honoured.constitutiveRefusals).toEqual([]);
  });

  it('has a registry capability for every property the table carries', () => {
    for (const property of SYNC_PROPERTIES) {
      expect(SYNC_PROPERTY_CAPABILITY[property]).toBeTypeOf('string');
    }
  });
});

describe('adding a registry entry changes behaviour, with no other edit', () => {
  it('starts by cutting polygons', () => {
    expect(boundary().carriesKind('polygon')).toBe(false);
  });

  it('STILL cuts polygons when the registry grows a row, because nothing can build one', () => {
    // A registry row is one half of the answer for a KIND, and this used to be
    // read as the whole of it. The registry says what MAY cross; it says nothing
    // about whether either end knows how to make one — and a spec review defeated
    // the totality guard with exactly this row, because the boundary reported a
    // polygon carried while the wire refused every create, per frame, for ever.
    //
    // So the cut stays until `SYNC_BUILDABLE_KINDS` says a builder exists. It is
    // a cut at PAIRING time with a reason, which is the answer; a refusal per
    // frame is a resting place.
    const grown: readonly CapabilityRow[] = [
      ...REGISTRY,
      { method: SYNC_KIND_CAPABILITY.polygon, hosts: { figma: 'map', crystal: 'map', penpot: 'unavailable' } },
    ];

    expect(boundary(grown).carriesKind('polygon')).toBe(false);
    expect(SYNC_BUILDABLE_KINDS.has('polygon')).toBe(false);
    // …and the message names the registry method rather than inventing one, so a
    // designer reading it can look the capability up.
    expect(boundary(grown).kind('polygon')).toEqual({
      carried: false,
      method: SYNC_KIND_CAPABILITY.polygon,
      host: null,
    });
  });

  it('carries a BUILDABLE kind exactly as far as the registry allows', () => {
    // The other half, on a kind that does have a builder: the registry still
    // decides, and one cell is the whole edit.
    expect(SYNC_BUILDABLE_KINDS.has('line')).toBe(true);
    expect(boundary().carriesKind('line')).toBe(true);
    expect(boundary(REGISTRY, ['crystal', 'penpot']).carriesKind('line')).toBe(false);
  });

  it('cuts a kind the moment the registry marks its creator unavailable', () => {
    expect(boundary().carriesKind('line')).toBe(true);
    expect(boundary(withCell('node.create.line', 'figma', 'unavailable')).carriesKind('line')).toBe(false);
  });

  it('cuts a property the moment the registry marks its capability unavailable', () => {
    expect(boundary().carriesProperty('blendMode')).toBe(true);

    const without = boundary(withCell('node.blendMode', 'figma', 'unavailable'));
    expect(without.carriesProperty('blendMode')).toBe(false);
    expect(without.properties).not.toContain('blendMode');
    // Nothing else moved.
    expect(without.carriesProperty('fills')).toBe(true);
    expect(without.carriesProperty('cornerRadius')).toBe(true);
  });

  it('cuts every geometry property together, because one row carries them all', () => {
    const without = boundary(withCell('node.transform', 'crystal', 'unavailable'));
    expect(without.properties).toEqual([
      'opacity',
      'visible',
      'locked',
      'blendMode',
      'cornerRadius',
      'fills',
      'strokes',
      'effects',
      'characters',
      'clipContent',
      'constraints',
      'layoutGrids',
      'flexLayout',
      'flexChild',
      'variantProperties',
      'componentProperties',
    ]);
  });

  it('stops reparenting and deleting when the registry withdraws those rows', () => {
    expect(boundary().structure('place').carried).toBe(true);
    expect(boundary().structure('delete').carried).toBe(true);
    expect(boundary(withCell('node.reparent', 'figma', 'unavailable')).structure('place').carried).toBe(false);
    expect(boundary(withCell('node.remove', 'crystal', 'unavailable')).structure('delete').carried).toBe(false);
  });

  it('cuts everything when the registry is empty, rather than falling back to a default', () => {
    const b = boundary([]);
    expect(b.properties).toEqual([]);
    expect(b.carriesKind('rect')).toBe(false);
    expect(b.structure('delete').carried).toBe(false);
  });

  it('treats a host the registry row never mentions as unavailable', () => {
    expect(boundary(REGISTRY, ['crystal', 'sketch']).carriesKind('rect')).toBe(false);
  });
});

describe('no kind sync invented for itself', () => {
  it('carries only kinds the registry declares creatable on BOTH ends', () => {
    // The rule, stated against the registry rather than against a list. Sync
    // does not decide what can be made; a kind it carries is one some row says
    // both hosts can create, and there is no second opinion in this package.
    //
    // Derived, not enumerated, so a row added or withdrawn moves this test with
    // the product instead of leaving it asserting yesterday's answer.
    const declaredCreatable = Object.entries(SYNC_KIND_CAPABILITY)
      .filter(([, method]) => {
        const row = REGISTRY.find((entry) => entry.method === method);
        return row !== undefined && PAIR.every((host) => row.hosts[host] !== 'unavailable');
      })
      .map(([kind]) => kind);
    const carried = Object.keys(SYNC_KIND_CAPABILITY).filter((kind) => boundary().carriesKind(kind));

    expect(carried).toEqual(declaredCreatable);
    // The shapes the SDK's narrow CREATE surface makes, plus the component
    // system — which is three declared rows and not a fourth way to make a box.
    expect(carried).toEqual(['rect', 'ellipse', 'frame', 'text', 'line', 'component', 'componentSet', 'instance']);
  });

  it('names, for every kind it cuts, a capability the registry does not have', () => {
    for (const [kind, method] of Object.entries(SYNC_KIND_CAPABILITY)) {
      if (boundary().carriesKind(kind)) continue;
      // Cut because the registry says so — never because this package decided.
      const row = REGISTRY.find((entry) => entry.method === method);
      const refused = row === undefined || Object.values(row.hosts).some((support) => support === 'unavailable');
      expect(refused, `${kind} is cut for a registry reason`).toBe(true);
    }
  });
});

describe('page structure is a claim about the two PORTS, and it is checkable', () => {
  it('carries every page change between Crystal and a figma client', () => {
    for (const change of Object.keys(SYNC_PAGE_STRUCTURE) as SyncPageChange[]) {
      // …except relocation, which no port can perform. Asserted separately
      // below so that widening the set breaks a named test rather than this one.
      if (change === 'relocate') continue;
      expect(boundary().pages(change).carried, change).toBe(true);
    }
  });

  it('cuts every page change on a pairing whose far side has no page port', () => {
    const pageless = boundary(REGISTRY, ['crystal', 'penpot']);
    for (const change of Object.keys(SYNC_PAGE_STRUCTURE) as SyncPageChange[]) {
      const verdict = pageless.pages(change);
      expect(verdict.carried, change).toBe(false);
      if (verdict.carried) continue;
      // `host: null` says the same thing an unbuildable kind's verdict says:
      // nothing about this BUILD carries it. There is no registry cell to blame,
      // and inventing one would be a lie a reader could check and find false.
      expect(verdict.host).toBeNull();
      // The LABEL is what a designer reads, and every caller carries it beside
      // this sentence rather than inside it — which is what lets the sentence
      // stay free of identifiers without the loss becoming anonymous.
      expect(verdict.method, change).toBe(SYNC_PAGE_STRUCTURE[change].label);
      expect(describeVerdict(verdict)).toBe('this pairing has no way to carry it');
    }
  });

  it('does not carry a relocation on any pairing, because no pair of ports can', () => {
    // Crystal's scene graphs are per page and `@repo/workspace` has no
    // cross-page move, so `crystal` is deliberately absent from the relocate set.
    // The consequence is a CUT, and `reconcile.test.ts` pins that it is named.
    expect(SYNC_PAGE_RELOCATE_HOSTS.has('crystal')).toBe(false);
    expect(boundary().pages('relocate').carried).toBe(false);
  });

  it('names only hosts that also have a page port at all', () => {
    // A host that could relocate but could not make a page would be a set that
    // says more than the ports do.
    for (const host of SYNC_PAGE_RELOCATE_HOSTS) {
      expect(SYNC_PAGE_HOSTS.has(host), host).toBe(true);
    }
  });
});

describe('a host profile named off the prototype chain', () => {
  it('carries nothing, rather than everything', () => {
    // `capabilityHost` is a string a CLIENT chose, validated only as a bounded
    // string. Read with a plain `row.hosts[host]`, `constructor` resolves to
    // `Object` — which is not `UNAVAILABLE` — so a client declaring itself
    // `constructor` passed EVERY capability in the registry and the boundary
    // carried things neither end can write.
    for (const host of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
      const boundary = createCapabilityBoundary({ registry: CAPABILITIES, hosts: ['crystal', host] });

      expect(boundary.kind('rect').carried, host).toBe(false);
      expect(boundary.property('x').carried, host).toBe(false);
      expect(boundary.structure('delete').carried, host).toBe(false);
    }
  });
});

describe('a node KIND named off the prototype chain', () => {
  it('is cut under its own word, not under a stringified native function', () => {
    // The sibling of the case above, and the one it did not cover: that suite
    // asks about a hostile HOST, this one about a hostile KIND. `kind` is a
    // node's own `kind` off the wire, checked against nothing by the parser
    // because a host-specific kind has to be able to travel under its own word.
    //
    // Read with a widening cast, `constructor` resolved to `Object` rather than
    // to `undefined`, so the "no translation" branch was skipped and the verdict
    // travelled carrying a `Function` where its method name belongs.
    //
    // The claim is pinned on `verdict.method`, which is where it belongs and
    // always did: it is a fact about the DATA the boundary produces. It used to
    // be pinned on the rendered sentence as well, back when that sentence
    // interpolated the method — but the sentence no longer names a method at
    // all, so asserting on it would prove only that a constant is a constant.
    const boundary = createCapabilityBoundary({ registry: CAPABILITIES, hosts: ['figma', 'crystal'] });

    for (const kind of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
      const verdict = boundary.kind(kind);
      expect(verdict.carried, kind).toBe(false);
      if (verdict.carried) continue;
      expect(verdict.method, kind).toBe(`node.create.${kind}`);
      // And nothing stringified from the prototype chain reaches the sentence,
      // which is the half a designer would have read.
      expect(describeVerdict(verdict), kind).not.toContain('native code');
    }
  });

  it('still carries a kind that is genuinely a kind', () => {
    const boundary = createCapabilityBoundary({ registry: CAPABILITIES, hosts: ['figma', 'crystal'] });
    expect(boundary.kind('rect').carried).toBe(true);
  });
});
