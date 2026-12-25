import { fc } from '@fast-check/vitest';
import {
  BEHAVIOR_KINDS,
  MAX_PROTOTYPE_DELAY_MS,
  MAX_PROTOTYPE_DURATION_MS,
  MAX_PROTOTYPE_FLOW_NAME_LENGTH,
  PROTOTYPE_DIRECTIONS,
  PROTOTYPE_EASINGS,
  PROTOTYPE_OVERLAY_POSITIONS,
  createNode,
  normalizeTransformForWrite,
  type BehaviorEntry,
  type BehaviorParam,
  type BehaviorParamUnit,
  type NodeComponents,
  type PrototypeAction,
  type PrototypeComponent,
  type PrototypeTransition,
  type PrototypeTrigger,
  type NodeType,
} from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  createDefaultStroke,
  solidFill,
  hexToRgba,
  type Effect,
  type Fill,
  type ProgramDefinition,
  type ProgramInputValue,
  type RGBA,
} from '@repo/paint';
import { perCornerValue, uniformValue } from '@repo/shared';
import { applyPatchToModel } from '../../../src/diff/applyToModel';
import type { CrystalPatchOp } from '../../../src/diff/patch';
import {
  attrsFromComponents,
  componentsFromAttrs,
} from '../../../src/model/attrs';
import {
  canonicalProgramDefinition,
  programsById,
} from '../../../src/model/programs';
import {
  childrenOf,
  documentPrograms,
  emptyDocument,
  parentKey,
  withNode,
} from '../../../src/model/document';
import type {
  CrystalAttrs,
  CrystalDocument,
  CrystalNode,
  CrystalTextDoc,
  CrystalThemeGroup,
  CrystalToken,
  CrystalTokenSet,
} from '../../../src/model/types';
import { canonicalizeTextDoc } from '../../../src/text/richText';

/**
 * Vitest timeout for a document-level property: a full run of generated documents
 * takes seconds and runs alongside every other test file, so vitest's 5 s default is
 * not a budget these properties can be held to.
 */
export const PROPERTY_TIMEOUT_MS = 20_000;

const finite = (min: number, max: number) =>
  fc.double({ min, max, noNaN: true, noDefaultInfinity: true });
const hex = fc
  .integer({ min: 0, max: 0xffffff })
  .map((n) => `#${n.toString(16).padStart(6, '0')}`);
const rgba = fc.record({
  r: finite(0, 1),
  g: finite(0, 1),
  b: finite(0, 1),
  a: fc.constantFrom(1, 0.5, 0.25),
});
const idArb = fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/);
const nameArb = fc.string({ maxLength: 12 });
/**
 * A name the engine's Token Set / Token Theme / Token Theme Group validators
 * (`validateSetName` / `validateName`) always accept: non-empty, no `{`, `}`,
 * `\` or `/`, so it can never land on a folder-segment-empty or reserved-
 * character rejection regardless of which of those three validators reads it.
 * `nameArb`'s unrestricted `fc.string()` produced exactly that (an empty
 * string reached `store.addSet` and failed `validateSetName` with
 * `Set name folder segments cannot be empty`) so token/theme/group names use
 * this instead; a plain node's display name has no such engine validation and
 * keeps `nameArb`.
 */
const safeNameArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _-]{0,11}$/);

/**
 * What a generated node IS. Most kinds are an engine `NodeType`; `instance` and
 * `componentSet` are frames carrying that marker component. Both marker kinds are only
 * ever LEAVES: an instance accepts no children (`acceptsChildren: 'none'`), and a component
 * set may only hold its own variants; a cross-node relation (`componentSet` / `component`
 * validators in `canAcceptChildInGraph`) this generator does not build, so variants are
 * not generated at all. A `section` is only ever a page root: its `allowedParentTypes` is
 * `['section']`, and nesting sections is not exercised.
 */
type NodeKind =
  | 'frame'
  | 'group'
  | 'section'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'line'
  | 'star'
  | 'image'
  | 'path'
  | 'instance'
  | 'componentSet';

const KIND_TYPE: Readonly<Record<NodeKind, NodeType>> = {
  frame: 'frame',
  group: 'group',
  section: 'section',
  rect: 'rect',
  ellipse: 'ellipse',
  text: 'text',
  line: 'line',
  star: 'star',
  image: 'image',
  path: 'path',
  instance: 'frame',
  componentSet: 'frame',
};

const KINDS: readonly NodeKind[] = Object.keys(KIND_TYPE) as NodeKind[];
const LEAF_KINDS: readonly NodeKind[] = [
  'rect',
  'ellipse',
  'text',
  'line',
  'star',
  'image',
  'path',
  'instance',
  'componentSet',
];

/** A node that may hold children in a generated document: a plain frame, a group or a section. */
function isContainer(node: CrystalNode): boolean {
  if (node.type === 'section' || node.type === 'group') return true;
  return (
    node.type === 'frame' &&
    node.attrs.of === undefined &&
    node.attrs.axes === undefined &&
    node.attrs.defaultVariant === undefined &&
    node.attrs.variant === undefined
  );
}

const strokeArb = fc.record({
  color: rgba,
  weight: finite(0, 12),
  position: fc.constantFrom('inside', 'outside', 'center') as fc.Arbitrary<
    'inside' | 'outside' | 'center'
  >,
});
const programInputsArb: fc.Arbitrary<Record<string, ProgramInputValue>> =
  fc.dictionary(
    fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,7}$/),
    fc.oneof(
      finite(-100, 100),
      fc.boolean(),
      fc.array(finite(0, 1), { minLength: 2, maxLength: 4 }),
    ),
    { maxKeys: 3 },
  );
const programFillArb: fc.Arbitrary<Fill> = fc
  .record({
    programId: idArb,
    inputs: programInputsArb,
    opacity: fc.constantFrom(1, 0.5),
  })
  .map(({ programId, inputs, opacity }) => ({
    paint: { type: 'program' as const, programId, inputs },
    opacity,
    visible: true,
  }));
