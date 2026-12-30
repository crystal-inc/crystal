// Everything a layer of a design says, attribute by attribute, as short hashes:
// enough to see that one changed, for the changes nothing compares.
//
// Nothing here lists what to look at. Every attribute the format has is taken
// unless `NOT_THE_DESIGN` says why it is no part of the design, so a new one is
// noticed without a line of code. What is said the same in two ways (an
// attribute left out or written with its default, a colour as a word or as a
// list of one fill) is brought to one form first, or saving a file would look
// like a change of it.

import {
  ATTR_BY_NAME,
  attrsFromComponents,
  bindKeyAttribute,
  componentsFromAttrs,
  documentPrograms,
  emptyTextDoc,
  nodeProgramIds,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import { cssHex } from './color';
import { drawnItems, fillOf } from './designLayer';
import { hash } from './hash';
import { radiusOf } from './radius';

export type Attrs = Record<string, unknown>;
type Json = Record<string, unknown>;

/** By attribute (`padding` and `props` by part, a text's by what it is set in): a hash. */
export type Details = Readonly<Record<string, string>>;

/** The attributes whose change is no change of the design, each with the reason. */
export const NOT_THE_DESIGN: Readonly<Record<string, string>> = {
  locked: 'keeps the pointer off the layer in the editor',
  grids: 'guides that only the editor draws',
  exports: 'how the editor saves the layer as a file',
  layer: 'the name by which instances find the layer, never shown',
  ofSet: 'goes with `of`, the component it shows',
};

/** Attributes that are looked at in `look.ts`, because the layout computes some of them. */
const PLACE = new Set(['x', 'y', 'w', 'h']);
/** Attributes that are read into others below. */
const READ_ELSEWHERE = new Set([
  'bind',
  'of',
  'overrides',
  'strokeWidth',
  'strokeAlign',
]);

/** What people call it; an attribute that is not here goes by its own name. */
const NOUNS: Readonly<Record<string, string>> = {
  at: 'position',
  w: 'width',
  h: 'height',
  flipH: 'horizontal flip',
  visible: 'visibility',
  blend: 'blend mode',
  'fill.blend': 'way the fill is blended',
  stroke: 'border',
  effects: 'shadow or blur',
  radius: 'corner radius',
  smoothing: 'corner smoothing',
  clip: 'clipping',
  layout: 'layout',
  justify: 'alignment along the layout',
  align: 'alignment across the layout',
  distribute: 'spacing between its layers',
  'padding.top': 'top padding',
  'padding.right': 'right padding',
  'padding.bottom': 'bottom padding',
  'padding.left': 'left padding',
  reverseZ: 'stacking order',
  wrap: 'wrapping',
  wrapAlign: 'alignment of its wrapped lines',
  wrapGap: 'gap between its wrapped lines',
  wrapTracks: 'width of its wrapped columns',
  strokeInLayout: 'room for its border',
  wSizing: 'width sizing',
  hSizing: 'height sizing',
  bounds: 'smallest and largest size',
  sizeW: 'width sizing',
  sizeH: 'height sizing',
  absolute: 'place outside the layout',
  minW: 'minimum width',
  maxW: 'maximum width',
  minH: 'minimum height',
  maxH: 'maximum height',
  wrapBasis: 'width when it wraps',
  hConstraint: 'horizontal constraint',
  vConstraint: 'vertical constraint',
  autoResize: 'text box sizing',
  vAlign: 'vertical text alignment',
  truncate: 'truncation',
  maxLines: 'line limit',
  leadingTrim: 'leading trim',
  hangingPunct: 'hanging punctuation',
  hangingList: 'hanging list markers',
  points: 'shape',
  subPaths: 'shape',
  fillRule: 'fill rule',
  startHead: 'line start',
  endHead: 'line end',
  sides: 'number of sides',
  innerRatio: 'depth of its points',
  src: 'image',
  fit: 'image fit',
  adjustments: 'image adjustments',
  crop: 'image crop',
  tileScale: 'image tile size',
  defaultVariant: 'default variant',
  axes: 'variant properties',
  variant: 'variant',
  of: 'component',
  interactiveVariants: 'interactive variants',
  propDefs: 'component properties',
  propRefs: 'link to a component property',
  props: 'properties',
  behavior: 'behaviour',
  themes: 'token theme',
  programs: 'program',
  fontSize: 'text size',
  fontWeight: 'text weight',
  fontFamily: 'font',
  fontStyle: 'italics',
  fills: 'text colour',
  lineHeight: 'line height',
  letterSpacing: 'letter spacing',
  textDecoration: 'underline or strikethrough',
  textDecorationStyle: 'underline style',
  textDecorationOffset: 'underline offset',
  textDecorationThickness: 'underline thickness',
  textDecorationColor: 'underline colour',
  textDecorationSkipInk: 'underline gaps',
  textCase: 'letter case',
  hyperlink: 'link',
  textAlign: 'text alignment',
  paragraphSpacing: 'paragraph spacing',
  paragraphIndent: 'paragraph indent',
  textWrapStrategy: 'line breaking',
  listStyle: 'list style',
  parts: 'styling of parts of the text',
};
export const nounOf = (key: string): string =>
  key.startsWith('props.') ? `property ${key.slice(6)}` : (NOUNS[key] ?? key);

/** Ids say which one it is, not how it looks, and a copy has its own. */
const ID_KEYS = new Set(['id', 'referenceId']);

/**
 * A layer or component that a value names. Its id stays readable beside the
 * hash, for the copies of a page (`renamed`).
 */
class Named {
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }
}
export const named = (id: unknown): unknown =>
  typeof id === 'string' ? new Named(id) : id;

