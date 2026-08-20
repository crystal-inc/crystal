/**
 * The prototype-chain guard: a table keyed by an untrusted string must not be a
 * plain object, because a plain object answers to `toString`, `constructor`,
 * `hasOwnProperty` and `__proto__` whatever it was declared to hold.
 *
 * Every instance of this defect has had one shape. The author wrote the
 * `undefined` guard — `?? []`, `if (!setter)`, `creator === undefined`, `!==
 * undefined` — and the guard PASSED, because what came back off
 * `Object.prototype` is a truthy `Function`. So the wrong value flowed on:
 * called as a setter that silently drops the write, handed to `.map` that
 * crashes a build tool shipped for other people's plugins, rendered to a
 * designer as "function toString() { [native code] } is not a capability this
 * build carries", or returned as a node handle that is really the transaction.
 *
 * It has now been fixed five times and recurred seven, twice inside a single
 * run and once in the same hand three commits apart. The comment above one fix
 * reads "this is the third appearance … so it is answered once, here, rather
 * than a fourth time later"; it was answered a fourth, fifth, sixth and seventh
 * time later. Fixing sites does not hold.
 *
 * Neither does a helper. This codebase has written the correct one TWICE —
 * `memberOf` in the canvas-sync parser and `mapped` in the uplug analyzer — and
 * both times a sibling call site IN THE SAME FILE read the table directly.
 * `mapped`'s own docblock names `.hasOwnProperty(` as the trigger, and a plugin
 * calling `.hasOwnProperty(` still crashed the build from twenty lines above it.
 * Nothing makes the next site adopt a helper. A rule does.
 *
 * And no type-level fix reaches it. `noUncheckedIndexedAccess: true` is on for
 * every tree this guards, and it is load-bearing in the WRONG direction: it
 * demands exactly the `undefined` guard that a prototype member walks straight
 * through, manufacturing the appearance of safety precisely where there is none.
 *
 * It lives HERE rather than in a per-package test, for the reasons
 * `transform-guard` states beside it: the substance is repo-wide, the scope is
 * per-package, and an editor showing the error while the wrong line is being
 * typed is where this class of mistake is cheapest to stop.
 *
 * Its boundary — every shape it catches AND every shape it is known to miss — is
 * a committed fixture corpus in `__tests__/prototypeChainGuard.test.ts`, so the
 * miss list is an artifact somebody has to edit deliberately rather than a thing
 * nobody has looked at. This docblock once claimed a selector nobody had
 * written, for exactly as long as the rule had no tests.
 */

import { restrictedSyntaxUnder } from "./restricted-syntax.js";

/**
 * The rule id this guard restricts syntax under.
 *
 * Its own, rather than core's `no-restricted-syntax`, because flat config
 * REPLACES a rule's options: this guard and `transform-guard` both wrote that
 * one id, so composing both into one package would have silently switched one
 * of them off. `restricted-syntax.js` carries the whole argument.
 */
export const PROTOTYPE_CHAIN_GUARD_NAMESPACE = "prototype-chain";

/**
 * The identifier shape of a const lookup table in this repo.
 *
 * SCREAMING_SNAKE_CASE is the convention, without exception, for the module-level
 * tables the read shapes are about — `CREATORS`, `SCALAR_SETTERS`,
 * `SYNC_KIND_CAPABILITY`, `FIGMA_STROKE_ALIGNS`, `PENPOT_PERMISSIONS`. Scoping
 * the read rules to it is what keeps them free of the ordinary array and record
 * indexing that fills any file.
 *
 * Deliberately anchored at both ends and requiring the whole name to be upper
 * case, so `Foo` and `fooBAR` are not tables and `A` is.
 */
const TABLE_NAME = "^[A-Z][A-Z0-9_]*$";

/**
 * The one message every shape shares, because there is one answer.
 *
 * `Map`/`Set` FIRST, and `Object.hasOwn` second, because that ordering is what
 * the evidence says. Every table in these trees that is asked only about
 * membership and has never had this bug is already a `Map` or a `Set` —
 * `SYNC_BUILDABLE_KINDS`, `SYNC_PROPERTY_NAMES`, `STRUCTURAL_ALIASES`,
 * `NODE_KINDS`, the figma vocabulary readers. Every one that has had it was a
 * plain object with a correct-looking guard in front. `Object.hasOwn` fixes the
 * line; a `Map` fixes the table, and a `Map` cannot be got wrong at the NEXT
 * call site, which is where all seven recurrences happened.
 */
const REMEDY =
  "Make it a `Map` (or a `Set` when only membership is asked), which has no " +
  "inherited members to find. `Object.hasOwn(TABLE, key) ? TABLE[key] : undefined` " +
  "is the fallback where a plain object has to stay — but it fixes this line " +
  "only, and every recurrence of this defect happened at the next line.";

const COMPUTED_READ_MESSAGE =
  "A bare computed read of a lookup table walks `Object.prototype`, so a key of " +
  "`toString`, `constructor`, `hasOwnProperty` or `__proto__` answers with a " +
  "truthy `Function` instead of `undefined` — and every `?? []`, `!value` or " +
  "`=== undefined` guard written around it passes. " +
  REMEDY;

