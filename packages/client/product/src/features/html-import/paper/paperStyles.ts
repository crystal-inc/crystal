/**
 * A copied Paper layer's look as React style props. Paper keeps plain CSS properties as they are
 * (`styles`) and what its panels edit as data (`styleMeta`): fills, borders, shadows, filters.
 * Lists there run from the bottom up, CSS's from the top down.
 */
import { cssToRgba, rgbaToHex, rgbaToHex8 } from '@repo/paint';
import type { HtmlDesignToken } from '../core/htmlDesignFormat';
import type { PaperClipboard } from './paperClipboard';
import { paperToken } from './paperToken';

export type Style = Record<string, string | number>;
type Values = Readonly<Record<string, unknown>>;

const isValues = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const visible = (value: unknown): value is Values =>
  isValues(value) && value.isVisible !== false;

/** The visible items of a panel's list, top one first. */
const list = (value: unknown): Values[] =>
  Array.isArray(value) ? value.filter(visible).reverse() : [];

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' ? value : fallback;

const text = (value: unknown, fallback = ''): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : fallback;

const percent = (value: number): string =>
  `${Number((value * 100).toFixed(3))}%`;

const SIDES = {
  all: '',
  top: 'Top',
  right: 'Right',
  bottom: 'Bottom',
  left: 'Left',
} as const;

const KNOWN = new Set(
  `fill borders outline innerShadow outerShadow outerShadowType filter backdropFilter textStroke
  textDecoration lineClamp svgFill svgStroke`.split(/\s+/),
);

/**
 * Most characters the tokens put in, all together. A token can name others, so a few short ones
 * can stand for a text without end; 10 000 long ones under three names each take about 3 000 000.
 */
const MAX_PUT_IN = 50_000_000;

export class PaperStyles {
  private readonly tokens: PaperClipboard['tokens'];
  private readonly clipboard: PaperClipboard;
  /** The tokens worked out so far, as plain values. */
  private readonly values = new Map<string, string>();
  private putIn = 0;
  /** Panels this reader does not know, by name. */
  readonly unknown = new Set<string>();

  constructor(clipboard: PaperClipboard) {
    this.clipboard = clipboard;
    this.tokens = clipboard.tokens;
  }

  /** The custom properties the design has each token under, with the token's id. */
  private tokenNames(): [string, string][] {
    const names = new Map<string, string>();
    for (const [id, token] of Object.entries(this.tokens)) {
      names.set(propertyOf(id), id);
      names.set(`--${token.name}`, id);
    }
    for (const { bindings } of Object.values(this.clipboard.components))
      for (const [name, id] of Object.entries(bindings.tokens))
        names.set(name, id);
    return [...names].filter(
      ([name, id]) => /^--[\w-]+$/.test(name) && this.tokens[id],
    );
  }

  /** The tokens Crystal has a kind for, by custom property; `leftOut` names the others. */
  designTokens(): {
    values: Map<string, HtmlDesignToken>;
    leftOut: string[];
  } {
    const paths = new Set<string>();
    const leftOut: string[] = [];
    const byId = new Map<string, HtmlDesignToken>();
    for (const [id, { name, type }] of Object.entries(this.tokens)) {
      const token = paperToken(name, type, this.token(id), paths);
      if (token) byId.set(id, token);
      else leftOut.push(name);
    }
    const values = this.tokenNames().flatMap(
      ([name, id]): [string, HtmlDesignToken][] => {
        const token = byId.get(id);
        return token ? [[name, token]] : [];
      },
    );
    return { values: new Map(values), leftOut };
  }

  /** `:root` with the value of every token, under each name the design uses for it. */
  tokenSheet(): string {
    const declarations = this.tokenNames().map(
      ([name, id]) => `${name}:${this.token(id).replace(/[;{}<]/g, '')}`,
    );
    return declarations.length ? `:root{${declarations.join(';')}}` : '';
  }

  /** A token's own value, nothing for one that comes back to itself or past `MAX_PUT_IN`. */
  private token(id: string): string {
    let value = this.values.get(id);
    if (value === undefined) {
      this.values.set(id, '');
      value = this.tokenValue(id);
      this.values.set(id, value);
    }
    this.putIn += value.length;
    return this.putIn > MAX_PUT_IN ? '' : value;
  }

