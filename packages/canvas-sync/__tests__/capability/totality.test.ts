/**
 * The guard against the third state.
 *
 * The fidelity promise has two states in the spec and had three in the code.
 * What we support is 1:1; what we do not is cut and named. The third — the
 * registry says a host CAN do it, so nothing cuts it and nothing names it, and
 * sync does not carry it either — is indistinguishable from a designer's seat
 * from the silent simplification the whole rule exists to prevent. Five
 * capabilities sat in it (`node.clipContent`, `node.constraints`,
 * `node.autoLayoutFlex`, `node.autoLayoutFlexChild`, `node.autoLayoutGrid`), and
 * nothing could have said so, because nothing had ever asked the question.
 *
 * This asks it, over the WHOLE registry rather than over a list somebody
 * remembered. Every method the registry reports available on both ends of a real
 * pairing must be exactly one of:
 *
 * - **carried** — a kind, a property or a structural change this package names;
 * - **riding on** a carried capability, because its value travels inside another
 *   capability's property (an inner shadow is an `effects` entry);
 * - **explicitly cut**, with a reason a reader can disagree with.
 *
 * A new available row belongs to none of the three, so it FAILS here until
 * somebody decides which it is. That is the whole point: this class of gap
 * recurs the next time the registry grows, and without this it recurs invisibly.
 *
 * What this does NOT assert is that a carried capability is carried WELL — that
 * is what the round-trip tests beside it are for. It asserts only that no
 * capability is unaccounted for.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { CAPABILITIES } from '@crystal/universal-plugin';
// `SYNC_CAPABILITY_RIDES_ON` and `SYNC_CUT_CAPABILITIES` come from the module
// rather than the barrel: they are DECLARATIONS this guard reads, not surface a
// consumer of this package should be able to reach, and exporting data whose
// only reader is a test widens the package for nothing.
import {
  SYNC_CAPABILITY_RIDES_ON,
  SYNC_CUT_CAPABILITIES,
  SYNC_CUT_CAPABILITY_DECISIONS,
} from '../../src/capability/boundary';
import {
  SYNC_BUILDABLE_KINDS,
  SYNC_DECLARED_REFUSALS,
  SYNC_KIND_CAPABILITY,
  SYNC_PROPERTY_CAPABILITY,
  SYNC_STRUCTURE_CAPABILITY,
  type CapabilityRow,
} from '../../src/capability';

const REGISTRY: readonly CapabilityRow[] = CAPABILITIES;

/** The two ends of a real pairing: Crystal, and a Figma client. */
const PAIR = ['crystal', 'figma'] as const;

/**
 * Every capability this package genuinely CARRIES.
 *
 * Not simply "every method its tables name", and the difference is the hole a
 * spec review found by adding a real `node.create.polygon` row and watching the
 * guard pass. Two of the tables name methods for things nothing carries:
 *
 * - `SYNC_KIND_CAPABILITY` names a method for every kind the neutral read model
 *   has a word for, including eight nothing can BUILD. A registry row for one of
 *   them would make the boundary report it carried while the wire refused every
 *   create.
 * - `SYNC_PROPERTY_CAPABILITY` and `SYNC_STRUCTURE_CAPABILITY` name methods for
 *   six capabilities that exist so the pairing can say they do NOT cross. A cell
 *   flipped to `map` would make the boundary report one carried while no port
 *   had ever written it — and for `node.isMask` it would do worse than that, by
 *   emptying `constitutiveRefusals` so every masked node quietly stopped being
 *   cut and named.
 *
 * Both are excluded here, so the guard asks what the ports actually do rather
 * than what the tables happen to mention.
 */
const CARRIED: ReadonlySet<string> = new Set<string>(
  [
    ...[...SYNC_BUILDABLE_KINDS].map((kind) => SYNC_KIND_CAPABILITY[kind]),
    ...Object.values(SYNC_PROPERTY_CAPABILITY),
    ...Object.values(SYNC_STRUCTURE_CAPABILITY),
  ].filter((method) => !SYNC_DECLARED_REFUSALS.has(method)),
);

/**
 * Available means "not `unavailable` on either end".
 *
 * The same word the boundary itself uses, and deliberately not a stricter one:
 * `degrade` and `emulate` are losses the registry has already audited and
 * accepted, so a row carrying one still crosses and still has to be accounted
 * for here.
 */
