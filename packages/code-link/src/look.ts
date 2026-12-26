// What a design says that is not compared with the code.
//
// A few attributes of a layer can be carried into the code, and those are
// checked against what the program shows. The rest of a design says things too:
// a border, a hidden layer, a line height, another colour in one card. The
// contract remembers how all of it was when design and code agreed. A change
// that the check does not speak of is said here instead of passing for
// agreement, whatever attribute it is in (`details.ts`); the common ones have a
// sentence of their own.

import {
  parse,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import type { Contract } from './contract';
import type { DesignState } from './design';
import { drawnItems, fillKind, fillOf, textOf } from './designLayer';
import { tokenValues } from './designTokens';
import { borderText, type Meeting } from './met';
import {
  detailsOf,
  differing,
  digest,
  isLayoutPart,
  named,
  NOT_THE_DESIGN,
  nounOf,
  storedAttrs,
  swaps,
  type Attrs,
  type Details,
} from './details';

/** A layer as it was agreed on; what it has nothing of is left out. */
export interface LayerLook {
  name: string;
  /** the layer it is in; a page, and a set of components, are none */
  in?: string;
  /** it stands on the page itself, and is no component */
  onPage?: true;
  /** the set that holds the variants of a component */
  set?: true;
  /** the layers in it, in their order */
  holds?: string[];
  /** `x y` in the layer it is in, `-` for one a token decides */
  at?: string;
  /** the row or column it is in puts it exactly there */
  flows?: true;
  /** `w h`, `-` for one a token decides, `~` before one its content or its layout does */
  size?: string;
  /** the component it is an instance of */
  of?: string;
  /** what the instance says otherwise than its component, by the layers it is said of */
  overrides?: Record<string, { name: string; details: Details }>;
  /** the property of the component its text is */
  takes?: string;
  /** everything it says, to see what changed */
  details: Details;
  /** how a change of these is said */
  layout?: 'row' | 'column';
  fill?: string;
  /** its width and colour, when it is one plain line all round */
  border?: string;
  opacity?: number;
  rotation?: number;
  hidden?: true;
  font?: string;
  mixed?: string;
}

export type Looks = Readonly<Record<string, LayerLook>>;

/** The tokens of a design by set and path, each as a hash of what it says. */
export type TokenSets = Readonly<
  Record<string, Readonly<Record<string, string>>>
>;

/** A change of the design that nothing compares, so neither an edit nor a task comes of it. */
export interface NotCarried {
  /** the layer, a component's own layer included; absent for a token */
  node?: string;
  /** the token's path; absent for a layer */
  token?: string;
  /** the layer's name when it was agreed on (it may be gone now) or added, or the token's path */
  name: string;
  /** what changed, in plain words */
  what: string;
  /**
   * The page does not show whether the code has it too, so only linking again
   * agrees on it. The others are gone from the list once the page shows them.
   */
  unseen?: true;
}

const layoutOf = ({ layout }: Attrs) =>
  layout === 'row' || layout === 'column' ? layout : undefined;

/** Whether a layer is where the row or column it is in puts it. */
function flowsIn(doc: CrystalDocument, node: CrystalNode, parent: CrystalNode) {
  const { x, y, absolute } = node.attrs as Attrs;
  const { align, justify, wrap } = parent.attrs as Attrs;
  const layout = layoutOf(parent.attrs as Attrs);
  if (!layout || absolute) return false;
  // where an aligned or a wrapped one goes depends on the size of all of them
  if (align ?? justify ?? wrap) return true;
  const siblings = doc.childOrder.get(`node:${parent.id}`) ?? [];
  const { padding = 0, gap = 0 } = parent.attrs as Attrs;
  const [top, , , left] = (
    Array.isArray(padding) ? padding : [padding, 0, 0, padding]
  ).map(Number);
  const before = siblings
    .slice(0, siblings.indexOf(node.id))
    .map((id) => doc.nodes.get(id)!.attrs as Attrs)
    .filter((a) => a.visible !== false && !a.absolute)
    .at(-1);
  const along =
    before &&
    (layout === 'row'
      ? Number(before.x) + Number(before.w)
      : Number(before.y) + Number(before.h)) + Number(gap);
  const [wantX, wantY] =
    layout === 'row' ? [along ?? left, top] : [left, along ?? top];
  return Math.abs(Number(x) - wantX!) < 1 && Math.abs(Number(y) - wantY!) < 1;
}

const PIXELS = /^(-?[\d.]+)px$/;
/** The width and colour of a border that is one plain line all round, also when tokens give them. */
function plainBorder(
  a: Attrs,
  tokens: ReturnType<typeof tokenValues>,
): string | undefined {
  const [only, ...more] =
    typeof a.stroke === 'string'
      ? [{ paint: { type: 'solid' }, referenceId: 'stroke' }]
      : (drawnItems(a.stroke) as Attrs[]);
  if (!only || more.length > 0) return undefined;
  const { weight, dashPattern, blendMode, referenceId } = only as Attrs;
  if (dashPattern !== undefined || (blendMode ?? 'normal') !== 'normal')
    return undefined;
  const bound = Object.entries((a.bind ?? {}) as Attrs).filter(([key]) =>
    /^(?:stroke|borderSide):/.test(key),
  );
  const given = new Map<string, string>();
  for (const [key, source] of bound) {
    const field = key.replace(`stroke:${String(referenceId)}:`, '');
    const { source: from, modifier } = source as Attrs;
    const token = tokens.get(
      /^\{(.+)\}$/.exec(String(from))?.[1]?.trim() ?? '',
    );
    if (!['paint', 'width'].includes(field) || modifier || !token?.plain)
      return undefined;
    given.set(field, token.value);
  }
  const even = weight as { kind?: string; value?: unknown } | undefined;
  if (even?.kind !== undefined && even.kind !== 'uniform') return undefined;
  const width = given.has('width')
    ? PIXELS.exec(given.get('width')!)?.[1]
    : (even?.value ?? a.strokeWidth ?? 1);
  return borderText(width, fillOf(a.stroke, given.get('paint')));
}

const isSet = (node: CrystalNode | undefined) => node?.attrs.axes !== undefined;

interface Override {
  layerPath?: readonly string[];
  property?: {
    kind?: string;
    component?: string;
    path?: readonly string[];
    field?: string;
  };
  value?: { value?: unknown; valueSource?: unknown };
}

/**
 * The attribute an override is of, by the component of the canvas and the field
 * in it, or the group of fields; a field that is not here has the same name.
 */
const OVERRIDDEN: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  transform: {
    x: 'at',
    y: 'at',
    width: 'w',
    height: 'h',
    flipHorizontal: 'flipH',
  },
  appearance: { blendMode: 'blend' },
  fills: { fills: 'fill' },
  strokes: { strokes: 'stroke' },
  cornerRadius: { cornerRadius: 'radius' },
  cornerSmoothing: { cornerSmoothing: 'smoothing' },
  children: {
    clipContent: 'clip',
    flexLayout: 'layout',
    'flexLayout.direction': 'layout',
    'flexLayout.sizing.horizontal': 'wSizing',
    'flexLayout.sizing.vertical': 'hSizing',
    // along the layout or across it: the direction says which is which
    'flexLayout.alignment': 'alignment',
    'flexLayout.distribution.mode': 'distribute',
    'flexLayout.distribution.gap': 'gap',
    'flexLayout.wrap': 'wrap',
    'flexLayout.counterAxis.mode': 'wrapAlign',
    'flexLayout.counterAxis.gap': 'wrapGap',
    'flexLayout.stacking': 'reverseZ',
    'flexLayout.padding.top': 'padding.top',
    'flexLayout.padding.right': 'padding.right',
    'flexLayout.padding.bottom': 'padding.bottom',
    'flexLayout.padding.left': 'padding.left',
    'flexLayout.strokesIncludedInLayout': 'strokeInLayout',
  },
  layoutChild: {
    'sizing.horizontal': 'sizeW',
    'sizing.vertical': 'sizeH',
    'bounds.horizontal.min': 'minW',
    'bounds.horizontal.max': 'maxW',
    'bounds.vertical.min': 'minH',
    'bounds.vertical.max': 'maxH',
    participation: 'absolute',
  },
  constraints: { horizontal: 'hConstraint', vertical: 'vConstraint' },
  layoutGrids: { grids: 'grids' },
  text: {
    verticalAlign: 'vAlign',
    textTruncation: 'truncate',
    hangingPunctuation: 'hangingPunct',
  },
  endpoints: { start: 'startHead', end: 'endHead' },
  image: { cropTransform: 'crop' },
  radialShape: { pointCount: 'sides' },
  exportSettings: { settings: 'exports' },
  behavior: { entries: 'behavior' },
  instance: { componentSetId: 'ofSet', variantId: 'of' },
  componentProperties: { values: 'props' },
  themeOverrides: { overrides: 'themes' },
};
function overridden({
  kind,
  component = '',
  path = [],
  field,
}: Override['property'] & {}): string {
  if (kind === 'text-field') return field === 'content' ? 'text' : field!;
  if (kind === 'collection-item-field')
    return component === 'effects' ? component : component.replace(/s$/, '');
  if (kind !== 'component-field') return field ?? 'name';
  // the field itself, or the narrowest group it is in that has a name
  for (let depth = path.length; depth > 0; depth--) {
    const key = OVERRIDDEN[component]?.[path.slice(0, depth).join('.')];
    if (key) return key;
  }
  return path[0] ?? component;
}