  private tokenValue(id: string): string {
    const token = this.tokens[id];
    if (!token) return '';
    if (token.type === 'color')
      return this.color(token.value, true) ?? 'transparent';
    if (token.type === 'opacity' && typeof token.value === 'number')
      return percent(token.value);
    const value = this.plain(token.value);
    return token.type === 'fontFamily' ? fontStack(value) : value;
  }

  /** A plain value, naming its tokens by their custom properties. */
  private written(value: unknown): string | number | null {
    if (typeof value === 'number') return value;
    if (typeof value !== 'string') return null;
    return value.replace(/\bt:[\w-]+/g, (id) =>
      this.tokens[id] ? `var(${propertyOf(id)})` : id,
    );
  }

  /** A length of a panel: a number there counts pixels. */
  private length(value: unknown, fallback: string): string {
    const written = this.written(value) ?? fallback;
    return /^-?[\d.]+$/.test(String(written)) ? `${written}px` : `${written}`;
  }

  /** A value of a layer's own styles with those of its tokens in place. */
  plain(value: unknown): string {
    return text(value).replace(/\bt:[\w-]+/g, (id) =>
      this.tokens[id] ? this.token(id) : id,
    );
  }

  /**
   * A colour: a token, a value in OKLCH, or either at another opacity. `plain`: with the
   * token's value rather than its custom property, for what is not CSS.
   */
  color(value: unknown, plain = false): string | null {
    const named = (id: string) =>
      plain ? this.token(id) : this.tokens[id] && `var(${propertyOf(id)})`;
    if (typeof value === 'string')
      return this.tokens[value] ? (named(value) ?? null) : value;
    if (!isValues(value)) return null;
    if (value.type === 'alpha') {
      const base = this.color(value.base, plain);
      const alpha =
        typeof value.alpha === 'number'
          ? percent(value.alpha)
          : named(text(value.alpha));
      if (!base || !alpha) return base;
      const own = plain ? cssToRgba(base) : null;
      const share = parseFloat(alpha) / (alpha.endsWith('%') ? 100 : 1);
      return own && Number.isFinite(share)
        ? rgbaToHex8({ ...own, a: own.a * share })
        : `color-mix(in oklab, ${base} ${alpha}, transparent)`;
    }
    if (!isValues(value.value)) return null;
    const { mode, l, c, h, alpha } = value.value;
    if (mode !== 'oklch') return null;
    const rgba = cssToRgba(
      `oklch(${numberOr(l, 0)} ${numberOr(c, 0)} ${numberOr(h, 0)} / ${numberOr(alpha, 1)})`,
    );
    if (!rgba) return null;
    return rgba.a < 1 ? rgbaToHex8(rgba) : rgbaToHex(rgba);
  }

  /** `isText`: the fills paint the letters rather than the box. */
  style(
    { styles, styleMeta }: { styles?: unknown; styleMeta?: unknown },
    isText = false,
  ): Style {
    const style: Style = {};
    if (isValues(styles))
      for (const [name, value] of Object.entries(styles)) {
        const written = this.written(value);
        if (written === null) continue;
        style[name] =
          name === 'fontFamily' && value === written
            ? fontStack(String(written))
            : written;
      }
    if (!isValues(styleMeta)) return style;
    for (const name of Object.keys(styleMeta))
      if (!KNOWN.has(name)) this.unknown.add(name);
    if (styleMeta.fill !== undefined)
      Object.assign(style, this.fills(list(styleMeta.fill), isText));
    this.borders(styleMeta.borders, style);
    this.shadows(styleMeta, isText, style);
    this.text(styleMeta, style);
    if (visible(styleMeta.outline)) {
      const { width, offset, style: line, color } = styleMeta.outline;
      style.outline = `${this.length(width, '1px')} ${text(line, 'solid')} ${this.color(color) ?? 'transparent'}`;
      style.outlineOffset = this.length(offset, '0px');
    }
    const backdrop = this.filters(styleMeta.backdropFilter);
    if (backdrop) style.backdropFilter = backdrop;
    return style;
  }