const fillItemArb: fc.Arbitrary<Fill> = fc.oneof(
  { weight: 4, arbitrary: rgba.map((c) => solidFill(c)) },
  { weight: 1, arbitrary: programFillArb },
);
const programEffectArb: fc.Arbitrary<Effect> = fc
  .record({ programId: idArb, inputs: programInputsArb, visible: fc.boolean() })
  .map(({ programId, inputs, visible }) => ({
    type: 'program' as const,
    programId,
    inputs,
    visible,
  }));
const shadowEffectArb: fc.Arbitrary<Effect> = fc
  .record({
    color: rgba,
    x: finite(-20, 20),
    y: finite(-20, 20),
    radius: finite(0, 30),
    spread: finite(0, 10),
    type: fc.constantFrom('dropShadow', 'innerShadow') as fc.Arbitrary<
      'dropShadow' | 'innerShadow'
    >,
  })
  .map(({ color, x, y, radius, spread, type }) => ({
    type,
    visible: true,
    color: color as RGBA,
    offset: { x, y },
    radius,
    spread,
  }));
const effectArb: fc.Arbitrary<Effect> = fc.oneof(
  { weight: 4, arbitrary: shadowEffectArb },
  { weight: 1, arbitrary: programEffectArb },
);
const layoutChildArb = fc.record({
  horizontal: fc.constantFrom('fixed', 'hug', 'fill') as fc.Arbitrary<
    'fixed' | 'hug' | 'fill'
  >,
  vertical: fc.constantFrom('fixed', 'hug', 'fill') as fc.Arbitrary<
    'fixed' | 'hug' | 'fill'
  >,
  absolute: fc.boolean(),
  minW: fc.option(fc.integer({ min: 0, max: 200 }), { nil: undefined }),
  wrapBasis: fc.option(fc.integer({ min: 0, max: 400 }), { nil: undefined }),
});
const constraintArb = fc.constantFrom(
  'min' as const,
  'max' as const,
  'center' as const,
  'stretch' as const,
  'scale' as const,
);
const constraintsArb = fc.record({
  horizontal: constraintArb,
  vertical: constraintArb,
});
const flexLayoutArb = fc.record({
  direction: fc.constantFrom('horizontal', 'vertical') as fc.Arbitrary<
    'horizontal' | 'vertical'
  >,
  gap: fc.integer({ min: 0, max: 40 }),
  padding: fc.integer({ min: 0, max: 40 }),
  wrap: fc.constantFrom('none', 'per-line', 'equal') as fc.Arbitrary<
    'none' | 'per-line' | 'equal'
  >,
});
const subPathArb = fc
  .array(fc.tuple(finite(0, 100), finite(0, 100)), {
    minLength: 2,
    maxLength: 4,
  })
  .chain((points) =>
    fc.boolean().map((closed) => ({
      vertices: points.map(([x, y]) => ({
        x,
        y,
        handleIn: null,
        handleOut: null,
        vertexType: 'straight' as const,
      })),
      closed,
    })),
  );

/**
 * Behavior code is markup, so it is drawn mostly from the characters that could
 * break the text format if printed raw (`<`, `>`, `/`, quotes, backslashes,
 * braces) plus a few ordinary letters, so `</Text>`, `</Crystal>` and `{…}`
 * sequences appear routinely.
 */
const codeArb = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.string({
      unit: fc.constantFrom(
        '<',
        '>',
        '/',
        '"',
        "'",
        '\\',
        '{',
        '}',
        ' ',
        '\n',
        'a',
        'T',
        'e',
        'x',
        't',
        '=',
        ';',
        '&',
      ),
      maxLength: 40,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      '</Text>',
      '<div class="a">b</div>',
      'a\n"b"\\c',
      '</Crystal>',
      '&lt;',
    ),
  },
);
/** A finite number the format prints exactly (at most 4 decimals). */
const paramNumberArb = fc
  .integer({ min: -1_000_000, max: 1_000_000 })
  .map((n) => n / 100);
const paramKeyArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,6}$/);
const paramLabelArb = codeArb.filter(
  (label) => label.trim().length > 0 && label.length <= 40,
);
const selectOptionArb = fc.constantFrom(
  'ease-out',
  'linear',
  'cubic-bezier(0.2, 0, 0, 1)',
  'spring',
  '50%',
);
const behaviorParamArb = (key: string): fc.Arbitrary<BehaviorParam> =>
  fc.oneof(
    fc
      .record(
        {
          label: paramLabelArb,
          bounds: fc
            .tuple(paramNumberArb, paramNumberArb, paramNumberArb)
            .map((n) => [...n].sort((x, y) => x - y)),
          unit: fc.constantFrom('px', 'ms', 's', '%', 'deg', ''),
          bounded: fc.boolean(),
          step: fc.integer({ min: 1, max: 100 }).map((n) => n / 10),
        },
        { requiredKeys: ['label', 'bounds', 'bounded'] },
      )
      .map(({ label, bounds, unit, bounded, step }): BehaviorParam => ({
        key,
        label,
        type: 'number',
        value: bounds[1]!,
        ...(unit === undefined ? {} : { unit: unit as BehaviorParamUnit }),
        ...(bounded ? { min: bounds[0]!, max: bounds[2]! } : {}),
        ...(step === undefined ? {} : { step }),
      })),
    fc
      .record({
        label: paramLabelArb,
        value: fc.constantFrom('#FF8800', '#00000080', '#abcdef'),
      })
      .map(({ label, value }): BehaviorParam => ({
        key,
        label,
        type: 'color',
        value,
      })),
    fc
      .record({
        label: paramLabelArb,
        options: fc.uniqueArray(selectOptionArb, {
          minLength: 1,
          maxLength: 4,
        }),
      })
      .chain(({ label, options }) =>
        fc.constantFrom(...options).map((value): BehaviorParam => ({
          key,
          label,
          type: 'select',
          value,
          options,
        })),
      ),
    fc
      .record({ label: paramLabelArb, value: fc.boolean() })
      .map(({ label, value }): BehaviorParam => ({
        key,
        label,
        type: 'toggle',
        value,
      })),
  );