/** Every layer of a design as it looks now. */
export function looksOf(doc: CrystalDocument): Record<string, LayerLook> {
  const parentOf = (node: CrystalNode | undefined) =>
    node?.parentId ? doc.nodes.get(node.parentId) : undefined;
  const held = (id: string) => doc.childOrder.get(`node:${id}`) ?? [];
  const under = (id: string, layer: string): CrystalNode | undefined => {
    for (const child of held(id)) {
      const node = doc.nodes.get(child);
      const found =
        node && (node.attrs.layer ?? node.id) === layer
          ? node
          : under(child, layer);
      if (found) return found;
    }
    return undefined;
  };
  /** Overrides by the layers of the components they are of: a copy has other ids for the paths. */
  const overridesOf = (instance: CrystalNode, list: readonly Override[]) => {
    const said = new Map<
      string,
      { name: string; by: Map<string, unknown[]> }
    >();
    for (const { layerPath = [], property, value } of list) {
      const is = overridden(property ?? {});
      if (is === 'name' || is in NOT_THE_DESIGN) continue;
      let at: CrystalNode | undefined = instance;
      const path = layerPath.map((layer) => {
        at = at && under(String(at.attrs.of ?? at.id), layer);
        return at?.id ?? layer;
      });
      // the colour of a text, whichever way it was given
      const key = is === 'fill' && at?.text ? 'fills' : is;
      const of = path.join('/');
      const entry = said.get(of) ?? {
        name: String(at?.attrs.name ?? 'a layer'),
        by: new Map<string, unknown[]>(),
      };
      said.set(of, entry);
      const { itemId: _, ...what } = (property ?? {}) as Attrs;
      // as a copy of the page has it: only here does it name its own components
      const names =
        property?.component === 'instance' ||
        (property?.component === 'componentProperties' &&
          layerPath.length === 0 &&
          swaps(doc, instance.attrs.ofSet, property.path?.[1]));
      entry.by.set(key, [
        ...(entry.by.get(key) ?? []),
        [
          what,
          value?.valueSource ??
            (names ? { ...value, value: named(value?.value) } : value),
        ],
      ]);
    }
    return Object.fromEntries(
      [...said].map(([of, { name, by }]) => [
        of,
        {
          name,
          details: Object.fromEntries(
            [...by].map(([key, values]) => [key, digest(values)]),
          ),
        },
      ]),
    );
  };
  const tokens = tokenValues(doc);
  const out: Record<string, LayerLook> = {};
  for (const [id, node] of doc.nodes) {
    const a = storedAttrs(node);
    const details = detailsOf(doc, node, a);
    const holds = held(id);
    const parent = parentOf(node);
    if (isSet(node)) {
      // the box around the variants of a component is no part of the design;
      // its properties and which variants it has are
      const { propDefs, axes, defaultVariant } = details;
      out[id] = {
        name: String(a.name ?? ''),
        set: true,
        holds: [...holds],
        details: Object.fromEntries(
          Object.entries({ propDefs, axes, defaultVariant }).filter(
            (d): d is [string, string] => d[1] !== undefined,
          ),
        ),
      };
      continue;
    }
    // a page and a set of components hold what somebody put there on the canvas
    const inside = isSet(parent) ? undefined : parent;
    const layout = layoutOf(a);
    const fill = fillKind(a.fill);
    const text = node.text ? textOf(node.text) : undefined;
    const bind = (a.bind ?? {}) as Attrs;
    const border = plainBorder(a, tokens);
    const stated = (attr: string, key: string, computed = false) =>
      bind[`transform:${key}`]
        ? '-'
        : `${computed ? '~' : ''}${Number(a[attr])}`;
    // a text takes the size of its words, and a row or column that of what is
    // in it, unless they say otherwise
    const { autoResize = 'auto-both' } = a;
    const follows = (item: unknown, own: unknown, side: string) =>
      (item !== undefined && item !== 'fixed') ||
      (text
        ? autoResize === 'auto-both' || autoResize === side
        : layout !== undefined && own !== 'fixed');
    const [w, h] = [
      stated('w', 'width', follows(a.sizeW, a.wSizing, 'auto-width')),
      stated('h', 'height', follows(a.sizeH, a.hSizing, 'auto-height')),
    ];
    const overrides = Array.isArray(a.overrides)
      ? overridesOf(node, a.overrides as Override[])
      : {};
    const takes = (a.propRefs as { characters?: string } | undefined)
      ?.characters;
    out[id] = {
      name: String((inside ? a : (parent?.attrs ?? a)).name ?? ''),
      ...(inside
        ? { in: inside.id, at: `${stated('x', 'x')} ${stated('y', 'y')}` }
        : {}),
      ...(!node.parentId && node.pageId === doc.pages[0]?.id
        ? { onPage: true as const }
        : {}),
      ...(inside && flowsIn(doc, node, inside) ? { flows: true as const } : {}),
      ...(holds.length > 0 ? { holds: [...holds] } : {}),
      size: `${w} ${h}`,
      ...(a.of === undefined ? {} : { of: String(a.of) }),
      ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
      ...(takes ? { takes } : {}),
      details,
      ...(layout ? { layout } : {}),
      ...(fill !== 'nothing' ? { fill } : {}),
      ...(border ? { border } : {}),
      ...(typeof a.opacity === 'number' && !bind['appearance:opacity']
        ? { opacity: a.opacity }
        : {}),
      ...(a.rotation && !bind['transform:rotation']
        ? { rotation: Number(a.rotation) }
        : {}),
      ...(a.visible === false ? { hidden: true as const } : {}),
      ...(text?.family ? { font: text.family } : {}),
      ...(text?.mixed.length ? { mixed: text.mixed.join(' and ') } : {}),
    };
  }
  return out;
}