/** A value with its keys in one order and without ids; those it names go to `ids`. */
function plain(value: unknown, ids: string[]): unknown {
  if (value instanceof Named) return { named: ids.push(value.id) };
  if (Array.isArray(value)) return value.map((v) => plain(v, ids));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k, v]) => v !== undefined && !ID_KEYS.has(k))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, plain(v, ids)]),
  );
}
export function digest(value: unknown): string {
  const ids: string[] = [];
  const said = hash(JSON.stringify(plain(value, ids)) ?? '');
  return ids.length > 0 ? JSON.stringify([said, ...ids]) : said;
}
type Said = [hashed: string, ...ids: Array<string | string[]>];
const read = (said: string): Said =>
  said.startsWith('[') ? (JSON.parse(said) as Said) : [said];
/**
 * The same details of a copy of the design, whose layers have the ids `idOf`
 * gives. Pasted layers name each other, those of a duplicated page still name
 * the page's own: the copy is untouched with either.
 */
export const renamed = (
  details: Details,
  idOf: (id: string) => string,
): Details =>
  Object.fromEntries(
    Object.entries(details).map(([key, said]) => {
      const [hashed, ...ids] = read(said);
      const either = ids.flat().map((id) => [idOf(id), id]);
      return [key, ids.length > 0 ? JSON.stringify([hashed, ...either]) : said];
    }),
  );
function same(was: string | undefined, is: string | undefined): boolean {
  if (was === is || was === undefined || is === undefined) return was === is;
  const [before, now] = [read(was), read(is)];
  return (
    before[0] === now[0] &&
    before.length === now.length &&
    before.every((id, i) =>
      [id].flat().some((one) => [now[i]!].flat().includes(one)),
    )
  );
}

/** What a value is taken from, in the place of what it came to: that moves with the token. */
type Source = { source?: unknown; modifier?: unknown };
const from = ({ source, modifier }: Source) => ({ from: source, modifier });

/** The item of a list of fills, borders or effects with what is bound in it. */
const ITEM_FIELDS: Readonly<Record<string, string>> = {
  width: 'weight',
  style: 'dashPattern',
};
function bindItem(item: Json, field: string, source: Source): Json {
  const stop = /^paint-stop:(.*)$/.exec(field)?.[1];
  const paint = item.paint as { stops?: Json[] } | undefined;
  if (stop !== undefined && paint?.stops)
    return {
      ...item,
      paint: {
        ...paint,
        stops: paint.stops.map((s) =>
          JSON.stringify(s.id) === stop ? { ...s, color: from(source) } : s,
        ),
      },
    };
  if (field === 'offsetX' || field === 'offsetY')
    return {
      ...item,
      offset: {
        ...(item.offset as Json),
        [field === 'offsetX' ? 'x' : 'y']: from(source),
      },
    };
  return { ...item, [ITEM_FIELDS[field] ?? field]: from(source) };
}

/** Fills, borders or effects as they are seen; one written as a colour is a list of one. */
function itemsOf(
  value: unknown,
  bound: ReadonlyArray<readonly [ref: string, field: string, source: Source]>,
): Json[] {
  if (typeof value === 'string')
    // the only one of its kind, so whatever is bound is bound to it
    return [
      bound.reduce((it, [, field, source]) => bindItem(it, field, source), {
        paint: { type: 'solid', color: cssHex(value) ?? value },
      } as Json),
    ];
  return (drawnItems(value) as Json[]).map((item) => {
    const { visible: _, opacity, blendMode, weight, ...rest } = item;
    const colour = fillOf([{ paint: rest.paint as never }]);
    const width = weight as { kind?: string; value?: unknown } | undefined;
    const seen: Json = {
      ...rest,
      ...(colour ? { paint: { type: 'solid', color: colour } } : {}),
      ...(weight === undefined
        ? {}
        : { weight: width?.kind === 'uniform' ? width.value : weight }),
      ...(opacity === undefined || opacity === 1 ? {} : { opacity }),
      ...(blendMode === undefined || blendMode === 'normal'
        ? {}
        : { blendMode }),
    };
    return bound
      .filter(([ref]) => ref === item.referenceId || ref === item.id)
      .reduce((it, [, field, source]) => bindItem(it, field, source), seen);
  });
}

