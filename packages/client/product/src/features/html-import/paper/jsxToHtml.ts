/** Drawn JSX as the HTML React would put in the page, for the capture to measure. */
import type { ImportWarning } from '@repo/engine/import';
import type { ProgramDefinition } from '@repo/paint';
import type {
  HtmlDesign,
  HtmlDesignProgram,
  HtmlDesignTokens,
} from '../core/htmlDesignFormat';
import { HtmlImportError } from '../HtmlImportError';
import { cssFromStyleObject } from './cssFromStyleObject';
import { Component, JsxElement, UNKNOWN } from './evaluateJsx';
import { EvaluationBudget, EvaluationLimitError } from './evaluationBudget';
import { shaderPlaceholderBackground } from './shaderPlaceholder';

const VOID = new Set(
  'area base br col embed hr img input link meta source track wbr'.split(' '),
);
/** The attribute families React names in camel case and SVG in kebab case. */
const KEBAB =
  /^(alignment|baseline|clip(Path|Rule)$|color(Interpolation|Rendering)|dominant|fill|flood|font|image|letter|lighting|marker(Start|Mid|End)|paint|pointer|shape|stop|stroke|text(Anchor|Decoration|Rendering)|vector|word|writing)/;
const RENAMED: Readonly<Record<string, string>> = {
  className: 'class',
  htmlFor: 'for',
  xlinkHref: 'xlink:href',
  // The name a designer gave the layer inside a component.
  'layer-name': 'aria-label',
};
const DROPPED =
  /^(on[A-Z]|key$|ref$|dangerouslySetInnerHTML$|style$|children$)/;

/** The text styles an element passes on to what is in it. */
const INHERITED = [
  'color',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
];
type TokenStyle = Readonly<Record<string, string>>;

/** Turns a component the design does not define into a shader, or null when it is not one. */
export type DrawShader = (
  name: string,
  title: string,
  props: Readonly<Record<string, unknown>>,
) => DrawnShader | null;

export interface DrawnShader {
  readonly definition: ProgramDefinition;
  /** The picture an effect works on, over the whole box, when it is not the shader's own. */
  readonly picture?: string;
  /** Where the shader has its own picture. */
  readonly placement?: PicturePlacement;
}

/** As CSS places a background. */
export interface PicturePlacement {
  readonly size: 'contain' | 'cover';
  readonly position: string;
}

/** Deepest nesting of components: one that draws itself without end is refused. */
const MAX_COMPONENT_DEPTH = 100;
/** Most elements written; only a drawing without end has more. */
const MAX_ELEMENTS = 1_000_000;

/**
 * Writes what `draw` answers, both within one budget. `css` declares the values of the design's `tokens`; without them
 * the tokens it names are reported.
 */
