/**
 * The prototype-chain guard's BOUNDARY, written down as code that runs.
 *
 * This file is the rule's documentation. Everything it catches is a `CAUGHT`
 * entry, everything it is known to miss is a `MISSED` entry with the reason it
 * is missed, and `prototypeChainGuard.test.ts` lints every one of them and
 * proves the label. That structure is the point of the file rather than a way of
 * organising it: the rule's docblock once claimed a selector nobody had written,
 * and both package READMEs repeated the claim, for exactly as long as there was
 * no test able to disagree. Prose can say the rule catches a shape. A corpus
 * cannot.
 *
 * So the rule is described in ONE place, here, and the prose elsewhere points at
 * it rather than restating it. A second description is a second thing to drift.
 *
 * A `MISSED` entry is not an apology. It is a decision somebody has to edit on
 * purpose — with a reason a reviewer can disagree with — instead of a gap nobody
 * has looked at.
 */

/** One snippet, and the claim being made about it. */
export interface CorpusCase {
  /** What the shape is, in the words a reviewer would use. */
  readonly name: string;
  /** TypeScript source, linted as a whole module. */
  readonly code: string;
  /**
   * Why it is missed. Present on `MISSED` entries and absent on `CAUGHT` ones,
   * so a shape cannot be moved between the two lists without stating a reason
   * or deleting one.
   */
  readonly reason?: string;
}

/**
 * The shapes the rule reports. Each is a real defect this repo has actually
 * shipped, reduced to its smallest form.
 */
export const CAUGHT: readonly CorpusCase[] = [
  {
    name: 'a computed read through an inline widening cast',
    // `figma-client/source/main.ts`'s `createByKind`, before it became a `Map`:
    // `kind` is `nodeKind` off the wire, the one field in a write's body checked
    // against nothing, and `"constructor"` handed back `Object`.
    code: `
      declare const CREATORS: { rect(): void };
      declare const kind: string;
      export const made = (CREATORS as Record<string, (() => void) | undefined>)[kind];
    `,
  },
  {
    name: 'a computed WRITE through an inline widening cast',
    code: `
      declare const handle: object;
      declare const property: string;
      declare const value: unknown;
      (handle as unknown as Record<string, unknown>)[property] = value;
    `,
  },
  {
    name: 'a `Record<string, …>` table declared and initialized as an object literal',
    // `SCALAR_SETTERS[prop]` in the SDK adapters: `validateOps` type-checks
    // `op.prop` and never checks it for membership.
    code: `
      const SCALAR_SETTERS: Record<string, (value: unknown) => void> = {
        name: () => {},
      };
      export { SCALAR_SETTERS };
    `,
  },
  {
    name: 'an accumulator declared `Record<string, …>` and initialized empty',
    // `protocol/parse.ts`'s `members[key] = value`: `JSON.parse` makes
    // `__proto__` a real own property, so the assignment set the accumulator's
    // PROTOTYPE and a comparison two modules away called two different paint
    // sets equal.
    code: `
      declare const pairs: [string, number][];
      const members: Record<string, number> = {};
      for (const [key, value] of pairs) members[key] = value;
      export { members };
    `,
  },
  {
    name: 'a `Partial<Record<string, …>>` declaration, because the wrapper changes nothing',
    code: `
      const TABLE: Partial<Record<string, number>> = { a: 1 };
      export { TABLE };
    `,
  },
  {
    name: 'a `Readonly<Record<string, …>>` declaration, likewise',
    code: `
      const TABLE: Readonly<Record<string, number>> = { a: 1 };
      export { TABLE };
    `,
  },
  {
    name: 'an inline `string` index signature on a declaration initialized as an object literal',
    code: `
      const TABLE: { [key: string]: number } = { a: 1 };
      export { TABLE };
    `,
  },
  {
    name: '`key in TABLE` with a non-literal key',
    code: `
      declare const TABLE: object;
      declare const key: string;
      export const known = key in TABLE;
    `,
  },
  {
    name: '`.hasOwnProperty(` on any receiver',
    // CRY-178: a plugin calling `.hasOwnProperty()` crashed `uplug`, because the
    // analyzer's syntax table answered the lookup with a `Function` of arity 1.
    code: `
      declare const value: object;
      declare const key: string;
      export const own = value.hasOwnProperty(key);
    `,
  },
];

