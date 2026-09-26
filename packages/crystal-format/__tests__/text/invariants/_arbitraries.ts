import { fc } from '@fast-check/vitest';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { perCornerValue, uniformValue } from '@repo/shared';
import { attrsFromComponents } from '../../../src/model/attrs';
import { emptyDocument, withNode } from '../../../src/model/document';
import type { CrystalDocument, CrystalNode, CrystalTextDoc, CrystalTokenSet, CrystalThemeGroup } from '../../../src/model/types';
import { canonicalizeTextDoc } from '../../../src/text/richText';

const finite = (min: number, max: number) => fc.double({ min, max, noNaN: true, noDefaultInfinity: true });
const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`);
/**
 * A color channel already sitting on `canonicalNumber`'s own 4-decimal grid
 * (`model/numbers.ts`, `PRECISION = 1e4`). A raw `finite(0, 1)` channel can
 * land on a subnormal double (`5e-324` was one observed counterexample):
 * `fillSpec.read` decides NOT to hex-collapse a fill by round-tripping that
 * RAW, uncanonicalized color through 8-bit hex, correctly finds the subnormal
 * doesn't survive it, and returns the fills array — but `attrsFromComponents`
 * then canonicalizes every printed number, rounding that same subnormal to
 * exactly `0`. The array this arbitrary hands `applyPatch` therefore encodes
 * a color `fromWorkspace` could never itself produce: writing `{ r: 0, g: 0,
 * b: 0 }` back through the engine and reading it again passes `hexRoundTrips`
 * and collapses to `"#000000"`, so the round trip the invariant checks fails
 * on a value neither side of `applyPatch` would ever generate. Generating
 * channels pre-snapped to the grid `attrsFromComponents` normalizes to makes
 * the collapse decision and the canonicalized output agree unconditionally.
 */
const colorChannel = fc.integer({ min: 0, max: 10000 }).map((n) => n / 10000);
const rgba = fc.record({ r: colorChannel, g: colorChannel, b: colorChannel, a: fc.constantFrom(1, 0.5, 0.25) });
const idArb = fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/);
const nameArb = fc.string({ maxLength: 12 });
/**
 * A name the engine's Token Set / Token Theme / Token Theme Group validators
 * (`validateSetName` / `validateName`) always accept: non-empty, no `{`, `}`,
 * `\` or `/`, so it can never land on a folder-segment-empty or reserved-
 * character rejection regardless of which of those three validators reads it.
 * `nameArb`'s unrestricted `fc.string()` produced exactly that — an empty
 * string reached `store.addSet` and failed `validateSetName` with
 * `Set name folder segments cannot be empty` — so token/theme/group names use
 * this instead; a plain node's display name has no such engine validation and
 * keeps `nameArb`.
 */
const safeNameArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _-]{0,11}$/);

const NODE_TYPES: readonly NodeType[] = ['frame', 'rect', 'ellipse', 'text', 'line', 'star'];

/** Attributes are derived from a real engine node so every generated value is one the engine accepts. */
const attrsArb = (type: NodeType, name: string) =>
  fc
    .record({
      x: finite(-1e4, 1e4),
      y: finite(-1e4, 1e4),
      width: finite(0, 1e4),
      height: finite(0, 1e4),
      rotation: finite(-360, 360),
      opacity: finite(0, 1),
      fills: fc.option(fc.array(rgba, { maxLength: 2 }), { nil: undefined }),
      radius: fc.option(fc.oneof(finite(0, 50), fc.tuple(finite(0, 50), finite(0, 50), finite(0, 50), finite(0, 50))), { nil: undefined }),
    })
    .map(({ x, y, width, height, rotation, opacity, fills, radius }) => {
      const node = createNode(type, {
        transform: { x, y, width, height, rotation },
        appearance: { opacity },
        ...(fills === undefined ? {} : { fills: { fills: fills.map((c) => solidFill(c)) } }),
        ...(radius === undefined
          ? {}
          : {
              cornerRadius: {
                cornerRadius:
                  typeof radius === 'number'
                    ? uniformValue(radius)
                    : perCornerValue({ topLeft: radius[0], topRight: radius[1], bottomRight: radius[2], bottomLeft: radius[3] }),
              },
            }),
      });
      return attrsFromComponents(type, name, node.components);
    });

const markArb = fc.oneof(
  fc.constant({ type: 'fontWeight', attrs: { value: 700, tokenRef: null } }),
  fc.constant({ type: 'fontStyle', attrs: { value: 'italic', tokenRef: null } }),
  fc.constantFrom('underline', 'strike', 'underline-strike').map((value) => ({ type: 'textDecoration', attrs: { value, tokenRef: null } })),
  fc
    .tuple(fc.integer({ min: 6, max: 96 }), fc.option(fc.constant('{type.size}'), { nil: null }))
    .map(([value, tokenRef]) => ({ type: 'fontSize', attrs: { value, tokenRef } })),
  hex.map((value) => ({ type: 'color', attrs: { value, tokenRef: null } })),
  fc.integer({ min: -5, max: 20 }).map((value) => ({ type: 'letterSpacing', attrs: { value: { unit: 'px', value }, tokenRef: null } })),
  fc.constant({ type: 'hyperlink', attrs: { value: { type: 'url', value: 'https://x.y' }, tokenRef: null } }),
);

const runArb = fc.record({
  type: fc.constant('text'),
  text: fc.string({ minLength: 1, maxLength: 20 }),
  marks: fc.uniqueArray(markArb, { maxLength: 3, selector: (m) => m.type }),
});

const paragraphArb = fc.record({
  type: fc.constant('paragraph'),
  attrs: fc.record({ textAlign: fc.constantFrom('left', 'center', 'right', 'justify'), paragraphSpacing: fc.integer({ min: 0, max: 40 }), paragraphIndent: fc.integer({ min: 0, max: 40 }) }),
  content: fc.array(runArb, { maxLength: 4 }),
});

const listArb = fc.record({
  type: fc.constantFrom('bullet_list', 'ordered_list'),
  attrs: fc.constant({}),
  content: fc.array(
    fc.record({
      type: fc.constant('list_item'),
      attrs: fc.record({ listStyle: fc.constantFrom(null, 'dash', 'decimal'), listSpacing: fc.integer({ min: 0, max: 8 }) }),
      content: fc.array(paragraphArb, { minLength: 1, maxLength: 2 }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
});

export const textDocArb: fc.Arbitrary<CrystalTextDoc> = fc
  .array(fc.oneof({ weight: 4, arbitrary: paragraphArb }, { weight: 1, arbitrary: listArb }), { minLength: 1, maxLength: 4 })
  .map((content) => canonicalizeTextDoc({ type: 'doc', content }));

const tokenSetArb: fc.Arbitrary<CrystalTokenSet> = fc.record({
  id: idArb,
  name: safeNameArb,
  status: fc.constantFrom('enabled', 'reference-only', 'disabled'),
  tokens: fc
    .uniqueArray(
      fc.oneof(
        fc.tuple(fc.stringMatching(/^[a-z]+(\.[a-z]+){0,2}$/), hex).map(([path, source]) => ({ path, type: 'color' as const, value: { type: 'color' as const, source } })),
        fc
          .tuple(fc.stringMatching(/^[a-z]+(\.[a-z]+){0,2}$/), fc.integer({ min: 0, max: 64 }))
          .map(([path, n]) => ({ path, type: 'dimension' as const, value: { type: 'dimension' as const, source: `${n}px` }, description: 'd' })),
      ),
      { maxLength: 4, selector: (t) => t.path },
    )
    .map((tokens) => [...tokens].sort((a, b) => (a.path < b.path ? -1 : 1))),
});

/**
 * A theme group whose one theme references `setId` — the caller passes an id from the
 * SAME generated document's `tokenSets` so a theme never references a set that does not
 * exist there. See the Ruling 2 note in the task brief: a theme's set references are
 * validated against the real engine, so a hardcoded 'core' id would fail whenever the
 * generated `tokenSets` happened not to contain one.
 */
const themeGroupArb = (setId: string): fc.Arbitrary<CrystalThemeGroup> =>
  fc.record({ id: idArb, name: safeNameArb }).map(({ id, name }) => ({
    id,
    name,
    activeThemeId: 'light',
    themes: [{ id: 'light', name: 'Light', sets: { [setId]: 'enabled' as const } }],
  }));

/** A document with 1–2 pages and a random forest of up to 12 nodes; parents are always earlier nodes on the same page. */
export const documentArb: fc.Arbitrary<CrystalDocument> = fc
  .record({
    baseFontSize: fc.constantFrom(14, 16, 18),
    pageNames: fc.array(nameArb, { minLength: 1, maxLength: 2 }),
    // Unique by `id` alone would still let two sets land on the identical
    // `name` (drawn independently), which `store.addSet` rejects as a
    // `TokenSetNameConflict` — so any repeat is disambiguated by suffixing
    // the set's own id, deterministically and within `validateSetName`'s
    // legal character set.
    tokenSets: fc.uniqueArray(tokenSetArb, { maxLength: 2, selector: (s) => s.id }).map((sets) => {
      const seenNames = new Set<string>();
      return sets.map((set) => {
        let name = set.name;
        while (seenNames.has(name)) name = `${name}-${set.id}`;
        seenNames.add(name);
        return name === set.name ? set : { ...set, name };
      });
    }),
    ids: fc.uniqueArray(idArb, { minLength: 0, maxLength: 12 }),
  })
  .chain(({ baseFontSize, pageNames, tokenSets, ids }) => {
    // A theme group may only reference a token set id that exists in THIS document —
    // no theme groups at all when there are no sets to reference.
    const themeGroupsArb: fc.Arbitrary<readonly CrystalThemeGroup[]> =
      tokenSets.length === 0 ? fc.constant([]) : fc.option(themeGroupArb(tokenSets[0]!.id), { nil: undefined }).map((g) => (g ? [g] : []));
    return themeGroupsArb.chain((themeGroups) =>
      fc
        .tuple(
          fc.array(fc.constantFrom(...NODE_TYPES), { minLength: ids.length, maxLength: ids.length }),
          fc.array(fc.nat(), { minLength: ids.length, maxLength: ids.length }),
          fc.array(fc.nat(), { minLength: ids.length, maxLength: ids.length }),
          fc.array(nameArb, { minLength: ids.length, maxLength: ids.length }),
          fc.array(textDocArb, { minLength: ids.length, maxLength: ids.length }),
        )
        .chain(([types, parentHints, pageHints, names, texts]) =>
          fc.tuple(...ids.map((_, i) => attrsArb(types[i]!, names[i]!))).map((attrList) => {
            const pages = pageNames.map((name, i) => ({ id: `p${i}`, name }));
            let doc: CrystalDocument = { ...emptyDocument(), baseFontSize, pages, tokenSets, themeGroups };
            const placed: CrystalNode[] = [];
            ids.forEach((id, i) => {
              const type = types[i]!;
              // pick a parent among earlier CONTAINER nodes on some page, or a page root
              const containers = placed.filter((n) => n.type === 'frame');
              const slot = parentHints[i]! % (containers.length + 1);
              const parent = slot === containers.length ? null : containers[slot]!;
              const pageId = parent ? parent.pageId : pages[pageHints[i]! % pages.length]!.id;
              const node: CrystalNode = { id, type, pageId, parentId: parent ? parent.id : null, attrs: attrList[i]!, text: type === 'text' ? texts[i]! : null };
              doc = withNode(doc, node);
              placed.push(node);
            });
            return doc;
          }),
        ),
    );
  });