const availableOnBothEnds = (registry: readonly CapabilityRow[]): readonly string[] =>
  registry
    .filter((row) => PAIR.every((host) => (row.hosts[host] ?? 'unavailable') !== 'unavailable'))
    .map((row) => row.method);

/** Anything available that this package neither carries, rides, nor cuts. */
const unaccountedIn = (registry: readonly CapabilityRow[]): readonly string[] =>
  availableOnBothEnds(registry).filter(
    (method) =>
      !CARRIED.has(method) &&
      !SYNC_CAPABILITY_RIDES_ON.has(method) &&
      !SYNC_CUT_CAPABILITIES.has(method),
  );

const returnedPropertiesOf = (path: string): ReadonlySet<string> => {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  let body: ts.ConciseBody | undefined;

  const findPropertiesOf = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'propertiesOf' && node.initializer !== undefined && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      body = node.initializer.body;
      return;
    }
    ts.forEachChild(node, findPropertiesOf);
  };
  findPropertiesOf(source);
  if (body === undefined) throw new Error(`${path}: propertiesOf was not found`);

  const returned: ts.Expression[] = [];
  let returnedBody = body;
  while (ts.isParenthesizedExpression(returnedBody)) returnedBody = returnedBody.expression;
  if (ts.isObjectLiteralExpression(returnedBody)) {
    returned.push(returnedBody);
  } else if (ts.isBlock(returnedBody)) {
    for (const statement of returnedBody.statements) {
      if (ts.isReturnStatement(statement) && statement.expression !== undefined) {
        returned.push(statement.expression);
      }
    }
  } else {
    throw new Error(`${path}: propertiesOf does not return an object`);
  }

  const properties = new Set<string>();
  const visit = (node: ts.Node): void => {
    if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isIdentifier(node.name)) {
      properties.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  for (const expression of returned) visit(expression);
  return properties;
};

const READ_BY_A_PORT: ReadonlySet<string> = new Set([
  ...returnedPropertiesOf(fileURLToPath(new URL('../../figma-client/source/main.ts', import.meta.url))),
  ...returnedPropertiesOf(fileURLToPath(new URL('../../../client/product/src/features/canvas-sync/workspaceDocumentPort.ts', import.meta.url))),
]);

const unreadCarriedPropertiesIn = (propertyCapabilities: Readonly<Record<string, string>>): readonly string[] =>
  Object.entries(propertyCapabilities)
    .filter(([property, method]) => CARRIED.has(method) && !READ_BY_A_PORT.has(property))
    .map(([property]) => property)
    .sort();