const behaviorParamsArb: fc.Arbitrary<readonly BehaviorParam[]> = fc
  .uniqueArray(paramKeyArb, { maxLength: 3 })
  .chain((keys) => fc.tuple(...keys.map(behaviorParamArb)));
const descriptionArb = codeArb.filter(
  (text) => text.length > 0 && text.trim() === text,
);

const behaviorEntryArb: fc.Arbitrary<Omit<BehaviorEntry, 'id'>> = fc.record(
  {
    kind: fc.constantFrom(...BEHAVIOR_KINDS),
    title: codeArb,
    enabled: fc.boolean(),
    description: descriptionArb,
    params: behaviorParamsArb,
    css: codeArb,
    js: codeArb,
    html: codeArb,
    navigate: idArb.map((frameId) => ({ frameId })),
  },
  { requiredKeys: ['kind', 'title', 'enabled'] },
);
/** At least one entry: an empty list prints nothing and reads back as no component. */
const behaviorArb: fc.Arbitrary<readonly BehaviorEntry[]> = fc
  .uniqueArray(idArb, { minLength: 1, maxLength: 3 })
  .chain((ids) =>
    fc
      .tuple(...ids.map(() => behaviorEntryArb))
      .map((entries) =>
        entries.map((entry, index) => ({ ...entry, id: ids[index]! })),
      ),
  );

const prototypeTransitionArb: fc.Arbitrary<PrototypeTransition> = fc.oneof(
  fc.record({
    kind: fc.constantFrom('instant' as const, 'dissolve' as const),
    durationMs: fc.integer({ min: 0, max: MAX_PROTOTYPE_DURATION_MS }),
    easing: fc.constantFrom(...PROTOTYPE_EASINGS),
  }),
  fc.record(
    {
      kind: fc.constantFrom('slide-in' as const, 'push' as const),
      direction: fc.constantFrom(...PROTOTYPE_DIRECTIONS),
      durationMs: fc.integer({ min: 0, max: MAX_PROTOTYPE_DURATION_MS }),
      easing: fc.constantFrom(...PROTOTYPE_EASINGS),
    },
    { requiredKeys: ['kind', 'durationMs', 'easing'] },
  ),
);
const prototypeTriggerArb: fc.Arbitrary<PrototypeTrigger> = fc.oneof(
  fc.constant({ kind: 'click' as const }),
  fc.record({
    kind: fc.constant('after-delay' as const),
    delayMs: fc.integer({ min: 0, max: MAX_PROTOTYPE_DELAY_MS }),
  }),
);
const prototypeActionArb: fc.Arbitrary<PrototypeAction> = fc.oneof(
  fc.record({
    kind: fc.constant('navigate' as const),
    frameId: idArb,
    transition: prototypeTransitionArb,
  }),
  fc.record({
    kind: fc.constantFrom('back' as const, 'close-overlay' as const),
  }),
  fc.record({
    kind: fc.constant('open-overlay' as const),
    frameId: idArb,
    position: fc.constantFrom(...PROTOTYPE_OVERLAY_POSITIONS),
    closeOnOutsideClick: fc.boolean(),
    transition: prototypeTransitionArb,
  }),
);
/** A non-empty component: an empty one prints nothing and reads back as no component. */
const prototypeArb: fc.Arbitrary<PrototypeComponent> = fc
  .record({
    ids: fc.uniqueArray(idArb, { maxLength: 3 }),
    flowName: fc.option(
      codeArb.filter(
        (name) =>
          name.length > 0 &&
          name.length <= MAX_PROTOTYPE_FLOW_NAME_LENGTH &&
          name.trim() === name,
      ),
      { nil: undefined },
    ),
  })
  .filter(({ ids, flowName }) => ids.length > 0 || flowName !== undefined)
  .chain(({ ids, flowName }) =>
    fc
      .tuple(
        ...ids.map(() => fc.tuple(prototypeTriggerArb, prototypeActionArb)),
      )
      .map((pairs) => ({
        interactions: pairs.map(([trigger, action], index) => ({
          id: ids[index]!,
          trigger,
          action,
        })),
        ...(flowName === undefined ? {} : { flowStart: { name: flowName } }),
      })),
  );

