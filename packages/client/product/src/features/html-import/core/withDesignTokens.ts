import type {
  SourceImportIR,
  SourceImportTokenBinding,
} from '@repo/engine/import';
import { textFragmentToPmJson, type BaseNode } from '@repo/engine/nodes';
import type { ColorModifier } from '@repo/engine/tokens';
import { cssToRgba, type Paint, type RGBA } from '@repo/paint';
import {
  CORNER_KEYS,
  cornerValueAt,
  generateId,
  uniformValueOrNull,
} from '@repo/shared';
import type { HtmlDesignToken, HtmlDesignTokens } from './htmlDesignFormat';

type Target = SourceImportTokenBinding['target'];
/** A token as one property uses it: a colour may be used at another opacity. */
interface Use {
  readonly token: HtmlDesignToken;
  readonly modifier?: ColorModifier;
}
interface TextJson {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly content?: readonly TextJson[];
  readonly marks?: readonly TextJson[];
}
interface Length {
  readonly value: number;
  readonly unit: 'px' | 'percent';
}

/** Half a step of an 8-bit channel, and what a round trip through OKLab adds. */
const COLOR_STEP = 0.006;
/** What a browser's layout units round a length by. */
const LENGTH_STEP = 1 / 32;
const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;

/**
 * Binds the layers to the tokens their elements' styles name, and gives them back their own
 * names. A property is bound only where it holds the token's value, so a layer looks the same
 * bound or not, and what the capture turned into something else stays a plain value.
 */
export function withDesignTokens(
  ir: SourceImportIR,
  { set, values, layers }: HtmlDesignTokens,
): SourceImportIR {
  const bindings: SourceImportTokenBinding[] = [];
  const markOf = (name: string) => /tokens-[\da-f-]{36}/.exec(name)?.[0];
  const pages = ir.pages.map((page) => {
    const marks = new Map<string, string>();
    const nodes = page.nodes.map((node): BaseNode => {
      const mark = markOf(node.name);
      const layer = mark === undefined ? undefined : layers.get(mark);
      if (mark !== undefined && layer) marks.set(node.id, mark);
      // The words of a marked element are a layer of their own, named by what they say.
      const look =
        layer ??
        (node.type === 'text' && node.parentId !== null
          ? layers.get(marks.get(node.parentId) ?? '')
          : undefined);
      if (!look) return node;
      const { node: identified, targets } = boundNode(node, look.style, values);
      for (const target of targets)
        bindings.push({ nodeId: node.id, ...target });
      return layer && mark !== undefined
        ? { ...identified, name: node.name.replace(mark, layer.name) }
        : identified;
    });
    return { ...page, nodes };
  });
  const tokens = [...new Set(values.values())];
  return tokens.length === 0
    ? { ...ir, pages }
    : { ...ir, pages, tokens: { set, tokens, bindings } };
}