/**
 * The shapes the rule does NOT report, each with the reason.
 *
 * Two kinds are mixed here on purpose, because the distinction is the useful
 * one and it is only visible when they sit side by side:
 *
 *   - a shape that is SAFE, where not reporting it is the rule working. Flagging
 *     these is what makes a rule wrong often enough to be disabled, which is how
 *     a rule stops existing.
 *   - a shape that is UNSAFE and escapes anyway. Each says why catching it was
 *     not worth what it would cost, and each is a reviewer's invitation to
 *     disagree.
 */
export const MISSED: readonly CorpusCase[] = [
  {
    name: 'a dictionary minted by a cast and bound to a name, then indexed',
    code: `
      declare const value: object;
      declare const key: string;
      const fields = value as Record<string, unknown>;
      export const field = fields[key];
    `,
    reason:
      'UNSAFE, and the one the docblock used to claim. The selector was built and measured ' +
      'across all three guarded trees: six live instances, every one of them a false positive — ' +
      'a live figma node, two `Object.hasOwn`-gated reads, two `unknown` narrowings inside type ' +
      'guards, and one `Set`-gated loop. The single remedy the rule prints ("make it a `Map`") is ' +
      'impossible at five of the six, because a cast re-describes an object somebody else built. ' +
      'The INLINE spelling of the same cast is caught, at the use, where the key can be seen.',
  },
  {
    name: 'a table declared through a named type alias',
    code: `
      type Table = Record<string, number>;
      const TABLE: Table = { a: 1 };
      declare const key: string;
      export const value = TABLE[key];
    `,
    reason:
      'UNSAFE. The selector reads the declaration\'s own type annotation, and an alias hides the ' +
      '`string` behind a name only the type-checker can resolve. Reaching it needs type ' +
      'information, which would make this a typed-lint rule and put it out of reach of the editor ' +
      'feedback the guard exists to give.',
  },
  {
    name: 'a table declared through a named interface with an index signature',
    code: `
      interface Table {
        [key: string]: number;
      }
      const TABLE: Table = { a: 1 };
      declare const key: string;
      export const value = TABLE[key];
    `,
    reason: 'UNSAFE, and the same cause as the type alias above: the `string` is behind a name.',
  },
  {
    name: 'an imported table, indexed by a computed key',
    code: `
      import { SYNC_KIND_CAPABILITY } from './vocabulary';
      declare const kind: string;
      export const capability = SYNC_KIND_CAPABILITY[kind];
    `,
    reason:
      'UNSAFE at the READ, but the rule is anchored at the declaration by design, and the ' +
      'declaration is in another module — which the guard does see, so long as that module is in ' +
      'the same file list. This is an argument for whole-source file lists rather than curated ' +
      'ones, and both guarded packages use `src/**/*.ts` for exactly this reason.',
  },
  {
    name: 'a class property typed as a string-keyed dictionary',
    code: `
      export class Registry {
        private readonly entries: Record<string, number> = {};
        add(key: string, value: number) {
          this.entries[key] = value;
        }
      }
    `,
    reason:
      'UNSAFE. A `PropertyDefinition` is not a `VariableDeclarator`, so neither selector reaches ' +
      'it. Adding it is a small edit and would be right; nothing in the three guarded trees ' +
      'accumulates into a class field today, so it has no measured instance to be checked against.',
  },
  {
    name: '`Object.assign(accumulator, { [key]: value })`',
    code: `
      declare const key: string;
      declare const value: number;
      const accumulator: Record<string, number> = Object.assign({}, { [key]: value });
      export { accumulator };
    `,
    reason:
      'SAFE, and it is the declaration that escapes rather than the assignment. A computed key in ' +
      'an object LITERAL defines an own property — `{ ["__proto__"]: v }` is not `{ __proto__: v }` ' +
      '— and `Object.assign` copies own enumerable properties, so nothing walks the prototype. The ' +
      'declaration escapes only because its initializer is a call rather than a literal.',
  },
  {
    name: '`for…in`',
    code: `
      declare const table: Record<string, number>;
      for (const key in table) {
        console.log(key);
      }
    `,
    reason:
      'UNSAFE, and DELIBERATELY absent. The `in` selector targets the binary operator; a ' +
      '`ForInStatement` is a different node and is not matched. All three guarded trees have zero ' +
      '`for…in` loops today and the rule does not hold that — `@typescript-eslint`\'s own ' +
      '`no-for-in-array` and the `guard-for-in` core rule are the tools for it, and neither is on. ' +
      'Recorded as a gap rather than closed here, because a `for…in` ban is a repo-wide style ' +
      'decision rather than a fact about a lookup table.',
  },
  {
    name: 'a spread accumulation, `{ ...accumulator, [key]: value }`',
    code: `
      declare const key: string;
      declare const value: number;
      declare const accumulator: Record<string, number>;
      export const next = { ...accumulator, [key]: value };
    `,
    reason:
      'SAFE. Both halves define rather than assign: a spread copies own enumerable properties, and ' +
      'a computed key in a literal defines one. Its absence is the rule being right.',
  },
  {
    name: 'a dictionary keyed by a closed union',
    code: `
      type SyncProperty = 'x' | 'y';
      const CAPABILITY: Record<SyncProperty, string> = { x: 'a', y: 'b' };
      declare const property: SyncProperty;
      export const capability = CAPABILITY[property];
    `,
    reason:
      'SAFE, and this is the exclusion the whole design turns on. The lookup is total, the ' +
      'compiler proves it, and no prototype name can be that key. Flagging it would make the rule ' +
      'wrong about half the sites in these trees.',
  },
  {
    name: 'a value TYPED as a closed union that nothing validated at runtime',
    code: `
      type PermissionName = 'network' | 'storage';
      const PERMISSIONS: Record<PermissionName, number> = { network: 1, storage: 2 };
      declare const declared: PermissionName;
      export const granted = PERMISSIONS[declared];
    `,
    reason:
      'UNSAFE, and no syntactic rule can tell it from the safe case directly above — the two are ' +
      'the same source text. `EMPTY_DEFAULT[entry.type]` in the product\'s sync port was exactly ' +
      'this, and it committed an object into a collaborative document. It is a VALIDATION gap: ' +
      'the fix is a parser at the boundary, not a lookup rule. Tracked as its own class.',
  },
  {
    name: "TypeScript's narrowing idiom, `'name' in value`",
    code: `
      declare const change: object;
      export const named = 'name' in change;
    `,
    reason:
      'SAFE, and excluded on purpose. The key is a name the author wrote down, the receiver is a ' +
      'host object rather than a table, and this is the language\'s supported way to narrow a union.',
  },
  {
    name: '`Object.prototype.hasOwnProperty.call(value, key)`',
    code: `
      declare const value: object;
      declare const key: string;
      export const own = Object.prototype.hasOwnProperty.call(value, key);
    `,
    reason:
      'SAFE, and excluded on purpose: it is the correct form for a receiver that may not inherit ' +
      'the method. `Object.hasOwn` is preferred to both, but this one is not a defect.',
  },
  {
    name: 'a `Record<string, …>` used as a TYPE rather than built as a dictionary',
    code: `
      export const isRecord = (value: unknown): value is Record<string, unknown> =>
        typeof value === 'object' && value !== null;
      export const describe = (value: Record<string, unknown>): number => Object.keys(value).length;
    `,
    reason:
      'SAFE. Nothing is being looked up and nothing accumulated — this is a statement about a ' +
      'SHAPE, which is why the selector requires an object-literal initializer.',
  },
];