/** Attributes are derived from a real engine node so every generated value is one the engine accepts. */
const attrsArb = (kind: NodeKind, name: string): fc.Arbitrary<CrystalAttrs> => {
  const type = KIND_TYPE[kind];
  return fc
    .record({
      x: finite(-1e4, 1e4),
      y: finite(-1e4, 1e4),
      width: finite(0, 1e4),
      height: finite(0, 1e4),
      rotation: finite(-360, 360),
      opacity: finite(0, 1),
      fills: fc.option(fc.array(fillItemArb, { maxLength: 2 }), {
        nil: undefined,
      }),
      strokes: fc.option(fc.array(strokeArb, { maxLength: 2 }), {
        nil: undefined,
      }),
      effects: fc.option(fc.array(effectArb, { minLength: 1, maxLength: 2 }), {
        nil: undefined,
      }),
      radius: fc.option(
        fc.oneof(
          finite(0, 50),
          fc.tuple(finite(0, 50), finite(0, 50), finite(0, 50), finite(0, 50)),
        ),
        { nil: undefined },
      ),
      layoutChild: fc.option(layoutChildArb, { nil: undefined }),
      constraints: fc.option(constraintsArb, { nil: undefined }),
      flexLayout: fc.option(flexLayoutArb, { nil: undefined }),
      fit: fc.constantFrom('fill', 'contain', 'cover') as fc.Arbitrary<
        'fill' | 'contain' | 'cover'
      >,
      subPaths: fc.array(subPathArb, { minLength: 1, maxLength: 2 }),
      fillRule: fc.constantFrom('nonzero', 'evenodd') as fc.Arbitrary<
        'nonzero' | 'evenodd'
      >,
      ref: idArb,
      // Rarer than the other options (1 in 5): behavior entries carry the longest
      // strings in a node, and the diff / merge3 / applyPatch properties pay for them per run.
      behavior: fc.option(behaviorArb, { nil: undefined, freq: 4 }),
      prototype: fc.option(prototypeArb, { nil: undefined, freq: 4 }),
    })
    .map(
      ({
        x,
        y,
        width,
        height,
        rotation,
        opacity,
        fills,
        strokes,
        effects,
        radius,
        layoutChild,
        constraints,
        flexLayout,
        fit,
        subPaths,
        fillRule,
        ref,
        behavior,
        prototype,
      }) => {
        const extra: Partial<NodeComponents> = {};
        if (fills !== undefined) extra.fills = { fills };
        if (strokes !== undefined) {
          extra.strokes = {
            strokes: strokes.map((s) => ({
              ...createDefaultStroke(),
              paint: { type: 'solid' as const, color: s.color },
              weight: uniformValue(s.weight),
              position: s.position,
            })),
          };
        }
        if (effects !== undefined) extra.effects = { effects };
        if (radius !== undefined) {
          extra.cornerRadius = {
            cornerRadius:
              typeof radius === 'number'
                ? uniformValue(radius)
                : perCornerValue({
                    topLeft: radius[0],
                    topRight: radius[1],
                    bottomRight: radius[2],
                    bottomLeft: radius[3],
                  }),
          };
        }
        if (layoutChild !== undefined) {
          extra.layoutChild = {
            sizing: {
              horizontal: layoutChild.horizontal,
              vertical: layoutChild.vertical,
            },
            participation: layoutChild.absolute ? 'absolute' : 'flow',
            bounds: {
              horizontal:
                layoutChild.minW === undefined ? {} : { min: layoutChild.minW },
              vertical: { ...DEFAULT_FLEX_ITEM_LAYOUT.bounds.vertical },
            },
            ...(layoutChild.wrapBasis === undefined
              ? {}
              : { wrapBasis: layoutChild.wrapBasis }),
          };
        }
        if (constraints !== undefined) extra.constraints = constraints;
        if (kind === 'frame' && flexLayout !== undefined) {
          extra.children = {
            ...createNode('frame').components.children,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              direction: flexLayout.direction,
              distribution: {
                ...DEFAULT_FLEX_LAYOUT.distribution,
                gap: flexLayout.gap,
              },
              padding: {
                top: flexLayout.padding,
                right: flexLayout.padding,
                bottom: flexLayout.padding,
                left: flexLayout.padding,
              },
              wrap: flexLayout.wrap !== 'none',
              ...(flexLayout.wrap === 'equal'
                ? { wrapTrackSizing: 'equal' as const }
                : {}),
            },
          };
        }
        if (behavior !== undefined) extra.behavior = { entries: behavior };
        if (prototype !== undefined) extra.prototype = prototype;
        if (kind === 'image')
          extra.image = { src: `https://img.test/${ref}.png`, fit };
        if (kind === 'path') extra.path = { subPaths, fillRule };
        if (kind === 'instance')
          extra.instance = {
            componentSetId: `set-${ref}`,
            variantId: `variant-${ref}`,
          };
        if (kind === 'componentSet')
          extra.componentSet = {
            defaultVariantId: `variant-${ref}`,
            variantAxes: [],
          };
        const node = createNode(type, {
          transform: { x, y, width, height, rotation },
          appearance: { opacity },
          ...extra,
        });
        return attrsFromComponents(type, name, node.components);
      },
    );
};

const markArb = fc.oneof(
  fc.constant({ type: 'fontWeight', attrs: { value: 700, tokenRef: null } }),
  fc.constant({
    type: 'fontStyle',
    attrs: { value: 'italic', tokenRef: null },
  }),
  fc.constantFrom('underline', 'strike', 'underline-strike').map((value) => ({
    type: 'textDecoration',
    attrs: { value, tokenRef: null },
  })),
  fc
    .tuple(
      fc.integer({ min: 6, max: 96 }),
      fc.option(fc.constant('{type.size}'), { nil: null }),
    )
    .map(([value, tokenRef]) => ({
      type: 'fontSize',
      attrs: { value, tokenRef },
    })),
  hex.map((value) => ({
    type: 'fills',
    attrs: { value: [solidFill(hexToRgba(value))], tokenRef: null },
  })),
  fc.integer({ min: -5, max: 20 }).map((value) => ({
    type: 'letterSpacing',
    attrs: { value: { unit: 'px', value }, tokenRef: null },
  })),
  fc.constant({
    type: 'hyperlink',
    attrs: { value: { type: 'url', value: 'https://x.y' }, tokenRef: null },
  }),
);

const runArb = fc.record({
  type: fc.constant('text'),
  text: fc.string({ minLength: 1, maxLength: 20 }),
  marks: fc.uniqueArray(markArb, { maxLength: 3, selector: (m) => m.type }),
});

const paragraphArb = fc.record({
  type: fc.constant('paragraph'),
  attrs: fc.record({
    textAlign: fc.constantFrom('left', 'center', 'right', 'justify'),
    paragraphSpacing: fc.integer({ min: 0, max: 40 }),
    paragraphIndent: fc.integer({ min: 0, max: 40 }),
  }),
  content: fc.array(runArb, { maxLength: 4 }),
});