function boundNode(
  node: BaseNode,
  style: Readonly<Record<string, string>>,
  values: HtmlDesignTokens['values'],
): {
  readonly node: BaseNode;
  readonly targets: readonly Omit<SourceImportTokenBinding, 'nodeId'>[];
} {
  const targets = new Map<string, Omit<SourceImportTokenBinding, 'nodeId'>>();
  const bind = (target: Target, { token, modifier }: Use) =>
    targets.set(JSON.stringify(target), {
      target,
      path: token.path,
      ...(modifier ? { modifier } : {}),
    });
  const uses = (value: string) => tokenUses(value, values);
  const length = (
    part: string | undefined,
    current: number | undefined,
    target: Target,
  ) => {
    const [use] = uses(part ?? '');
    const expected = use && lengthOf(use.token);
    if (
      use &&
      expected?.unit === 'px' &&
      current !== undefined &&
      Math.abs(expected.value - current) <= LENGTH_STEP
    )
      bind(target, use);
  };

  const isText = node.type === 'text';
  // An item is bound by its identity, which the document would only give it later.
  const identified = <Item extends { referenceId?: string }>(
    items: readonly Item[],
  ): Item[] =>
    items.map((item) => ({
      ...item,
      referenceId: item.referenceId ?? generateId(),
    }));
  const components = {
    ...node.components,
    ...(node.components.fills && !isText
      ? { fills: { fills: identified(node.components.fills.fills) } }
      : {}),
    ...(node.components.strokes
      ? { strokes: { strokes: identified(node.components.strokes.strokes) } }
      : {}),
    ...(node.components.effects
      ? { effects: { effects: identified(node.components.effects.effects) } }
      : {}),
  };
  const {
    transform,
    appearance,
    layoutChild,
    cornerRadius,
    children,
    fills,
    strokes,
    effects,
  } = components;
  const flex = children?.flexLayout;

  const paints = (
    paint: Paint,
    value: string,
    target: (stopId?: string) => Target,
  ) => {
    if (paint.type === 'solid') {
      const use = uses(value).find((one) =>
        showsColor(one, paint.color, values),
      );
      if (use) bind(target(), use);
    } else if ('stops' in paint)
      for (const [at, use] of gradientUses(paint.stops, value, values))
        bind(target(paint.stops[at]!.id), use);
  };

  for (const [property, value] of Object.entries(style)) {
    const parts = splitTop(value);
    if (property === 'width' || property === 'height')
      length(value, transform[property], {
        kind: 'transform',
        field: property,
      });
    else if (/^(min|max)(Width|Height)$/.test(property)) {
      const field = property as
        'minWidth' | 'maxWidth' | 'minHeight' | 'maxHeight';
      const bounds =
        layoutChild?.bounds[
          field.endsWith('Width') ? 'horizontal' : 'vertical'
        ];
      length(value, bounds?.[field.startsWith('min') ? 'min' : 'max'], {
        kind: 'transform',
        field,
      });
    } else if (/^(gap|rowGap|columnGap)$/.test(property) && flex) {
      const [row, column = row] = parts;
      const rowGap = property === 'columnGap' ? undefined : row;
      const columnGap = property === 'rowGap' ? undefined : column;
      const isColumn = flex.direction === 'vertical';
      length(isColumn ? rowGap : columnGap, flex.distribution.gap, {
        kind: 'layout',
        field: 'gap',
      });
      length(isColumn ? columnGap : rowGap, flex.counterAxis.gap, {
        kind: 'layout',
        field: 'counterAxisSpacing',
      });
    } else if (property.startsWith('padding') && flex) {
      for (const [at, side] of SIDES.entries())
        length(
          sidePart(property.slice('padding'.length), parts, at),
          flex.padding[
            side.toLowerCase() as 'top' | 'right' | 'bottom' | 'left'
          ],
          { kind: 'layout', field: `padding${side}` },
        );
    } else if (property === 'borderRadius' && cornerRadius) {
      const corners = CORNER_KEYS.map((corner) =>
        cornerValueAt(cornerRadius.cornerRadius, corner),
      );
      if (parts.length === 1 && corners.every((one) => one === corners[0]))
        length(value, corners[0], { kind: 'cornerRadius', field: 'all' });
      else if (!parts.includes('/'))
        for (const [at, corner] of CORNER_KEYS.entries())
          length(
            sidePart('', parts, at),
            cornerValueAt(cornerRadius.cornerRadius, corner),
            { kind: 'cornerRadius', field: corner },
          );
    } else if (/^border(Top|Bottom)(Left|Right)Radius$/.test(property)) {
      const corner = CORNER_KEYS.find(
        (key) => property.toLowerCase() === `border${key}radius`.toLowerCase(),
      );
      if (corner && cornerRadius)
        length(value, cornerValueAt(cornerRadius.cornerRadius, corner), {
          kind: 'cornerRadius',
          field: corner,
        });
    } else if (property === 'opacity') {
      const [use] = uses(value);
      const expected = use && ratioOf(use.token);
      if (
        use &&
        expected !== undefined &&
        Math.abs(expected - appearance.opacity) <= COLOR_STEP
      )
        bind({ kind: 'appearance', field: 'opacity' }, use);
    } else if (/^background(Color|Image)?$/.test(property) && !isText)
      for (const { paint, referenceId } of fills?.fills ?? [])
        paints(paint, value, (stopId) => ({
          kind: 'fill',
          fillKey: referenceId!,
          field: 'paint',
          ...(stopId === undefined ? {} : { stopId }),
        }));
    else if (/^(border|outline)/.test(property)) {
      for (const { paint, weight, referenceId } of strokes?.strokes ?? []) {
        const strokeKey = referenceId!;
        paints(paint, value, (stopId) => ({
          kind: 'stroke',
          strokeKey,
          field: 'paint',
          ...(stopId === undefined ? {} : { stopId }),
        }));
        for (const part of parts)
          length(part, uniformValueOrNull(weight) ?? undefined, {
            kind: 'stroke',
            strokeKey,
            field: 'width',
          });
      }
      // Borders that differ by side are drawn as a strip each.
      if (node.name.endsWith(' border') && !isText)
        for (const { paint, referenceId } of fills?.fills ?? [])
          paints(paint, value, () => ({
            kind: 'fill',
            fillKey: referenceId!,
            field: 'paint',
          }));
    } else if (/^(boxShadow|textShadow|filter)$/.test(property))
      for (const effect of effects?.effects ?? []) {
        if (effect.type === 'program' || !effect.color) continue;
        const { color } = effect;
        const use = uses(value).find((one) => showsColor(one, color, values));
        if (use)
          bind(
            {
              kind: 'effect',
              effectKey: effect.referenceId!,
              field: 'color',
            },
            use,
          );
      }
  }
  if (components.text) bindText(components.text.doc, style, uses, values, bind);
  return { node: { ...node, components }, targets: [...targets.values()] };
}