const IN_OPERATOR_MESSAGE =
  "`in` walks the prototype chain, so it is true for `toString`, `constructor`, " +
  "`hasOwnProperty` and `__proto__` on any object, whatever it was declared to " +
  "hold. " +
  REMEDY;

const HAS_OWN_PROPERTY_MESSAGE =
  "`value.hasOwnProperty(key)` calls a method THROUGH the object being " +
  "questioned, so it throws on a null-prototype object and answers whatever a " +
  "shadowing own property says. Call `Object.hasOwn(value, key)`, or make the " +
  "receiver a `Map`.";

const STRING_KEYED_DICTIONARY_MESSAGE =
  "A plain object keyed by `string` answers to `toString`, `constructor`, " +
  "`hasOwnProperty` and `__proto__` whatever it was declared to hold — so a read " +
  "returns a truthy `Function` where the author's `?? []` or `=== undefined` " +
  "guard expected nothing, and a write under `__proto__` sets the PROTOTYPE " +
  "instead of adding a member. Both are silent. " +
  REMEDY +
  " To build a plain object that has to stay JSON, use `Object.fromEntries(pairs)`, " +
  "which DEFINES each member instead of assigning it. A dictionary keyed by a " +
  "closed union — `Record<SyncProperty, T>` — is total and is deliberately not " +
  "restricted here.";

/**
 * `(TABLE as Record<string, X>)[key]`, and the same move spelled through
 * `as unknown as`.
 *
 * A cast is exactly what an author reaches for when the key is WIDER than the
 * table's own keys — which is to say precisely when the key is untrusted, since
 * a key already narrowed to the table's union needs no cast and TypeScript
 * accepts it as it stands. Both of the wire-reachable defects this rule was
 * written for were written in this form, and a selector matching only bare
 * identifiers would have found neither.
 *
 * A literal key is excluded: it names one member the author wrote down, which is
 * neither untrusted nor able to be a prototype name by accident. That exclusion
 * takes every numeric index out of scope for free.
 */
const WIDENING_CAST_INDEX_SELECTOR =
  'MemberExpression[computed=true][object.type="TSAsExpression"][property.type!="Literal"]';

/**
 * `k in TABLE`, where `k` is not a literal.
 *
 * The literal exclusion is what keeps TypeScript's narrowing idiom — `'node' in
 * change`, `'clipsContent' in handle` — out of scope. That form asks about a name
 * the author wrote, against a host object rather than a table, and it is the
 * language's supported way to narrow a union.
 *
 * Not scoped to a table name, because a computed `in` has no safe form: whatever
 * the right-hand side is called, the question is one the prototype chain answers.
 */
const IN_OPERATOR_SELECTOR = 'BinaryExpression[operator="in"][left.type!="Literal"]';

/**
 * `value.hasOwnProperty(key)`.
 *
 * `Object.prototype.hasOwnProperty.call(value, key)` is deliberately NOT matched
 * — its callee property is `call` — because that form is the correct one for a
 * receiver that may not inherit the method. `Object.hasOwn` is preferred to both.
 */
const HAS_OWN_PROPERTY_SELECTOR = 'CallExpression[callee.property.name="hasOwnProperty"]';

/**
 * A plain object DECLARED as a dictionary whose keys are `string`, and
 * initialized as an object literal. Not one minted by a cast — see the note
 * below the selectors for the measurement that settled that.
 *
 * This one selector carries BOTH the read half and the computed-assignment half,
 * and stating it at the declaration rather than at each use is a deliberate
 * correction to the obvious design rather than a softening of it.
 *
 * At the use site the safe and the unsafe are IDENTICAL. `SYNC_PROPERTY_CAPABILITY[name]`
 * where `name` is one of twenty-seven literal property names is total — the
 * compiler proves it and no prototype name can be that key — while
 * `SCALAR_SETTERS[prop]` where the table is `Record<string, ScalarSetter>` is the
 * defect, and the two lines look the same. The difference is entirely in how each
 * table was declared. A rule that flagged both would be wrong half the time,
 * which is how a rule acquires disable comments and stops existing.
 *
 * The same is true of the assignment half, and more sharply, because an
 * accumulator has no naming convention to key on — `members`, `result`, `nodes`,
 * `values`. Unscoped, a use-site rule flags `bag[property] = value` where `bag`
 * is `{ [K in SyncProperty]?: T }`, a write that cannot be wrong. Its
 * declaration, though, says which it is: an accumulator that will receive keys it
 * did not choose is `Record<string, T>`, and one that will not is written over a
 * closed union. The worst of the live defects — a wire value accumulated into
 * `const members: Record<string, SyncPropertyValue> = {}`, whose `__proto__` key
 * became the accumulator's PROTOTYPE, so the value silently lost a member and
 * gained an inherited one, and a comparison two modules away then called two
 * genuinely different paint sets equal — is caught on its first line.
 *
 * What it does NOT reach, stated rather than glossed: a value TYPED as a narrow
 * union that nothing validated at runtime. `PENPOT_PERMISSIONS[p]` with `p:
 * PermissionName`, read off a plugin manifest no parser checked, is total to the
 * compiler and untrue at runtime. That is a validation gap, and it wants a
 * parser rather than a lookup rule; no syntactic rule can tell the two apart.
 *
 * The declarator must also INITIALIZE an object literal, which is what makes the
 * selector about a dictionary rather than about a type. `Record<string, unknown>`
 * as a type-predicate target (`value is Record<string, unknown>`), as a function
 * parameter, or as the JSON-value type a wire format is defined in, is a
 * statement about a SHAPE — nothing is being looked up in it and nothing is being
 * accumulated into it, so restricting it would be noise that buys nothing.
 */