export function jsxToHtml(
  draw: (budget: EvaluationBudget) => readonly unknown[],
  {
    css,
    tokens,
    warnings = [],
    drawShader,
    stage,
  }: {
    css?: string;
    tokens?: Pick<HtmlDesignTokens, 'set' | 'values'>;
    warnings?: ImportWarning[];
    drawShader?: DrawShader;
    /** Whether what was drawn only holds several frames where they stood; asked after drawing. */
    stage?: () => boolean;
  } = {},
): HtmlDesign {
  const budget = new EvaluationBudget();
  const writer = new HtmlWriter(budget, warnings, drawShader, tokens?.values);
  let frames: string[];
  try {
    frames = [...budget.leaves(draw(budget))]
      .filter((value) => value instanceof JsxElement)
      .map((element) => writer.node(element));
  } catch (error) {
    if (error instanceof EvaluationLimitError)
      throw new HtmlImportError('limit-exceeded', error.message, {
        cause: error,
      });
    throw error;
  }
  if (frames.length === 0)
    throw new HtmlImportError('paper-unreadable', 'no JSX element');
  if (!writer.styled && writer.classed)
    throw new HtmlImportError('paper-without-styles', 'only class names');
  if (css === undefined) writer.reportTokens();
  return {
    html: `<!doctype html><style>*,::before,::after{box-sizing:border-box}body{margin:0}${css ?? ''}</style>${frames.join('')}`,
    // One frame copied is one frame on the canvas, without a page around it.
    ...(frames.length === 1 ? { rootSelector: 'body > :not(style)' } : {}),
    ...(stage?.() ? { stage: true } : {}),
    ...(writer.programs.size ? { programs: writer.programs } : {}),
    ...(tokens?.values.size
      ? { tokens: { ...tokens, layers: writer.layers } }
      : {}),
    warnings: writer.warnings,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** `MeshGradient` as a layer name: `Mesh Gradient`. */
function componentTitle(name: string): string {
  return name.replace(/([a-z\d])([A-Z])/g, '$1 $2');
}

class HtmlWriter {
  private readonly budget: EvaluationBudget;
  readonly warnings: ImportWarning[];
  readonly programs = new Map<string, HtmlDesignProgram>();
  /** The elements that use tokens (`HtmlDesignTokens.layers`). */
  readonly layers = new Map<string, { name: string; style: TokenStyle }>();
  private readonly drawShader?: DrawShader;
  private readonly values?: HtmlDesignTokens['values'];
  private elements = 0;
  private readonly tokens = new Set<string>();
  /** Components being drawn inside one another. */
  private depth = 0;
  /** The text styles that name tokens where the writer is. */
  private inherited: TokenStyle = {};
  styled = false;
  classed = false;

  constructor(
    budget: EvaluationBudget,
    warnings: ImportWarning[],
    drawShader?: DrawShader,
    values?: HtmlDesignTokens['values'],
  ) {
    this.budget = budget;
    this.warnings = warnings;
    this.values = values;
    this.drawShader = drawShader;
  }

  reportTokens(): void {
    if (this.tokens.size > 0)
      this.dropped(
        'Token',
        `Paper copies the names of tokens without their values: ${[...this.tokens].join(', ')}`,
      );
  }

  /** What React would put in the page for a drawn value. `title` names the layer it becomes. */
  node(value: unknown, title?: string): string {
    this.budget.visit();
    if (Array.isArray(value))
      return value.map((item: unknown) => this.node(item, title)).join('');
    if (value instanceof JsxElement) return this.element(value, title);
    if (typeof value === 'string' || typeof value === 'number') {
      this.budget.write(String(value).length);
      return escapeHtml(String(value));
    }
    if (value === UNKNOWN || (typeof value === 'object' && value !== null))
      this.dropped('Text', 'Content computed by code was left out');
    return '';
  }

  private element({ type, name, props }: JsxElement, title?: string): string {
    if (++this.elements > MAX_ELEMENTS)
      throw new EvaluationLimitError('elements');
    const children = props.children;
    if (type instanceof Component) {
      if (this.depth >= MAX_COMPONENT_DEPTH)
        throw new EvaluationLimitError('component depth');
      this.depth += 1;
      const drawn = type.render(props);
      const html =
        drawn === UNKNOWN
          ? this.undrawn(name, props)
          : this.node(drawn, title ?? componentTitle(name));
      this.depth -= 1;
      return html;
    }
    if (!/^[a-z][a-zA-Z\d-]*$/.test(name)) return this.undrawn(name, props);
    const css = this.css(props.style);
    // Paper writes an image layer as an <img> painted by its background.
    const tag = name === 'img' && !props.src ? 'div' : name;
    const given = [props['aria-label'], props['layer-name']].find(isName);
    // An id is Paper's own, of a layer nobody named: no name to show.
    const isLayer = [props.id, props.$id].some(isName);
    const called =
      given ??
      title ??
      [props.name].find(isName) ??
      (isLayer ? this.kindOf(tag, children) : undefined);
    const outside = this.inherited;
    const label =
      this.marked(called ?? tag, props) ?? (given ? undefined : called);
    // Of two labels a page keeps the first.
    const open = `<${tag}${label ? ` aria-label="${escapeHtml(label)}"` : ''}${this.attributes(props)}${css ? ` style="${escapeHtml(css)}"` : ''}>`;
    const html = VOID.has(tag)
      ? open
      : `${open}${this.node(children)}</${tag}>`;
    this.inherited = outside;
    return html;
  }

  /** What Paper calls a layer nobody named. */
  private kindOf(tag: string, children: unknown): string {
    if (tag !== 'div' && tag !== 'span') return tag;
    if (this.speaks(children)) return 'Text';
    const isEmpty = Array.isArray(children) ? !children.length : !children;
    return isEmpty ? 'Rectangle' : 'Frame';
  }

  /**
   * Notes the tokens an element's look comes from, under a name nothing else can have, and
   * leaves in `inherited` what it passes on.
   */
  private marked(
    name: string,
    props: Readonly<Record<string, unknown>>,
  ): string | null {
    const { values } = this;
    if (!values?.size) return null;
    const style = isRecord(props.style) ? props.style : {};
    const named = (value: unknown): value is string =>
      typeof value === 'string' &&
      [...value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].some(([, name]) =>
        values.has(name!),
      );
    const own = Object.fromEntries(
      Object.entries(style).filter((entry): entry is [string, string] =>
        named(entry[1]),
      ),
    );
    const passed = {
      ...Object.fromEntries(
        Object.entries(this.inherited).filter(
          ([name]) => style[name] === undefined,
        ),
      ),
      ...Object.fromEntries(
        Object.entries(own).filter(([name]) => INHERITED.includes(name)),
      ),
    };
    this.inherited = passed;
    if (
      Object.keys(own).length === 0 &&
      !(Object.keys(passed).length > 0 && this.speaks(props.children))
    )
      return null;
    const mark = `tokens-${crypto.randomUUID()}`;
    this.layers.set(mark, { name, style: { ...passed, ...own } });
    return mark;
  }

  /** Whether an element has text of its own, not only in the elements in it. */
  private speaks(children: unknown): boolean {
    for (const child of this.budget.leaves(children))
      if (typeof child === 'string' || typeof child === 'number') return true;
    return false;
  }

  /**
   * A component whose inside the code does not hold. One with children keeps them in a plain
   * box; one without is taken for a shader and stands in with its colours.
   */
  private undrawn(
    name: string,
    props: Readonly<Record<string, unknown>>,
  ): string {
    const title =
      typeof props['aria-label'] === 'string'
        ? props['aria-label']
        : componentTitle(name);
    const children = this.node(props.children);
    const size = Object.fromEntries(
      (['width', 'height'] as const).flatMap((side) =>
        props[side] === undefined ? [] : [[side, props[side]]],
      ),
    );
    const address = children ? null : pictureBackground(props);
    const drawn = children
      ? null
      : (this.drawShader?.(name, title, props) ?? null);
    if (drawn?.definition.role === 'effect' && address)
      return this.pictured(drawn, title, props, size, address);
    const definition =
      drawn?.definition.role === 'fill' ? drawn.definition : null;
    // A shader that cannot be drawn still shows the picture it draws over.
    const picture = definition ? null : address;
    const background = children
      ? null
      : (shaderPlaceholderBackground(props) ??
        (definition ? 'linear-gradient(#000, #fff)' : null));
    const css = [
      this.css({ ...size, ...(isRecord(props.style) ? props.style : {}) }),
      picture
        ? pictureStyle(picture)
        : background
          ? `background-image:${background}`
          : '',
    ]
      .filter(Boolean)
      .join(';');
    if (definition) {
      const mark = `shader-${crypto.randomUUID()}`;
      this.programs.set(mark, { name: title, definition });
      return `<div aria-label="${mark}" style="${escapeHtml(css)}"></div>`;
    }
    this.dropped(
      picture || background ? 'Effect' : 'Layer type',
      picture
        ? `Shader "${title}" was replaced by its picture`
        : background
          ? `Shader "${title}" was replaced by its colors`
          : `Component "${title}" was imported without what it draws itself`,
    );
    return `<div aria-label="${escapeHtml(title)}" style="${escapeHtml(css)}">${children}</div>`;
  }

  /** A shader over a picture: a box with the picture, which the shader is an effect on. */
  private pictured(
    { definition, picture: prepared, placement }: DrawnShader,
    title: string,
    props: Readonly<Record<string, unknown>>,
    size: Readonly<Record<string, unknown>>,
    address: Picture,
  ): string {
    const mark = `shader-${crypto.randomUUID()}`;
    this.programs.set(mark, { name: title, definition });
    const style = isRecord(props.style) ? props.style : {};
    // The effect draws the whole box, corners included, so the box around it cuts them.
    const css = this.css({
      position: 'relative',
      ...size,
      ...style,
      overflow: 'hidden',
    });
    const whole = 'position:absolute;inset:0';
    const picture = prepared
      ? `<img aria-label="${mark}" src="${escapeHtml(prepared)}" style="${whole};width:100%;height:100%">`
      : `<div aria-label="${mark}" style="${whole};${escapeHtml(pictureStyle({ ...address, ...placement }))}"></div>`;
    return `<div aria-label="${escapeHtml(title)}" style="${escapeHtml(css)}">${picture}</div>`;
  }

  private attributes(props: Readonly<Record<string, unknown>>): string {
    if (typeof props.className === 'string') this.classed = true;
    return Object.entries(props)
      .map(([name, value]) => {
        this.spend(name, value);
        // Children and styles report themselves where they are written.
        if (DROPPED.test(name)) return '';
        if (value === UNKNOWN) {
          this.dropped(
            'Layer type',
            name === '...'
              ? 'Properties spread by code were left out'
              : `The computed "${name}" was left out`,
          );
          return '';
        }
        if (!/^[a-z][\w:-]*$/i.test(name)) return '';
        const attribute =
          RENAMED[name] ??
          (KEBAB.test(name)
            ? name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
            : name);
        if (value === true) return ` ${attribute}=""`;
        return typeof value === 'string' || typeof value === 'number'
          ? ` ${attribute}="${escapeHtml(this.noting(String(value)))}"`
          : '';
      })
      .join('');
  }

  /** Pays for a property and its value as text. */
  private spend(name: string, value: unknown): void {
    this.budget.visit();
    this.budget.write(
      name.length + (typeof value === 'string' ? value.length : 8),
    );
  }

  private css(style: unknown): string {
    if (style === UNKNOWN)
      this.dropped('Layer type', 'A style computed by code was left out');
    if (!isRecord(style)) return '';
    this.styled = true;
    for (const [name, value] of Object.entries(style)) this.spend(name, value);
    if (Object.values(style).includes(UNKNOWN))
      this.dropped('Layer type', 'A style computed by code was left out');
    return this.noting(cssFromStyleObject(style)).replace(
      // Paper leaves out the colour space, which older engines require.
      /color-mix\((?!\s*in\s)\s*/gi,
      'color-mix(in oklab, ',
    );
  }

  /** Remembers the tokens a value names. */
  private noting(value: string): string {
    for (const [, token] of value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g))
      this.tokens.add(token!);
    return value;
  }

  private dropped(feature: string, reason: string): void {
    this.warnings.push({ feature, reason });
  }
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface Picture extends PicturePlacement {
  readonly url: string;
}

/** The picture a shader draws over, placed in its box, or null when it has none. */
function pictureBackground({
  image,
  fit,
}: Readonly<Record<string, unknown>>): Picture | null {
  if (typeof image !== 'string' || !/^(?:https:|data:image\/)/.test(image))
    return null;
  const url = image.replace(
    /["\\\n\r\f]/g,
    (character) => `\\${character.charCodeAt(0).toString(16)} `,
  );
  return {
    url,
    size: fit === 'contain' ? 'contain' : 'cover',
    position: 'center',
  };
}

/** The layer's own background colour stays under it. */
const pictureStyle = ({ url, size, position }: Picture) =>
  `background-image:url("${url}");background-position:${position};background-size:${size};background-repeat:no-repeat`;