export function tokenSetsOf(doc: CrystalDocument): TokenSets {
  return Object.fromEntries(
    doc.tokenSets.map(({ id, tokens }) => [
      id,
      Object.fromEntries(
        tokens.map(({ path, type, value }) => [path, digest([type, value])]),
      ),
    ]),
  );
}

/** Every layer and token of a design's text as it looks now. */
export function looksIn(text: string): {
  layers: Record<string, LayerLook>;
  tokenSets: TokenSets;
} {
  const { doc } = parse(text, { mode: 'lenient' });
  return { layers: looksOf(doc), tokenSets: tokenSetsOf(doc) };
}

type Sentence = (was: LayerLook, is: LayerLook) => string | undefined;
const isText = (look: LayerLook) => look.details.text !== undefined;
const appeared = (what: string, was?: string, is?: string) =>
  !was ? `${what} added` : is ? undefined : `${what} removed`;

/** How the change of an attribute is said when there is more to say than that it changed. */
const SENTENCES: Readonly<Record<string, Sentence>> = {
  visible: (_, is) =>
    is.hidden ? 'the layer is hidden' : 'the layer is shown again',
  layout: (was, is) =>
    is.layout
      ? `its layers stand in a ${is.layout}${was.layout ? ` instead of a ${was.layout}` : ' now'}`
      : `its layers do not stand in a ${was.layout} any more`,
  fill: (was, is) => {
    const [one, the] = isText(is)
      ? ['a text colour', 'the text colour']
      : ['a fill', 'the fill'];
    if (was.fill && is.fill)
      return was.fill === is.fill
        ? `${the} changed`
        : `${the} is ${is.fill} now, not ${was.fill}`;
    return appeared(`${was.fill ? the : one} was`, was.fill, is.fill);
  },
  radius: (was, is) =>
    appeared('the rounded corners were', was.details.radius, is.details.radius),
  stroke: (was, is) =>
    appeared('the border was', was.details.stroke, is.details.stroke) ??
    'the border changed',
  effects: (was, is) =>
    appeared(
      'the shadow or blur was',
      was.details.effects,
      is.details.effects,
    ) ?? 'the shadow or blur changed',
  opacity: (was, is) =>
    bothStated(was, is, 'opacity') &&
    `the opacity changed from ${was.opacity ?? 1} to ${is.opacity ?? 1}`,
  rotation: (was, is) =>
    bothStated(was, is, 'rotation') &&
    `the rotation changed from ${was.rotation ?? 0} to ${is.rotation ?? 0}`,
  fontFamily: (was, is) =>
    was.font && is.font
      ? `the font changed from ${was.font} to ${is.font}`
      : undefined,
};
/** The numbers of both are known: a token gives none. */
function bothStated(
  was: LayerLook,
  is: LayerLook,
  attr: 'opacity' | 'rotation',
): undefined | true {
  return [was, is].every((l) => l[attr] !== undefined || !l.details[attr])
    ? true
    : undefined;
}