describe('no capability the registry reports available is silently uncarried', () => {
  it('accounts for every available capability as carried, riding, or cut', () => {
    // The assertion this whole file exists for. A method appearing here is not
    // necessarily a bug in the registry — it is a decision nobody has recorded,
    // and until somebody does, a designer would meet it as a silent difference.
    expect(unaccountedIn(REGISTRY)).toEqual([]);
  });

  it('fails when a new available row arrives, until somebody says which it is', () => {
    // The mutation, run as a test rather than by hand: a row nobody has decided
    // about must break the build. Without this the guard could pass for ever by
    // asking a question the registry has already answered.
    const grown: readonly CapabilityRow[] = [
      ...REGISTRY,
      { method: 'node.somethingBrandNew', hosts: { figma: 'map', crystal: 'map', penpot: 'unavailable' } },
    ];

    expect(unaccountedIn(grown)).toEqual(['node.somethingBrandNew']);
  });

  it('is not satisfied by a row that is merely degraded rather than unavailable', () => {
    // `degrade` is an audited loss, not an absence: the value still crosses. A
    // guard that skipped degraded rows would have let all four auto-layout
    // capabilities through, since figma degrades every one of them.
    const degraded: readonly CapabilityRow[] = [
      ...REGISTRY,
      { method: 'node.somethingDegraded', hosts: { figma: 'degrade', crystal: 'degrade', penpot: 'unavailable' } },
    ];

    expect(unaccountedIn(degraded)).toEqual(['node.somethingDegraded']);
  });

  it('lets an unavailable row through, because the registry has already cut it', () => {
    const refused: readonly CapabilityRow[] = [
      ...REGISTRY,
      { method: 'node.somethingRefused', hosts: { figma: 'unavailable', crystal: 'map', penpot: 'map' } },
    ];

    expect(unaccountedIn(refused)).toEqual([]);
  });

  it('fails for a new available row whose method a table already names', () => {
    // The bypass a spec review found: `SYNC_KIND_CAPABILITY` pre-registers a
    // method for eight kinds nothing can build, so a registry row for one of
    // them used to be "accounted for" by a table entry that carries nothing.
    const grown: readonly CapabilityRow[] = [
      ...REGISTRY,
      { method: SYNC_KIND_CAPABILITY.polygon, hosts: { figma: 'map', crystal: 'map', penpot: 'unavailable' } },
    ];

    expect(unaccountedIn(grown)).toEqual([SYNC_KIND_CAPABILITY.polygon]);
  });

  it.each([...SYNC_DECLARED_REFUSALS])('fails when %s is flipped to available', (method) => {
    // The same bypass from the other direction, on every capability that exists
    // in order to be refused. `node.isMask` is the one a re-review caught the
    // first version missing, and the costliest: making it available would not
    // only fail to carry a mask, it would empty `constitutiveRefusals` and every
    // masked node would quietly stop being cut and named.
    const flipped: readonly CapabilityRow[] = REGISTRY.map((row) =>
      row.method === method ? { ...row, hosts: { ...row.hosts, figma: 'map', crystal: 'map' } } : row,
    );

    expect(unaccountedIn(flipped)).toEqual([method]);
  });

  it('names the five this ticket found, and finds each of them carried now', () => {
    // Spelled out rather than left implicit, so a future edit that quietly
    // stopped carrying one of them fails HERE, naming it, instead of failing the
    // aggregate assertion above with a list a reader has to diff.
    for (const method of [
      'node.clipContent',
      'node.constraints',
      'node.autoLayoutFlex',
      'node.autoLayoutFlexChild',
      'node.autoLayoutGrid',
    ]) {
      expect(availableOnBothEnds(REGISTRY), method).toContain(method);
      expect(CARRIED.has(method), `${method} is carried`).toBe(true);
    }
    // The ticket's fifth capability is the odd one out and is not in the loop
    // above: it has no carried property, because figma has no image NODE at all
    // and projects a node's image properties onto its image PAINT, which the
    // neutral `ImagePaint` already models in full. So it rides on `fills`.
    expect(SYNC_CAPABILITY_RIDES_ON.get('node.imageAdjust')?.carrier).toBe('node.solidFill');
  });
});

describe('a carried property is read by at least one real port', () => {
  it('finds a reader for every property currently declared carried', () => {
    expect(unreadCarriedPropertiesIn(SYNC_PROPERTY_CAPABILITY)).toEqual([]);
  });

  it('fails when a carried capability is assigned to a property neither port reads', () => {
    const grown = {
      ...SYNC_PROPERTY_CAPABILITY,
      nobodyReadsThis: 'node.opacity',
    };

    expect(unreadCarriedPropertiesIn(grown)).toEqual(['nobodyReadsThis']);
  });
});