const STRING_KEYED_DICTIONARY_SELECTORS = [
  'VariableDeclarator[init.type="ObjectExpression"] > Identifier > TSTypeAnnotation TSTypeReference[typeName.name="Record"] > TSTypeParameterInstantiation > TSStringKeyword:first-child',
  'VariableDeclarator[init.type="ObjectExpression"] > Identifier > TSTypeAnnotation TSIndexSignature > Identifier > TSTypeAnnotation > TSStringKeyword',
];

/*
 * `const fields = value as Record<string, T>` — a dictionary minted by a CAST
 * and then bound to a name — is deliberately NOT matched, and this is the one
 * place the rule's boundary was previously described wrongly rather than
 * narrowly. The docblock above used to claim the dictionary was matched "as a
 * declared TYPE and as a CAST TARGET"; both selectors are rooted at
 * `VariableDeclarator[init.type="ObjectExpression"]`, a cast init is a
 * `TSAsExpression`, and no cast-target selector was ever written. This
 * package's README repeated the claim as "declared or cast", and the agent rule
 * generated from that README repeated it again — one sentence, three copies, no
 * test anywhere able to disagree with any of them.
 *
 * The selector was then built and MEASURED across all three guarded trees
 * before the claim was resolved either way. It found six live instances and
 * every one of them was a false positive:
 *
 *   - `figma-client/source/main.ts` casts a LIVE FIGMA NODE to write named
 *     properties onto it, under a key the frame parser has already checked
 *     against the closed sync-property vocabulary;
 *   - `properties/tolerance.ts` casts two parsed values (twice) and gates every
 *     read through them with `Object.hasOwn`, with a comment saying why;
 *   - `universal-plugin`'s `image.ts` and `variable.ts` cast `unknown` inside a
 *     type guard and read literal keys, or keys off a hand-written const array;
 *   - the product port's live-gesture path casts a node's transform and gates
 *     every read with `LIVE_PROPERTIES.has(property)`, a `Set`.
 *
 * Precision matters more than reach for this rule, and that is a measured
 * position rather than a preference: the same trade turned an unscoped
 * assignment rule from 47 hits to 6 while keeping every real finding, on the
 * argument that a rule wrong half the time collects disable comments and stops
 * existing. A selector wrong SIX times out of six would arrive already eroded.
 * Worse, the remedy it would have to print is impossible at five of the six —
 * a live host node cannot be made a `Map`, and neither can a value that has
 * already been parsed.
 *
 * The form the docblock's own example named — an INLINE cast, `(handle as
 * unknown as Record<string, unknown>)[key]` — IS caught, in both directions,
 * by {@link WIDENING_CAST_INDEX_SELECTOR}. It is caught at the USE rather than
 * at a declaration, which is the better place for a cast, because the key is
 * right there to be looked at. What escapes is only the two-statement spelling,
 * and it is committed as an explicit `valid` case in the fixture corpus so the
 * boundary is an artifact somebody has to edit rather than a sentence nobody
 * checked.
 */

/**
 * A flat-config block guarding `files` — paths relative to the package root, in
 * the usual glob form — against the prototype chain.
 *
 * One list, like `transform-guard`'s, and for the same reason: the substance is
 * repo-wide and only the package knows which of its files handle keys somebody
 * else chose. It may GROW as a file is migrated; it must never shrink, because a
 * file leaving it means the migration regressed.
 *
 * Reported under this guard's OWN rule id, so a package composing it beside
 * `transform-guard` gets both rather than whichever ESLint merged last. An
 * `eslint-disable` comment must therefore name `prototype-chain/restricted-syntax`;
 * one naming `no-restricted-syntax` disables nothing.
 *
 * @param {string[]} files
 * @returns {import("eslint").Linter.Config}
 */
export function canonicalPrototypeChainGuard(files) {
  const syntax = restrictedSyntaxUnder(PROTOTYPE_CHAIN_GUARD_NAMESPACE, [
    { selector: WIDENING_CAST_INDEX_SELECTOR, message: COMPUTED_READ_MESSAGE },
    ...STRING_KEYED_DICTIONARY_SELECTORS.map((selector) => ({
      selector,
      message: STRING_KEYED_DICTIONARY_MESSAGE,
    })),
    { selector: IN_OPERATOR_SELECTOR, message: IN_OPERATOR_MESSAGE },
    { selector: HAS_OWN_PROPERTY_SELECTOR, message: HAS_OWN_PROPERTY_MESSAGE },
  ]);

  return { files, plugins: syntax.plugins, rules: syntax.rules };
}