const MIXED_IN = new Set([
  'fontSize',
  'fontWeight',
  'fontFamily',
  'fills',
  'parts',
]);
const listed = (of: string, nouns: readonly string[]) => {
  const all = [...new Set(nouns)].map((noun) => `${of} ${noun}`);
  return all.length > 1
    ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
    : all[0]!;
};

/** What changed on a layer in words, with the attribute where it is one of the layer's own. */
type Change = [what: string, key?: string];

/** What changed on one layer, without what is `compared` with the code. */
function changesOf(
  was: LayerLook,
  is: LayerLook,
  compared: (key: string) => boolean,
): Change[] {
  // all else about it comes from the component, or did
  if (was.of !== is.of)
    return [
      [
        !was.of
          ? 'it shows a component now'
          : is.of
            ? 'it shows another component now'
            : 'it is no instance of its component any more',
      ],
    ];
  const out: Change[] = [];
  // a size that is set where the content decided it is one change, not two
  const sized = new Set<string>();
  const [size, sizeNow] = [was.size?.split(' '), is.size?.split(' ')];
  ['w', 'h'].forEach((attr, i) => {
    // one that is computed now changed because something else did
    const [a, b] = [Number(size?.[i]?.replace('~', '')), Number(sizeNow?.[i])];
    if (Math.abs(a - b) < 0.5 || Number.isNaN(a - b) || compared(attr)) return;
    out.push([`the ${nounOf(attr)} changed from ${a} to ${b}`]);
    sized.add(`${attr}Sizing`).add(`size${attr.toUpperCase()}`);
  });
  // where a page or a component stands on the canvas is nobody's business here
  if (was.in && was.in !== is.in) out.push(['it was moved into another layer']);
  else if (was.at && is.at && !is.flows) {
    const [a, b] = [was.at, is.at].map((at) => at.split(' ').map(Number));
    if (a!.some((v, i) => Math.abs(v - b![i]!) >= 0.5))
      out.push([
        `its position changed from ${a!.join(', ')} to ${b!.join(', ')}`,
        'at',
      ]);
  }
  const mixed = was.mixed !== is.mixed && is.mixed;
  if (mixed) out.push([`parts of the text have a ${is.mixed} of their own`]);
  // a text the code gave has the marks of its first words only
  const rewritten = (key: string) =>
    was.details.text !== is.details.text &&
    compared('text') &&
    is.details[key] === was.details[key]?.split(' ')[0];
  for (const key of differing(was.details, is.details)) {
    if (compared(key) || rewritten(key) || sized.has(key)) continue;
    // the parts of a row or column that is gone or new go with it
    if (isLayoutPart(key) && (!was.layout || !is.layout)) continue;
    if (mixed && MIXED_IN.has(key)) continue;
    out.push([
      SENTENCES[key]?.(was, is) ?? `${listed('its', [nounOf(key)])} changed`,
      key,
    ]);
  }
  const layers = new Set([
    ...Object.keys(was.overrides ?? {}),
    ...Object.keys(is.overrides ?? {}),
  ]);
  for (const of of layers) {
    const [before, now] = [was.overrides?.[of], is.overrides?.[of]];
    const nouns = differing(before?.details ?? {}, now?.details ?? {}).map(
      nounOf,
    );
    if (nouns.length > 0)
      out.push([
        of === ''
          ? `${listed('its', nouns)} changed`
          : `in this instance, ${(now ?? before)!.name}: ${listed('the', nouns)} changed`,
      ]);
  }
  const both = (a: LayerLook, b: LayerLook) =>
    (a.holds ?? []).filter((id) => b.holds?.includes(id));
  // the variants of a component stand on the canvas in no order
  if (!was.set && String(both(was, is)) !== String(both(is, was)))
    out.push(['its layers are in another order']);
  return out;
}