interface TextJson {
  type?: string;
  text?: string;
  attrs?: Json;
  marks?: Array<{
    type: string;
    attrs?: { value?: unknown; tokenRef?: unknown };
  }>;
  content?: TextJson[];
}

const PARAGRAPH = (emptyTextDoc() as TextJson).content![0]!.attrs!;

/**
 * What a text says and how it is set: for every mark and paragraph attribute
 * the values it has, in the order they first appear, so that another text set
 * the same way is the same. `parts` is where in the text they are.
 */
function textDetails(doc: unknown, bound: ReadonlySet<string>): Details {
  const values = new Map<string, string[]>();
  const add = (key: string, value: unknown) => {
    const seen = values.get(key) ?? [];
    const now = digest(value);
    if (!seen.includes(now)) values.set(key, [...seen, now]);
  };
  const runs: Array<{ text: string; marks: Map<string, unknown> }> = [];
  const says: string[] = [];
  const paragraphs: Json[] = [];
  const walk = (n: TextJson) => {
    if (n.type === 'paragraph') {
      says.push('');
      paragraphs.push({ ...PARAGRAPH, ...n.attrs });
    } else if (n.type === 'text' && n.text) {
      says.push((says.pop() ?? '') + n.text);
      const marks = new Map<string, unknown>();
      for (const { type, attrs } of n.marks ?? [])
        if (!bound.has(type))
          marks.set(
            type,
            attrs?.tokenRef
              ? { from: attrs.tokenRef }
              : type === 'fills'
                ? itemsOf(attrs?.value, [])
                : attrs?.value,
          );
      // the weight of a text that names none
      if (marks.get('fontWeight') === 400) marks.delete('fontWeight');
      runs.push({ text: n.text, marks });
    } else if (n.type !== 'doc') add('listStyle', { type: n.type, ...n.attrs });
    n.content?.forEach(walk);
  };
  walk((doc ?? {}) as TextJson);
  for (const key of new Set(paragraphs.flatMap((p) => Object.keys(p))))
    if (paragraphs.some((p) => p[key] !== PARAGRAPH[key]))
      for (const p of paragraphs) add(key, p[key] ?? null);
  const types = new Set(runs.flatMap((r) => [...r.marks.keys()]));
  for (const type of types)
    for (const { marks } of runs) add(type, marks.get(type) ?? null);
  return {
    text: digest(says),
    ...Object.fromEntries([...values].map(([k, v]) => [k, v.join(' ')])),
    ...(runs.length > 1
      ? { parts: digest(runs.map((r) => [r.text.length, [...r.marks]])) }
      : {}),
  };
}

/** The attributes of a layer as the canvas keeps them: no defaults, nothing implied left out. */
export function storedAttrs({ type, attrs }: CrystalNode): Attrs {
  const { components, name } = componentsFromAttrs(type, attrs, null);
  return attrsFromComponents(type, name, components) as Attrs;
}

const CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

/** The attribute that a key of `bind` decides (or a part of it), as `detailsOf` names it. */
function boundKey(key: string): string {
  if (key.startsWith('cornerRadius:')) return 'radius';
  if (key.startsWith('borderSide:')) return 'stroke';
  if (key.startsWith('fill-range:')) return 'fills';
  const side = /^layout:padding(\w+)$/.exec(key)?.[1];
  if (side) return `padding.${side.toLowerCase()}`;
  const text = /^text:(\w+)$/.exec(key)?.[1];
  if (text) return text === 'content' ? 'text' : text;
  return bindKeyAttribute(key) ?? key;
}

interface PropDef {
  id?: string;
  type?: string;
  defaultValue?: unknown;
  preferredValues?: unknown[];
}
/** The components that a property to swap them names. */
const namingDef = (def: PropDef): PropDef =>
  def.type === 'instanceSwap'
    ? {
        ...def,
        defaultValue: named(def.defaultValue),
        preferredValues: def.preferredValues?.map(named),
      }
    : def;
/** Whether the value of a property of this component names another component. */
export const swaps = (
  doc: CrystalDocument,
  set: unknown,
  property: string | undefined,
): boolean =>
  (doc.nodes.get(String(set))?.attrs.propDefs as PropDef[] | undefined)?.some(
    ({ id, type }) => id === property && type === 'instanceSwap',
  ) ?? false;