describe('the two declaration tables say something checkable', () => {
  it('classifies every recorded cut exactly once with the fields its audience requires', () => {
    expect([...SYNC_CUT_CAPABILITY_DECISIONS.keys()].sort()).toEqual([...SYNC_CUT_CAPABILITIES.keys()].sort());

    const surfaced: string[] = [];
    const exempted: string[] = [];
    for (const [method, decision] of SYNC_CUT_CAPABILITY_DECISIONS) {
      expect(decision.reason.trim(), method).not.toBe('');
      if (decision.audience === 'surface') {
        expect(decision.label.trim(), method).not.toBe('');
        expect('exemption' in decision, method).toBe(false);
        surfaced.push(method);
      } else {
        expect(decision.exemption.trim(), method).not.toBe('');
        expect('label' in decision, method).toBe(false);
        exempted.push(method);
      }
    }

    expect(surfaced).toHaveLength(7);
    expect(exempted).toHaveLength(12);
  });

  it('surfaces image bytes by name rather than implying an image hash carries the picture', () => {
    expect(SYNC_CUT_CAPABILITY_DECISIONS.get('runtime.image')).toMatchObject({
      audience: 'surface',
      label: 'image bytes',
    });
  });

  it('every buildable kind is one the boundary reports carried', () => {
    // The set is a claim about this code, so it is checked against the registry
    // rather than trusted: a kind declared buildable whose capability the
    // registry withholds would be a claim nothing backs.
    const rows = new Set(availableOnBothEnds(REGISTRY));
    for (const kind of SYNC_BUILDABLE_KINDS) {
      expect(rows.has(SYNC_KIND_CAPABILITY[kind]), `${kind} → ${SYNC_KIND_CAPABILITY[kind]}`).toBe(true);
    }
  });

  it('every declared refusal is one the registry still declares unavailable', () => {
    // The two halves have to agree. A capability this package says nobody
    // carries while the registry says both hosts can is a contradiction, not a
    // cut — and the guard above would then be hiding it rather than reporting
    // it. This is the test that turns that into a failure somebody sees.
    for (const method of SYNC_DECLARED_REFUSALS) {
      const row = REGISTRY.find((entry) => entry.method === method);
      expect(row, method).toBeDefined();
      expect(PAIR.some((host) => (row?.hosts[host] ?? 'unavailable') === 'unavailable'), method).toBe(true);
    }
  });

  it('every capability said to RIDE on another rides on one this package carries', () => {
    for (const [method, entry] of SYNC_CAPABILITY_RIDES_ON) {
      // A carrier that is not itself carried would make the claim circular —
      // "it crosses inside something that does not cross".
      expect(CARRIED.has(entry.carrier), `${method} rides on ${entry.carrier}`).toBe(true);
    }
  });

  it('every method either table names is a row the registry actually carries', () => {
    // The CRY-171 defect one step out: a declaration naming a method nothing can
    // look up is not a declaration, it is a string. (The KIND table is exempt on
    // purpose — several of its methods have no row yet, which is exactly how it
    // says "cut until the registry grows one".)
    const rows = new Set(REGISTRY.map((row) => row.method));
    const ghosts = [...SYNC_CAPABILITY_RIDES_ON.keys(), ...SYNC_CUT_CAPABILITIES.keys()].filter(
      (method) => !rows.has(method),
    );

    expect(ghosts).toEqual([]);
  });

  it('gives every cut a reason a reader can disagree with', () => {
    // Long enough to be a sentence rather than a label. A bare entry — `''`, or
    // "not supported" — would satisfy the guard above while saying nothing,
    // which is the silence with a flag on it this whole ticket is about, so the
    // bar is deliberately low and non-zero rather than a quality judgement.
    const A_SENTENCE = 40;
    for (const [method, reason] of SYNC_CUT_CAPABILITIES) {
      expect(reason.length, method).toBeGreaterThan(A_SENTENCE);
    }
    for (const [method, entry] of SYNC_CAPABILITY_RIDES_ON) {
      expect(entry.reason.length, method).toBeGreaterThan(A_SENTENCE);
    }
  });

  it('claims nothing twice', () => {
    const twice = [...SYNC_CUT_CAPABILITIES.keys()].filter(
      (method) => CARRIED.has(method) || SYNC_CAPABILITY_RIDES_ON.has(method),
    );
    const alsoCarried = [...SYNC_CAPABILITY_RIDES_ON.keys()].filter((method) => CARRIED.has(method));

    expect(twice).toEqual([]);
    expect(alsoCarried).toEqual([]);
  });

  it('holds no cut or ride for a capability the registry no longer reports available', () => {
    // A stale declaration reads as a decision somebody made about today's
    // registry, and it is not one. It also hides the opposite defect: a row
    // whose cell was flipped to `unavailable` is now cut BY THE REGISTRY, and
    // leaving our own cut beside it means two answers to one question.
    const available = new Set(availableOnBothEnds(REGISTRY));
    const stale = [...SYNC_CUT_CAPABILITIES.keys(), ...SYNC_CAPABILITY_RIDES_ON.keys()].filter(
      (method) => !available.has(method),
    );

    expect(stale).toEqual([]);
  });
});