const listArb = fc.record({
  type: fc.constantFrom('bullet_list', 'ordered_list'),
  attrs: fc.constant({}),
  content: fc.array(
    fc.record({
      type: fc.constant('list_item'),
      attrs: fc.record({
        listStyle: fc.constantFrom(null, 'dash', 'decimal'),
        listSpacing: fc.integer({ min: 0, max: 8 }),
      }),
      content: fc.array(paragraphArb, { minLength: 1, maxLength: 2 }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
});

export const textDocArb: fc.Arbitrary<CrystalTextDoc> = fc
  .array(
    fc.oneof(
      { weight: 4, arbitrary: paragraphArb },
      { weight: 1, arbitrary: listArb },
    ),
    { minLength: 1, maxLength: 4 },
  )
  .map((content) => canonicalizeTextDoc({ type: 'doc', content }));

const tokenPathArb = fc.stringMatching(/^[a-z]+(\.[a-z]+){0,2}$/);
const tokenArb: fc.Arbitrary<CrystalToken> = fc.oneof(
  fc.tuple(tokenPathArb, hex).map(([path, source]) => ({
    path,
    type: 'color' as const,
    value: { type: 'color' as const, source },
  })),
  fc.tuple(tokenPathArb, fc.integer({ min: 0, max: 64 })).map(([path, n]) => ({
    path,
    type: 'dimension' as const,
    value: { type: 'dimension' as const, source: `${n}px` },
    description: 'd',
  })),
);

const tokenSetArb: fc.Arbitrary<CrystalTokenSet> = fc.record({
  id: idArb,
  name: safeNameArb,
  status: fc.constantFrom('enabled', 'reference-only', 'disabled'),
  tokens: fc
    .uniqueArray(tokenArb, { maxLength: 4, selector: (t) => t.path })
    .map((tokens) => [...tokens].sort((a, b) => (a.path < b.path ? -1 : 1))),
});

/**
 * A theme group whose one theme references `setId`: the caller passes an id from the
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
    themes: [
      { id: 'light', name: 'Light', sets: { [setId]: 'enabled' as const } },
    ],
  }));

/**
 * A valid program definition whose source carries markup-like text (`<`, `</`, tags
 * other than the two it may not contain), so the raw `<Source>` body is exercised.
 */
const programSourceArb = fc
  .array(
    fc.constantFrom(
      'half4 main(float2 p) { return half4(1); }',
      ' p.x < 1 ',
      '</Program>',
      '<Pass>',
      '</Programs>',
      '</Crystal>',
      '<Page id="x">',
      '</source>',
      '</Source >',
      '\n  ',
      '{/* c */}',
      '&lt;',
      'x',
    ),
    { minLength: 1, maxLength: 5 },
  )
  .map((parts) => parts.join(''));
export const programArb = (id: string): fc.Arbitrary<ProgramDefinition> =>
  fc
    .record({
      name: fc.string({ minLength: 1, maxLength: 12 }),
      role: fc.constantFrom('fill' as const, 'effect' as const),
      source: programSourceArb,
      speed: finite(0, 10),
      tint: fc.tuple(finite(0, 1), finite(0, 1), finite(0, 1), finite(0, 1)),
      withPass: fc.boolean(),
      scale: fc.constantFrom(0.25, 0.5, 1),
      bleed: fc.option(fc.integer({ min: 0, max: 512 }), { nil: undefined }),
    })
    .map(({ name, role, source, speed, tint, withPass, scale, bleed }) => {
      const def: Record<string, unknown> = {
        id,
        name,
        role,
        source,
        inputs: [
          {
            name: 'speed',
            label: 'Speed',
            type: 'number',
            min: 0,
            max: 10,
            unit: 's',
            default: speed,
          },
          { name: 'tint', label: 'Tint', type: 'color', default: tint },
        ],
      };
      if (role === 'fill' && withPass)
        def.pass = { source, resolutionScale: scale };
      if (role === 'effect' && bleed !== undefined) def.bleed = bleed;
      return canonicalProgramDefinition(def as unknown as ProgramDefinition);
    });

const programsArb: fc.Arbitrary<ReadonlyMap<string, ProgramDefinition>> = fc
  .uniqueArray(idArb, { maxLength: 2 })
  .chain((ids) => fc.tuple(...ids.map((id) => programArb(`prog-${id}`))))
  .map((defs) => programsById(defs));

/** One node a generator may place: its kind, attrs and (for text) document. */
interface NodeSpec {
  readonly kind: NodeKind;
  readonly attrs: CrystalAttrs;
  readonly text: CrystalTextDoc;
}

const nodeSpecArb = (kinds: readonly NodeKind[]): fc.Arbitrary<NodeSpec> =>
  fc
    .record({
      kind: fc.constantFrom(...kinds),
      name: nameArb,
      text: textDocArb,
    })
    .chain(({ kind, name, text }) =>
      attrsArb(kind, name).map((attrs) => ({ kind, attrs, text })),
    );

function crystalNode(
  id: string,
  spec: NodeSpec,
  pageId: string,
  parentId: string | null,
): CrystalNode {
  const type = KIND_TYPE[spec.kind];
  return {
    id,
    type,
    pageId,
    parentId,
    attrs: spec.attrs,
    text: type === 'text' ? spec.text : null,
  };
}

/**
 * Where a `kind` may go among `candidates` (existing containers): `null` = a page root.
 * A section is only ever a page root; everything else goes under any container or a page.
 */
function parentChoices(
  kind: NodeKind,
  candidates: readonly CrystalNode[],
): (CrystalNode | null)[] {
  return kind === 'section' ? [null] : [...candidates, null];
}

/** A document with 1–2 pages and a random forest of up to 12 nodes; parents are always earlier nodes on the same page. */
export const documentArb: fc.Arbitrary<CrystalDocument> = fc
  .record({
    baseFontSize: fc.constantFrom(14, 16, 18),
    pageNames: fc.array(nameArb, { minLength: 1, maxLength: 2 }),
    // Unique by `id` alone would still let two sets land on the identical
    // `name` (drawn independently), which `store.addSet` rejects as a
    // `TokenSetNameConflict`, so any repeat is disambiguated by suffixing
    // the set's own id, deterministically and within `validateSetName`'s
    // legal character set.
    tokenSets: fc
      .uniqueArray(tokenSetArb, { maxLength: 2, selector: (s) => s.id })
      .map((sets) => {
        const seenNames = new Set<string>();
        return sets.map((set) => {
          let name = set.name;
          while (seenNames.has(name)) name = `${name}-${set.id}`;
          seenNames.add(name);
          return name === set.name ? set : { ...set, name };
        });
      }),
    ids: fc.uniqueArray(idArb, { minLength: 0, maxLength: 12 }),
    programs: programsArb,
  })
  .chain(({ baseFontSize, pageNames, tokenSets, ids, programs }) => {
    // A theme group may only reference a token set id that exists in THIS document:
    // no theme groups at all when there are no sets to reference.
    const themeGroupsArb: fc.Arbitrary<readonly CrystalThemeGroup[]> =
      tokenSets.length === 0
        ? fc.constant([])
        : fc
            .option(themeGroupArb(tokenSets[0]!.id), { nil: undefined })
            .map((g) => (g ? [g] : []));
    return themeGroupsArb.chain((themeGroups) =>
      fc
        .tuple(
          fc.array(nodeSpecArb(KINDS), {
            minLength: ids.length,
            maxLength: ids.length,
          }),
          fc.array(fc.nat(), { minLength: ids.length, maxLength: ids.length }),
          fc.array(fc.nat(), { minLength: ids.length, maxLength: ids.length }),
        )
        .map(([specs, parentHints, pageHints]) => {
          const pages = pageNames.map((name, i) => ({ id: `p${i}`, name }));
          let doc: CrystalDocument = {
            ...emptyDocument(),
            baseFontSize,
            pages,
            tokenSets,
            themeGroups,
            programs,
          };
          const placed: CrystalNode[] = [];
          ids.forEach((id, i) => {
            const spec = specs[i]!;
            // pick a parent among earlier CONTAINER nodes on some page, or a page root
            const choices = parentChoices(
              spec.kind,
              placed.filter(isContainer),
            );
            const parent = choices[parentHints[i]! % choices.length]!;
            const pageId = parent
              ? parent.pageId
              : pages[pageHints[i]! % pages.length]!.id;
            const node = crystalNode(
              id,
              spec,
              pageId,
              parent ? parent.id : null,
            );
            doc = withNode(doc, node);
            placed.push(node);
          });
          return doc;
        }),
    );
  });

// ── mutations ────────────────────────────────────────────────────

/**
 * Restricts a mutation to part of the document, so two mutations of the same base can be
 * DISJOINT: `scopeRoots` are the page roots whose subtrees it may edit (it never adds,
 * removes, moves or reorders a page root itself, and never touches pages), and
 * `ownedTokenSets` the sets whose tokens it may edit (it never adds, removes or reorders
 * sets, and never touches themes).
 */
export interface MutationScope {
  readonly scopeRoots: ReadonlySet<string>;
  readonly ownedTokenSets: ReadonlySet<string>;
}

export interface MutationOptions {
  /** Prefix for every id the mutation creates: distinct per side, never produced by `idArb`. */
  readonly idPrefix: string;
  readonly scope?: MutationScope;
  readonly maxEdits?: number;
}

type EditKind =
  | 'attrs'
  | 'text'
  | 'move'
  | 'reorder'
  | 'remove'
  | 'add'
  | 'retype'
  | 'token'
  | 'tokenRemove'
  | 'tokenSetAdd'
  | 'tokenSetRemove'
  | 'tokenSetRename'
  | 'pageAdd'
  | 'pageRename'
  | 'programSet'
  | 'programRemove';

interface Edit {
  readonly kind: EditKind;
  readonly pick: number;
  readonly pick2: number;
  readonly pick3: number;
  readonly shift: number;
  readonly spec: NodeSpec;
  readonly text: CrystalTextDoc;
  readonly token: CrystalToken;
  readonly name: string;
  readonly colour: RGBA;
  readonly program: ProgramDefinition;
}

const EDIT_KINDS: readonly EditKind[] = [
  'attrs',
  'text',
  'move',
  'reorder',
  'remove',
  'add',
  'retype',
  'token',
  'tokenRemove',
  'tokenSetAdd',
  'tokenSetRemove',
  'tokenSetRename',
  'pageAdd',
  'pageRename',
  'programSet',
  'programRemove',
];

/** The edits a scoped mutation can perform: the rest touch shared lists (pages, sets, themes). */
const SCOPED_EDIT_KINDS: readonly EditKind[] = [
  'attrs',
  'text',
  'move',
  'reorder',
  'remove',
  'add',
  'retype',
  'token',
  'tokenRemove',
];

const editArb = (kinds: readonly EditKind[]): fc.Arbitrary<Edit> =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    pick: fc.nat(),
    pick2: fc.nat(),
    pick3: fc.nat(),
    shift: fc.integer({ min: -500, max: 500 }),
    spec: nodeSpecArb(KINDS),
    text: textDocArb,
    token: tokenArb,
    name: safeNameArb,
    colour: rgba,
    program: programArb('edit'),
  });

const at = <T>(items: readonly T[], pick: number): T | undefined =>
  items.length === 0 ? undefined : items[pick % items.length];

function subtree(doc: CrystalDocument, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const current = stack.pop()!;
    out.add(current);
    for (const child of childrenOf(doc, `node:${current}`)) stack.push(child);
  }
  return out;
}

function rootOf(doc: CrystalDocument, id: string): string {
  let current = doc.nodes.get(id)!;
  while (current.parentId !== null) current = doc.nodes.get(current.parentId)!;
  return current.id;
}

/**
 * Re-derives a node's attrs through the engine's components, so an edit stays canonical,
 * including the engine's transform write precision (`normalizeTransformForWrite`: whole
 * pixels for every type but lines/arrows), which the engine applies on every write anyway.
 */
function editAttrs(node: CrystalNode, edit: Edit): CrystalAttrs {
  const { components, name } = componentsFromAttrs(
    node.type,
    node.attrs,
    node.text,
  );
  const draft = components as {
    -readonly [K in keyof NodeComponents]: NodeComponents[K];
  };
  const transform = draft.transform;
  switch (edit.pick2 % 6) {
    case 0:
      draft.transform = normalizeTransformForWrite(node.type, {
        ...transform,
        x: transform.x + edit.shift,
        y: transform.y - edit.shift,
      });
      break;
    case 1:
      draft.transform = normalizeTransformForWrite(node.type, {
        ...transform,
        width: Math.abs(edit.shift),
        height: Math.abs(edit.shift) / 2,
      });
      break;
    case 2:
      draft.fills = { fills: [solidFill(edit.colour)] };
      break;
    case 3:
      draft.appearance = {
        ...draft.appearance,
        opacity: (Math.abs(edit.shift) % 100) / 100,
        visible: edit.shift % 2 === 0,
      };
      break;
    case 4: {
      // Replace the whole prototype component: it is one value.
      draft.prototype = {
        interactions: [
          {
            id: `p${Math.abs(edit.shift) % 7}`,
            trigger: { kind: 'click' },
            action:
              edit.shift % 2 === 0
                ? { kind: 'back' }
                : { kind: 'close-overlay' },
          },
        ],
      };
      break;
    }
    default: {
      // Append a behavior entry, or replace the one with the same id in place.
      const entry: BehaviorEntry = {
        id: `b${Math.abs(edit.shift) % 7}`,
        kind: 'hover',
        title: edit.name.slice(0, 20),
        enabled: edit.shift % 2 === 0,
      };
      const entries = draft.behavior?.entries ?? [];
      const index = entries.findIndex((e) => e.id === entry.id);
      draft.behavior = {
        entries:
          index === -1
            ? [...entries, entry]
            : entries.map((e, i) => (i === index ? entry : e)),
      };
    }
  }
  return attrsFromComponents(
    node.type,
    edit.pick3 % 3 === 0 ? edit.name : name,
    draft,
  );
}

function applyEdit(
  doc: CrystalDocument,
  edit: Edit,
  options: MutationOptions,
  serial: number,
): CrystalDocument {
  const scope = options.scope;
  const inScope = (id: string): boolean =>
    !scope || scope.scopeRoots.has(rootOf(doc, id));
  const nodes = [...doc.nodes.values()].filter((n) => inScope(n.id));
  // Structural edits in a scope never touch a page root (the root list is shared).
  const movable = nodes.filter((n) => !scope || n.parentId !== null);
  const containers = nodes.filter(isContainer);
  const newId = `${options.idPrefix}${serial}`;
  const patch = (op: CrystalPatchOp): CrystalDocument =>
    applyPatchToModel(doc, [op]);

  switch (edit.kind) {
    case 'attrs': {
      const node = at(nodes, edit.pick);
      if (!node) return doc;
      const attrs = editAttrs(node, edit);
      return patch({
        op: 'set',
        id: node.id,
        attrs,
        unset: Object.keys(node.attrs).filter((k) => !(k in attrs)),
      });
    }
    case 'text': {
      const node = at(
        nodes.filter((n) => n.type === 'text'),
        edit.pick,
      );
      return node ? patch({ op: 'text', id: node.id, doc: edit.text }) : doc;
    }
    case 'remove': {
      const node = at(movable, edit.pick);
      return node ? patch({ op: 'remove', id: node.id }) : doc;
    }
    case 'add': {
      const kind = edit.spec.kind;
      // In a scope a node is only ever added under an owned container (never as a page root).
      if (scope && kind === 'section') return doc;
      const parent = at(
        scope ? containers : parentChoices(kind, containers),
        edit.pick,
      );
      if (parent === undefined) return doc;
      const pageId = parent ? parent.pageId : at(doc.pages, edit.pick2)?.id;
      if (pageId === undefined) return doc;
      const node = crystalNode(
        newId,
        edit.spec,
        pageId,
        parent ? parent.id : null,
      );
      return patch({
        op: 'add',
        node,
        index:
          edit.pick3 %
          (childrenOf(doc, parentKey(pageId, node.parentId)).length + 1),
      });
    }
    case 'move': {
      const node = at(movable, edit.pick);
      if (!node) return doc;
      const own = subtree(doc, node.id);
      const kind: NodeKind = node.type === 'section' ? 'section' : 'frame';
      const targets = parentChoices(
        kind,
        containers.filter((c) => !own.has(c.id)),
      ).filter((t) => !scope || t !== null);
      const target = at(targets, edit.pick2);
      if (target === undefined) return doc;
      const pageId = target ? target.pageId : at(doc.pages, edit.pick3)!.id;
      const siblings = childrenOf(
        doc,
        parentKey(pageId, target ? target.id : null),
      ).length;
      return patch({
        op: 'move',
        id: node.id,
        pageId,
        parentId: target ? target.id : null,
        index: edit.pick3 % (siblings + 1),
      });
    }
    case 'reorder': {
      const keys = [...doc.childOrder.keys()].filter((key) => {
        if ((doc.childOrder.get(key)?.length ?? 0) < 2) return false;
        if (!key.startsWith('node:')) return !scope;
        return inScope(key.slice('node:'.length));
      });
      const key = at(keys, edit.pick);
      if (!key) return doc;
      const order = [...doc.childOrder.get(key)!];
      const [moved] = order.splice(edit.pick2 % order.length, 1);
      order.splice(edit.pick3 % (order.length + 1), 0, moved!);
      const isPage = key.startsWith('page:');
      const id = key.slice(key.indexOf(':') + 1);
      return patch({
        op: 'reorder',
        pageId: isPage ? id : doc.nodes.get(id)!.pageId,
        parentId: isPage ? null : id,
        order,
      });
    }
    case 'retype': {
      // Only a LEAF changes type (a container's children would need a legal new parent), to
      // another leaf kind; it keeps its id, place and position among its siblings.
      const node = at(
        movable.filter(
          (n) =>
            childrenOf(doc, `node:${n.id}`).length === 0 &&
            n.type !== 'section',
        ),
        edit.pick,
      );
      if (!node || !LEAF_KINDS.includes(edit.spec.kind)) return doc;
      const replacement = crystalNode(
        node.id,
        edit.spec,
        node.pageId,
        node.parentId,
      );
      if (replacement.type === node.type) return doc;
      const index = childrenOf(
        doc,
        parentKey(node.pageId, node.parentId),
      ).indexOf(node.id);
      return applyPatchToModel(doc, [
        { op: 'remove', id: node.id },
        { op: 'add', node: replacement, index },
      ]);
    }
    case 'token': {
      const set = at(
        doc.tokenSets.filter((s) => !scope || scope.ownedTokenSets.has(s.id)),
        edit.pick,
      );
      return set
        ? patch({
            op: 'token',
            action: 'set',
            setId: set.id,
            token: edit.token,
          })
        : doc;
    }
    case 'tokenRemove': {
      const set = at(
        doc.tokenSets.filter(
          (s) =>
            (!scope || scope.ownedTokenSets.has(s.id)) && s.tokens.length > 0,
        ),
        edit.pick,
      );
      return set
        ? patch({
            op: 'token',
            action: 'remove',
            setId: set.id,
            path: at(set.tokens, edit.pick2)!.path,
          })
        : doc;
    }
    case 'tokenSetAdd': {
      if (scope) return doc;
      const name = `${edit.name}-${newId}`;
      return patch({
        op: 'tokenSet',
        action: 'add',
        set: { id: newId, name, status: 'enabled', tokens: [edit.token] },
        index: edit.pick % (doc.tokenSets.length + 1),
      });
    }
    case 'tokenSetRemove': {
      const set = scope ? undefined : at(doc.tokenSets, edit.pick);
      if (!set) return doc;
      // A theme may only reference a set that exists (Ruling 2): drop groups that referenced it.
      const themeGroups = doc.themeGroups.filter((g) =>
        g.themes.every((t) => !(set.id in t.sets)),
      );
      return applyPatchToModel(doc, [
        { op: 'tokenSet', action: 'remove', id: set.id },
        { op: 'themes', groups: themeGroups },
      ]);
    }
    case 'tokenSetRename': {
      const set = scope ? undefined : at(doc.tokenSets, edit.pick);
      return set
        ? patch({
            op: 'tokenSet',
            action: 'update',
            id: set.id,
            name: `${edit.name}-${newId}`,
          })
        : doc;
    }
    case 'programSet': {
      if (scope) return doc;
      // Rewrite an existing program (keeping its id) or add a new one.
      const existing = at([...documentPrograms(doc).keys(), newId], edit.pick);
      const id = existing ?? newId;
      const definition = { ...edit.program, id };
      return patch({
        op: 'program',
        action: documentPrograms(doc).has(id) ? 'update' : 'add',
        id,
        definition,
      });
    }
    case 'programRemove': {
      const id = scope
        ? undefined
        : at([...documentPrograms(doc).keys()], edit.pick);
      return id === undefined
        ? doc
        : patch({ op: 'program', action: 'remove', id });
    }
    case 'pageAdd':
      return scope
        ? doc
        : patch({
            op: 'page',
            action: 'add',
            id: newId,
            name: edit.name,
            index: doc.pages.length,
          });
    case 'pageRename': {
      const page = scope ? undefined : at(doc.pages, edit.pick);
      return page
        ? patch({ op: 'page', action: 'rename', id: page.id, name: edit.name })
        : doc;
    }
  }
}

/**
 * A document DERIVED from `a` by a random sequence of model edits (attribute changes,
 * moves within and between pages, reorders, removes, adds, a leaf's type change, text edits,
 * token and token-set edits, page adds/renames) so `a` and the result share most of their
 * ids, which two independent `documentArb` draws almost never do. Every edit keeps the
 * document one the engine accepts (placement rules included).
 */
export function mutatedDocumentArb(
  a: CrystalDocument,
  options: MutationOptions = { idPrefix: 'n_' },
): fc.Arbitrary<CrystalDocument> {
  return fc
    .array(editArb(options.scope ? SCOPED_EDIT_KINDS : EDIT_KINDS), {
      minLength: 1,
      maxLength: options.maxEdits ?? 8,
    })
    .map((edits) =>
      edits.reduce(
        (doc, edit, serial) => applyEdit(doc, edit, options, serial),
        a,
      ),
    );
}

/** Page roots split into two disjoint scopes (alternating in page/root order), token sets likewise. */
export function disjointScopes(
  a: CrystalDocument,
): readonly [MutationScope, MutationScope] {
  const roots = a.pages.flatMap((page) =>
    childrenOf(a, parentKey(page.id, null)),
  );
  const sets = a.tokenSets.map((s) => s.id);
  const half = (parity: number): MutationScope => ({
    scopeRoots: new Set(roots.filter((_, i) => i % 2 === parity)),
    ownedTokenSets: new Set(sets.filter((_, i) => i % 2 === parity)),
  });
  return [half(0), half(1)];
}