  private fills(fills: readonly Values[], isText: boolean): Style {
    const base = fills.at(-1);
    const [only] = fills;
    if (isText) {
      if (!only) return { color: 'transparent' };
      if (only.type === 'solid')
        return { color: this.color(only.color) ?? 'transparent' };
    }
    const solid = base?.type === 'solid' ? this.color(base.color) : null;
    const layers = (solid ? fills.slice(0, -1) : fills).flatMap((fill) => {
      const image = this.paint(fill);
      return image ? [{ ...image, blend: text(fill.blendMode, 'normal') }] : [];
    });
    const joined = (key: keyof (typeof layers)[number]) =>
      layers.map((layer) => layer[key]).join(', ');
    return {
      ...(solid ? { backgroundColor: solid } : {}),
      ...(layers.length
        ? {
            backgroundImage: joined('image'),
            backgroundSize: joined('size'),
            backgroundPosition: joined('position'),
            backgroundRepeat: joined('repeat'),
            backgroundOrigin: 'border-box',
            ...(layers.some(({ blend }) => blend !== 'normal')
              ? { backgroundBlendMode: joined('blend') }
              : {}),
          }
        : {}),
      ...(isText
        ? {
            color: 'transparent',
            backgroundClip: 'text',
            WebkitBackgroundClip: 'text',
          }
        : {}),
    };
  }

  private paint(
    fill: Values,
  ): { image: string; size: string; position: string; repeat: string } | null {
    const box = { size: 'auto', position: '0% 0%', repeat: 'repeat' };
    if (fill.type === 'solid') {
      const color = this.color(fill.color);
      if (!color) return null;
      return { image: `linear-gradient(${color}, ${color})`, ...box };
    }
    if (fill.type === 'gradient') {
      const image = this.gradient(fill);
      return image ? { image, ...box } : null;
    }
    const url = this.imageUrl(fill.imageId);
    if (!url) return null;
    const sizeX = text(fill.sizeX, 'cover');
    return {
      image: `url("${url}")`,
      size: /^(cover|contain)$/.test(sizeX)
        ? sizeX
        : `${sizeX} ${text(fill.sizeY, 'auto')}`,
      position: `${text(fill.positionX, '50%')} ${text(fill.positionY, '50%')}`,
      repeat: text(fill.repeat, 'no-repeat'),
    };
  }

  private gradient(fill: Values): string | null {
    const stops = (Array.isArray(fill.stops) ? fill.stops : [])
      .filter(isValues)
      .flatMap((stop) => {
        const color = this.color(stop.color);
        return color ? [`${color} ${percent(numberOr(stop.position, 0))}`] : [];
      });
    if (stops.length < 2) return null;
    const center = isValues(fill.center) ? fill.center : {};
    // Paper measures the centre from the bottom.
    const at = `at ${percent(numberOr(center.x, 0.5))} ${percent(1 - numberOr(center.y, 0.5))}`;
    const angle = numberOr(fill.angle, 0);
    const mix = `in ${/^[a-z][a-z\d-]*$/.test(text(fill.interpolation)) ? text(fill.interpolation) : 'oklab'}`;
    const colors = stops.join(', ');
    if (fill.shape === 'conic')
      return `conic-gradient(from ${angle}deg ${at} ${mix}, ${colors})`;
    if (fill.shape !== 'radial')
      return `linear-gradient(${angle}deg ${mix}, ${colors})`;
    const across = fill.crossAxisLength;
    const shape =
      typeof across === 'number'
        ? `ellipse ${percent(across / 2)} ${percent(numberOr(fill.length, 1) / 2)}`
        : 'circle farthest-corner';
    return `radial-gradient(${shape} ${at} ${mix}, ${colors})`;
  }

  /** Where Paper serves a file's picture, which it lets any origin read. */
  imageUrl(id: unknown): string | null {
    const { fileId, images } = this.clipboard;
    if (typeof id !== 'string' || !Object.hasOwn(images, id)) return null;
    const path = `${fileId}/${id}.${images[id]!.extension}`;
    return /^\w+\/\w+\.\w+$/.test(path)
      ? `https://app.paper.design/file-assets/${path}`
      : null;
  }