/** Everything a layer says; `attrs` as `storedAttrs` gives them. */
export function detailsOf(
  doc: CrystalDocument,
  node: CrystalNode,
  attrs: Attrs,
): Details {
  const bind = Object.entries((attrs.bind ?? {}) as Record<string, Source>);
  const items = (kind: string) =>
    bind.flatMap(([key, source]) => {
      const [, of, ref, field] =
        /^(fill|stroke|effect):([^:]+):(.*)$/.exec(key) ?? [];
      return of === kind ? [[ref!, field!, source] as const] : [];
    });
  const out: Record<string, string> = {};
  const say = (key: string, value: unknown) => {
    if (value !== undefined) out[key] = digest(value);
  };
  for (const [attr, value] of Object.entries(attrs)) {
    if (attr === 'name' || attr in NOT_THE_DESIGN) continue;
    if (PLACE.has(attr) || READ_ELSEWHERE.has(attr)) continue;
    if (attr === 'fill') {
      const fills = itemsOf(value, items('fill'));
      if (fills.length === 0) continue;
      say(attr, fills);
      // of one colour, `check` compares the colour; the rest is said here
      const { paint: _, opacity: __, ...more } = fills[0]!;
      if (fills.length === 1 && digest(more) !== digest({}))
        say('fill.blend', more);
    } else if (attr === 'stroke') {
      const borders = itemsOf(value, items('stroke')).map((b) => ({
        weight: attrs.strokeWidth ?? 1,
        position: attrs.strokeAlign ?? 'center',
        ...b,
      }));
      if (borders.length > 0) say(attr, borders);
    } else if (attr === 'effects') {
      const effects = itemsOf(value, items('effect'));
      if (effects.length > 0) say(attr, effects);
    } else if (attr === 'radius') say(attr, radiusOf(value) ?? value);
    else if (attr === 'padding')
      ['top', 'right', 'bottom', 'left'].forEach((side, i) =>
        say(`${attr}.${side}`, Array.isArray(value) ? value[i] : value),
      );
    else if (attr === 'props')
      for (const [id, prop] of Object.entries(value as Json))
        say(`${attr}.${id}`, swaps(doc, attrs.ofSet, id) ? named(prop) : prop);
    else if (attr === 'propDefs')
      say(attr, (value as PropDef[]).map(namingDef));
    else if (attr === 'behavior')
      say(
        attr,
        (value as Json[]).map((entry) => ({
          ...entry,
          nodeRefs: Object.entries((entry.nodeRefs ?? {}) as Json).map(
            ([alias, id]) => [alias, named(id)],
          ),
        })),
      );
    else if (attr === 'defaultVariant')
      // which one it is: a copy has other ids
      say(attr, doc.childOrder.get(`node:${node.id}`)?.indexOf(String(value)));
    else say(attr, value);
  }
  const sources = new Map<string, Array<[string, unknown]>>();
  for (const [key, source] of bind) {
    if (/^(fill|stroke|effect):/.test(key)) continue;
    const at = boundKey(key);
    sources.set(at, [...(sources.get(at) ?? []), [key, from(source)]]);
  }
  if (node.text)
    Object.assign(out, textDetails(node.text, new Set(sources.keys())));
  for (const [key, bound] of sources) {
    // one corner may be bound while the others keep a radius of their own
    const corners = CORNERS.map((corner, i) =>
      bound.some(([k]) => k === `cornerRadius:${corner}`) ||
      !Array.isArray(attrs.radius)
        ? null
        : (attrs.radius[i] as unknown),
    );
    say(key, key === 'radius' ? [bound, corners] : bound);
  }
  const programs = documentPrograms(doc);
  const drawnBy = [...nodeProgramIds(node)].map((id) => programs.get(id));
  if (drawnBy.length > 0) say('programs', drawnBy);
  return out;
}

/** What a row or column says of itself besides being one. */
export const isLayoutPart = (key: string) =>
  ATTR_BY_NAME.get(key.split('.')[0]!)?.group === 'layout' && key !== 'layout';

/** What marks of a text say, which only counts while there is a text. */
const isTextPart = (key: string, of: Details) =>
  of.text !== undefined && !ATTR_BY_NAME.has(key) && key !== 'text';

/** The keys that differ, without what follows from another: the setting of a text that is empty. */
export function differing(was: Details, is: Details): string[] {
  const empty = digest(['']);
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].filter(
    (key) =>
      !same(was[key], is[key]) &&
      !(isTextPart(key, was) && (was.text === empty || is.text === empty)) &&
      // where the parts are moves with the words
      !(key === 'parts' && was.text !== is.text),
  );
}