/** Binds what every word of a text has in common. */
function bindText(
  doc: NonNullable<BaseNode['components']['text']>['doc'],
  style: Readonly<Record<string, string>>,
  uses: (value: string) => Use[],
  values: HtmlDesignTokens['values'],
  bind: (target: Target, use: Use) => void,
): void {
  const { content = [] } = textFragmentToPmJson(doc) as TextJson;
  const runs = content.flatMap((paragraph) =>
    (paragraph.content ?? [])
      .filter((run) => run.type === 'text')
      .map(
        (run) =>
          new Map(
            (run.marks ?? []).map((mark): [string, unknown] => [
              mark.type,
              mark.attrs?.value,
            ]),
          ),
      ),
  );
  if (runs.length === 0) return;
  const everyRun = (test: (marks: ReadonlyMap<string, unknown>) => boolean) =>
    runs.every(test);

  const [color] = uses(style.color ?? '');
  if (
    color &&
    everyRun((marks) => {
      const fills = marks.get('fills') as
        readonly { readonly paint: Paint }[] | undefined;
      const paint = fills?.length === 1 ? fills[0]!.paint : undefined;
      return paint?.type === 'solid' && showsColor(color, paint.color, values);
    })
  )
    bind(
      { kind: 'fill', fillKey: 'text', field: 'paint', itemIndex: 0 },
      color,
    );

  const [family] = uses(style.fontFamily ?? '');
  if (
    family &&
    everyRun(
      (marks) =>
        String(marks.get('fontFamily')).toLowerCase() ===
        family.token.source.toLowerCase(),
    )
  )
    bind({ kind: 'text', field: 'fontFamily' }, family);

  const [weight] = uses(style.fontWeight ?? '');
  if (
    weight &&
    everyRun(
      (marks) =>
        Number(marks.get('fontWeight') ?? 400) === Number(weight.token.source),
    )
  )
    bind({ kind: 'text', field: 'fontWeight' }, weight);

  for (const field of ['fontSize', 'lineHeight', 'letterSpacing'] as const) {
    const [use] = uses(style[field] ?? '');
    const expected = use && lengthOf(use.token);
    if (
      use &&
      expected &&
      everyRun((marks) => {
        const size = Number(marks.get('fontSize'));
        const value = marks.get(field);
        const current =
          typeof value === 'number' ? { unit: 'px', value } : (value as Length);
        const px = ({
          unit,
          value: amount,
        }: {
          unit: string;
          value: number;
        }) => (unit === 'percent' ? (amount * size) / 100 : amount);
        return (
          typeof current?.value === 'number' &&
          Math.abs(px(current) - px(expected)) <= LENGTH_STEP
        );
      })
    )
      bind({ kind: 'text', field }, use);
  }
}