  private borders(borders: unknown, style: Style): void {
    if (!isValues(borders)) return;
    for (const [key, side] of Object.entries(SIDES)) {
      const border = borders[key];
      if (!visible(border)) continue;
      const name = (part: string) => `border${side}${part}`;
      style[name('Width')] = this.length(border.width, '1px');
      style[name('Style')] = text(border.style, 'solid');
      style[name('Color')] = this.color(border.color) ?? 'transparent';
    }
  }

  private shadow(shadow: Values, spread: boolean): string {
    return [
      this.color(shadow.color) ?? 'transparent',
      this.length(shadow.offsetX, '0px'),
      this.length(shadow.offsetY, '0px'),
      this.length(shadow.blur, '0px'),
      ...(spread ? [this.length(shadow.spread, '0px')] : []),
    ].join(' ');
  }

  private shadows(meta: Values, isText: boolean, style: Style): void {
    const outer = list(meta.outerShadow);
    const inner = list(meta.innerShadow);
    const filters = [this.filters(meta.filter)];
    const boxes = inner.map((shadow) => `inset ${this.shadow(shadow, true)}`);
    if (isText && outer.length)
      style.textShadow = outer
        .map((shadow) => this.shadow(shadow, false))
        .join(', ');
    else if (meta.outerShadowType === 'filter')
      filters.push(
        ...outer.map((shadow) => `drop-shadow(${this.shadow(shadow, false)})`),
      );
    else boxes.push(...outer.map((shadow) => this.shadow(shadow, true)));
    if (boxes.length) style.boxShadow = boxes.join(', ');
    const filter = filters.filter(Boolean).join(' ');
    if (filter) style.filter = filter;
  }

  private filters(filters: unknown): string {
    return (Array.isArray(filters) ? filters.filter(visible) : [])
      .filter(({ type }) => /^[a-z-]+$/.test(text(type)))
      .map(
        ({ type, value }) =>
          `${text(type)}(${type === 'blur' ? this.length(value, '0px') : (this.written(value) ?? '')})`,
      )
      .join(' ');
  }

  private text(meta: Values, style: Style): void {
    if (visible(meta.textStroke))
      style.WebkitTextStroke = `${this.length(meta.textStroke.width, '1px')} ${this.color(meta.textStroke.color) ?? 'transparent'}`;
    if (visible(meta.textDecoration)) {
      const { line, style: kind, thickness, color } = meta.textDecoration;
      style.textDecoration = [
        text(line, 'underline'),
        text(kind, 'solid'),
        this.length(thickness, ''),
        this.color(color) ?? '',
      ]
        .filter(Boolean)
        .join(' ');
    }
    if (typeof meta.lineClamp === 'number')
      Object.assign(style, {
        display: '-webkit-box',
        overflow: 'hidden',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: meta.lineClamp,
      });
  }

  /** The paint attributes of an SVG shape its panels hold; the others are its own. */
  svgPaint(meta: Values): Record<string, string | number> {
    const paint = (value: unknown): string | null =>
      !visible(value)
        ? null
        : value.type === 'generic'
          ? text(value.value)
          : this.color(value.color, true);
    const stroke = visible(meta.svgStroke) ? meta.svgStroke : null;
    const color = paint(stroke);
    return {
      ...(meta.svgFill === undefined
        ? {}
        : { fill: paint(meta.svgFill) ?? 'none' }),
      ...(meta.svgStroke !== undefined && !color ? { stroke: 'none' } : {}),
      ...(stroke && color
        ? {
            stroke: color,
            strokeWidth: this.plain(stroke.width) || 1,
            ...(stroke.lineCap ? { strokeLinecap: text(stroke.lineCap) } : {}),
            ...(stroke.lineJoin
              ? { strokeLinejoin: text(stroke.lineJoin) }
              : {}),
            ...(Array.isArray(stroke.dashArray)
              ? { strokeDasharray: stroke.dashArray.map(Number).join(' ') }
              : {}),
          }
        : {}),
    };
  }
}

/** A token's custom property, by an id no other token has. */
function propertyOf(id: string): string {
  return `--${id.replace(':', '-')}`;
}

/** One family as Paper writes it, with the fallback Paper gives it. */
function fontStack(family: string): string {
  return /[,"']|^(var\(.*|inherit|(ui-)?(sans-serif|serif|monospace)|system-ui)$/.test(
    family,
  )
    ? family
    : `"${family}", system-ui`;
}