/**
 * Whether `check` speaks of an attribute of a layer: the contract holds a value
 * for it and the design states one, for the layer or for one that an instance
 * shows through it.
 */
function comparedIn(
  contract: Pick<Contract, 'nodes' | 'assertions'>,
  design: DesignState,
) {
  const now = design.layers ?? {};
  const shownBy = new Map<string, string[]>();
  const heldBy = new Map<string, string[]>();
  const add = (to: Map<string, string[]>, key: string, id: string) =>
    to.set(key, [...(to.get(key) ?? []), id]);
  const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  for (const [id, { instance, master }] of Object.entries(contract.nodes)) {
    add(shownBy, id, id);
    if (master && master !== id) add(shownBy, master, id);
    if (instance) add(heldBy, last(instance), id);
  }
  const states = (id: string, attr: string) =>
    contract.assertions[id]?.[attr] !== undefined &&
    design.values.get(id)?.[attr] !== undefined;
  return (layer: string) => (key: string) => {
    if (key.startsWith('props.'))
      return (heldBy.get(layer) ?? []).some(
        (id) =>
          now[contract.nodes[id]!.master!]?.takes === key.slice(6) &&
          states(id, 'text'),
      );
    const isBox = key === 'w' || key === 'h';
    const { of, takes } = now[layer] ?? {};
    return (shownBy.get(layer) ?? []).some((id) => {
      // an instance has its own box, and all else from the component
      if (id === layer ? of && !isBox : isBox) return false;
      // a text given to the instance says nothing of the component's
      const at = contract.nodes[id]!.instance;
      if (key === 'text' && id !== layer && takes && at)
        if (now[last(at)]?.details[`props.${takes}`]) return false;
      return states(id, key);
    });
  };
}