/** The tokens a CSS value names, each with the opacity it is mixed to. */
function tokenUses(value: string, values: HtmlDesignTokens['values']): Use[] {
  const pattern =
    /color-mix\(\s*(?:in [\w-]+\s*,)?\s*var\((--[\w-]+)\)\s+(var\((--[\w-]+)\)|[\d.]+%)\s*,\s*transparent\s*\)|var\((--[\w-]+)\)/g;
  return [...value.matchAll(pattern)].flatMap(
    ([, mixed, amount, amountToken, plain]): Use[] => {
      const token = values.get(mixed ?? plain ?? '');
      if (!token) return [];
      if (mixed === undefined) return [{ token }];
      const opacity =
        amountToken === undefined
          ? String(Number((parseFloat(amount!) / 100).toFixed(5)))
          : values.get(amountToken) && `{${values.get(amountToken)!.path}}`;
      return opacity
        ? [
            {
              token,
              modifier: { type: 'alpha', value: opacity, space: 'srgb' },
            },
          ]
        : [];
    },
  );
}

/**
 * The token each stop of a gradient takes its colour from: the one its own place in the CSS
 * names, since several tokens, or a plain colour beside them, may look the same.
 */
function gradientUses(
  stops: readonly { readonly color: RGBA }[],
  value: string,
  values: HtmlDesignTokens['values'],
): [number, Use][] {
  let best: [number, Use][] = [];
  for (const { 0: name, index } of value.matchAll(/gradient\(/g)) {
    const parts = argumentsAt(value, index + name.length);
    // The shape and the direction stand before the stops.
    const written = parts.slice(-stops.length);
    if (parts.length - written.length > 1 || written.length < stops.length)
      continue;
    const found = written.flatMap((part, at): [number, Use][] => {
      const [use] = tokenUses(part, values);
      return use && showsColor(use, stops[at]!.color, values)
        ? [[at, use]]
        : [];
    });
    if (found.length > best.length) best = found;
  }
  return best;
}

/** The arguments of a CSS function whose parenthesis opens before `start`. */
function argumentsAt(value: string, start: number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = start;
  for (let at = start; at < value.length; at += 1) {
    const letter = value[at];
    if (letter === '(') depth += 1;
    else if ((letter === ',' || letter === ')') && depth === 0) {
      parts.push(value.slice(from, at));
      from = at + 1;
      if (letter === ')') break;
    } else if (letter === ')') depth -= 1;
  }
  return parts;
}

function showsColor(
  { token, modifier }: Use,
  color: RGBA,
  values: HtmlDesignTokens['values'],
): boolean {
  const base = token.type === 'color' ? cssToRgba(token.source) : undefined;
  if (!base) return false;
  const named =
    modifier &&
    [...values.values()].find(({ path }) => modifier.value === `{${path}}`);
  const a = !modifier
    ? base.a
    : named
      ? ratioOf(named)
      : Number(modifier.value);
  return (
    a !== undefined &&
    Math.abs(a - color.a) <= COLOR_STEP &&
    (['r', 'g', 'b'] as const).every(
      (channel) => Math.abs(base[channel] - color[channel]) <= COLOR_STEP,
    )
  );
}

function lengthOf({ source }: HtmlDesignToken): Length | undefined {
  const [, amount, unit] = /^(-?[\d.]+)(px|rem|%)?$/.exec(source) ?? [];
  if (amount === undefined) return undefined;
  return unit === '%'
    ? { value: Number(amount), unit: 'percent' }
    : { value: Number(amount) * (unit === 'rem' ? 16 : 1), unit: 'px' };
}

function ratioOf(token: HtmlDesignToken): number | undefined {
  const length = lengthOf(token);
  return length?.unit === 'percent' ? length.value / 100 : length?.value;
}

/** A value's parts, with what stands in brackets kept whole. */
function splitTop(value: string): string[] {
  return value.match(/(?:[^\s(]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];
}

/** The part of a one- to four-part shorthand for a side (or corner), clockwise from the top. */
function sidePart(
  suffix: string,
  parts: readonly string[],
  at: number,
): string | undefined {
  const side = SIDES[at]!;
  if (suffix === side) return parts[0];
  if (suffix === 'Block')
    return at % 2 === 0 ? (parts[at / 2] ?? parts[0]) : undefined;
  if (suffix === 'Inline')
    return at % 2 === 1
      ? ((at === 1 ? parts[1] : undefined) ?? parts[0])
      : undefined;
  return suffix === '' ? (parts[at] ?? parts[at - 2] ?? parts[0]) : undefined;
}