/**
 * What the design says otherwise than when it was agreed on, and `check` does
 * not speak of. What the `page` of the code shows as well is left out.
 */
export function notCarried(
  contract: Pick<
    Contract,
    'nodes' | 'assertions' | 'layers' | 'tokens' | 'tokenSets'
  >,
  design: DesignState,
  page?: Meeting,
): NotCarried[] {
  const { layers: agreed } = contract;
  const now = design.layers;
  const token = (path: string, what: string): NotCarried => ({
    token: path,
    name: path,
    what: `the token was ${what}`,
    unseen: true,
  });
  /** Nothing when the page shows it too, and whether it could. */
  const unless = (met: boolean | undefined, change: NotCarried) =>
    met
      ? []
      : [met === undefined ? { ...change, unseen: true as const } : change];
  const compared = new Set(contract.tokens.map((t) => t.path));
  const tokens = Object.entries(contract.tokenSets).flatMap(([id, was]) => {
    // a set that was not there belongs to another page of the file, until a
    // layer takes a value from it: that is said of the layer
    const is = design.tokenSets?.[id] ?? {};
    return [
      ...Object.keys(was)
        .filter((path) => !compared.has(path) && was[path] !== is[path])
        .map((path) =>
          token(path, design.tokens.has(path) ? 'changed' : 'deleted'),
        ),
      ...Object.keys(is)
        .filter((path) => !was[path])
        .map((path) => token(path, 'added')),
    ];
  });
  const gone = [...compared]
    .filter((path) => !design.tokens.has(path))
    .map((path) => token(path, 'deleted'));
  if (!now) return gone;

  const isCompared = comparedIn(contract, design);
  const changed = Object.entries(agreed).flatMap(([node, was]) => {
    const is = now[node];
    const { name } = was;
    if (is)
      return changesOf(was, is, isCompared(node)).flatMap(([what, key]) =>
        unless(key ? page?.changed(node, key, was, is) : undefined, {
          node,
          name,
          what,
        }),
      );
    // what is gone took everything in it along; a component is said by its variants
    return was.set || (was.in && !now[was.in])
      ? []
      : unless(page?.deleted(node), {
          node,
          name,
          what: 'the layer was deleted',
        });
  });
  // of what is new, the outermost layers of the page and of its components; what
  // an instance leaves when it is detached is no addition
  const added = Object.entries(now).flatMap(([node, is]): NotCarried[] => {
    const parent = is.in ? agreed[is.in] : undefined;
    return agreed[node] || (parent ? parent.of : !is.onPage)
      ? []
      : [{ node, name: is.name, what: 'the layer was added', unseen: true }];
  });
  return [...changed, ...added, ...tokens, ...gone];
}
