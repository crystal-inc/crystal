/**
 * Layers copied in Paper (`paperClipboard`) as HTML. Each layer becomes the element Paper itself
 * exports for it, named as in Paper's layer list; a component's instance is drawn from the
 * component's source by the same interpreter as copied code (`evaluateJsx`), then given the
 * instance's own style and overrides.
 */
import type { ImportWarning } from '@repo/engine/import';
import type { HtmlDesign } from '../core/htmlDesignFormat';
import { Component, evaluateComponent, JsxElement } from './evaluateJsx';
import {
  EvaluationLimitError,
  type EvaluationBudget,
} from './evaluationBudget';
import { jsxToHtml, type DrawShader } from './jsxToHtml';
import {
  paperLayerName,
  parsePaperClipboard,
  type PaperClipboard,
  type PaperNode,
} from './paperClipboard';
import { PaperStyles, type Style } from './paperStyles';
import { parseReactCode } from './parseReactCode';

type Props = Record<string, unknown>;
type Overrides = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

const MAX_DEPTH = 200;
/** What Paper gives a frame's text to inherit. */
const FRAME_TEXT: Style = {
  fontSize: '12px',
  lineHeight: '16px',
  overflowWrap: 'anywhere',
};

const isProps = (value: unknown): value is Props =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof JsxElement) &&
  !(value instanceof Component);

const element = (
  type: string | Component,
  name: string,
  props: Props,
): JsxElement => new JsxElement(type, name, props);

export function paperClipboardToHtml(
  html: string,
  drawShader?: DrawShader,
): HtmlDesign {
  const clipboard = parsePaperClipboard(html);
  const styles = new PaperStyles(clipboard);
  const warnings: ImportWarning[] = [];
  const { values, leftOut } = styles.designTokens();
  let several = false;
  const design = jsxToHtml(
    (budget) => {
      const reader = new LayerReader(clipboard, styles, warnings, budget);
      const frames = reader.frames();
      several = reader.several;
      return frames;
    },
    {
      stage: () => several,
      css: styles.tokenSheet(),
      tokens: { set: 'Paper', values },
      warnings,
      drawShader,
    },
  );
  if (leftOut.length > 0)
    warnings.push({
      feature: 'Token',
      reason: `Tokens Crystal has no kind for became plain values: ${leftOut.join(', ')}`,
    });
  for (const name of styles.unknown)
    warnings.push({
      feature: 'Layer type',
      reason: `Paper's "${name}" setting was left out`,
    });
  return design;
}

class LayerReader {
  private readonly clipboard: PaperClipboard;
  private readonly styles: PaperStyles;
  private readonly warnings: ImportWarning[];
  private readonly budget: EvaluationBudget;
  /** The layers drawn so far: each stands in one place, whatever the copied list says. */
  private readonly drawn = new Set<string>();
  /** Whether `frames` answered several, held by one element. */
  several = false;
  private readonly library = new Map<string, Component | undefined>();

  constructor(
    clipboard: PaperClipboard,
    styles: PaperStyles,
    warnings: ImportWarning[],
    budget: EvaluationBudget,
  ) {
    this.clipboard = clipboard;
    this.styles = styles;
    this.warnings = warnings;
    this.budget = budget;
  }

  /** The copied frames: one on its own, several where they stood on Paper's canvas. */
  frames(): JsxElement[] {
    const { topLevelNodeIds, nodes, positions } = this.clipboard;
    const frames = topLevelNodeIds.flatMap((id) => {
      const node = nodes[id];
      const drawn = node && this.layer(id, 0, {});
      if (!drawn) return [];
      const [x, y] = positions[id] ?? [0, 0];
      const width = parseFloat(this.styles.plain(node.styles.width)) || 0;
      const height =
        node.tempHeight ??
        (parseFloat(this.styles.plain(node.styles.height)) || 0);
      return [{ drawn, x, y, right: x + width, bottom: y + height }];
    });
    if (frames.length < 2)
      return frames.map(({ drawn }) =>
        withStyle(drawn, {
          position: 'relative',
          left: 'auto',
          top: 'auto',
        }),
      );
    this.several = true;
    const left = Math.min(...frames.map(({ x }) => x));
    const top = Math.min(...frames.map(({ y }) => y));
    return [
      element('div', 'div', {
        'aria-label': 'Paper',
        style: {
          position: 'relative',
          width: Math.max(...frames.map(({ right }) => right)) - left,
          height: Math.max(...frames.map(({ bottom }) => bottom)) - top,
        },
        children: frames.map(({ drawn, x, y }) =>
          withStyle(drawn, {
            position: 'absolute',
            left: x - left,
            top: y - top,
          }),
        ),
      }),
    ];
  }

  private named(node: PaperNode): Props {
    const name = paperLayerName(this.clipboard, node);
    return name ? { 'aria-label': name } : {};
  }

  private first(id: string): boolean {
    if (this.drawn.has(id)) return false;
    this.drawn.add(id);
    return true;
  }

  private children(id: string, depth: number, parent: Style): JsxElement[] {
    return (this.clipboard.parentToChildrenIndex[id] ?? []).flatMap(
      (child) => this.layer(child, depth + 1, parent) ?? [],
    );
  }

  private layer(id: string, depth: number, parent: Style): JsxElement | null {
    if (depth > MAX_DEPTH) throw new EvaluationLimitError('layer depth');
    const node = this.clipboard.nodes[id];
    if (!node?.isVisible || !this.first(id)) return null;
    if (node.ref) return this.instance(id, node, node.ref, depth);
    const isText = node.component === 'Text';
    const style = {
      ...(depth === 0 ? FRAME_TEXT : {}),
      ...(isText ? { lineHeight: 1.25, color: 'transparent' } : {}),
      ...this.styles.style(node, isText),
    };
    keepSize(style, parent);
    const props: Props = { style, ...this.named(node) };
    if (isText)
      return element('div', 'div', { ...props, children: this.text(node.b) });
    if (node.component === 'SVG') return this.svg(id, node, props, depth);
    if (node.component.startsWith('Shader')) {
      const name = node.component.slice('Shader'.length);
      return element(name, name, {
        ...node.props,
        ...this.shaderColors(node.propMeta),
        image: this.shaderImage(node),
        ...props,
      });
    }
    return element('div', 'div', {
      ...props,
      children: this.children(id, depth, style),
    });
  }

  /** Paragraphs in order, a line break between them; a run is text, or text with its style. */
  private text(blocks: unknown): unknown[] {
    if (!isProps(blocks)) return [];
    return Object.values(blocks)
      .filter(Array.isArray)
      .map(([order, runs]: unknown[]) => ({ order: String(order), runs }))
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
      .flatMap(({ runs }, index) => [
        ...(index > 0 ? [element('br', 'br', {})] : []),
        ...(Array.isArray(runs) ? runs : []).map((run: unknown) => {
          this.budget.visit();
          this.budget.copy(String(Array.isArray(run) ? run[0] : run).length);
          return Array.isArray(run)
            ? element('span', 'span', {
                style: this.styles.style(isProps(run[1]) ? run[1] : {}, true),
                children: String(run[0]),
              })
            : String(run);
        }),
      ]);
  }

  private shaderColors(meta: Props): Props {
    const color = (value: unknown) =>
      isProps(value) && value.isVisible !== false
        ? this.styles.color(value.color, true)
        : null;
    return Object.fromEntries(
      Object.entries(meta).map(([name, value]) => [
        name,
        Array.isArray(value) ? value.map(color).filter(Boolean) : color(value),
      ]),
    );
  }

  /** The picture a shader draws over: an address, or one of the file's pictures. */
  private shaderImage({ props, propMeta, ...node }: PaperNode): string | null {
    const ids = isProps(node.imageIds) ? node.imageIds.image : undefined;
    for (const value of [ids, propMeta.image, props.image]) {
      const url = this.styles.imageUrl(isProps(value) ? value.imageId : value);
      if (url) return url;
    }
    return typeof props.image === 'string' && /^https:/.test(props.image)
      ? props.image
      : null;
  }

  private svg(
    id: string,
    node: PaperNode,
    props: Props,
    depth: number,
  ): JsxElement {
    // Two icons on one page may both call a gradient `a`.
    const scope = `p${id.replace(/\W/g, '')}-`;
    const hidden = node.svgNonRenderedElements.flatMap((part) =>
      svgPart(part, 0),
    );
    return scopeIds(
      element('svg', 'svg', {
        ...node.props,
        ...props,
        children: [...hidden, ...this.shapes(id, depth)],
      }),
      scope,
    );
  }

  private shapes(id: string, depth: number): JsxElement[] {
    if (depth > MAX_DEPTH) throw new EvaluationLimitError('layer depth');
    return (this.clipboard.parentToChildrenIndex[id] ?? []).flatMap((child) => {
      const node = this.clipboard.nodes[child];
      if (!node?.isVisible || !node.tag || !this.first(child)) return [];
      return [
        element(node.tag, node.tag, {
          ...(node.tag === 'g' ? {} : { fill: 'none' }),
          ...node.props,
          // A group paints nothing and passes nothing on.
          ...(node.tag === 'g' ? {} : this.styles.svgPaint(node.styleMeta)),
          style: this.styles.style({ styles: node.styles }),
          children: this.shapes(child, depth + 1),
        }),
      ];
    });
  }

  private instance(
    id: string,
    node: PaperNode,
    ref: NonNullable<PaperNode['ref']>,
    depth: number,
  ): JsxElement | null {
    const component = this.component(ref.id);
    const name = this.clipboard.components[ref.id]?.name ?? 'Component';
    const props: Props = { ...ref.props };
    for (const [prop, image] of Object.entries(ref.imageIds))
      props[prop] = this.styles.imageUrl(image) ?? props[prop];
    // A component that cannot be drawn still shows what this instance puts in it.
    const slots = component ? this.clipboard.slots : {};
    for (const child of this.clipboard.parentToChildrenIndex[id] ?? []) {
      const slot = slots[child] ?? 'children';
      const drawn = this.layer(child, depth + 1, {});
      if (!drawn) continue;
      const filled = props[slot];
      if (Array.isArray(filled)) props[slot] = [...filled, drawn];
      else props[slot] = filled instanceof JsxElement ? [filled, drawn] : drawn;
    }
    props.style = {
      ...this.styles.style(node),
      ...(isProps(ref.props.style) ? ref.props.style : {}),
    };
    Object.assign(props, this.named(node));
    return element(
      component ? this.overridden(component, ref.overrides) : name,
      name,
      props,
    );
  }

  /** A component of the copied file; its instances' style goes to the element it draws. */
  private component(id: string): Component | undefined {
    if (this.library.has(id)) return this.library.get(id);
    const copied = this.clipboard.components[id];
    if (!copied) return undefined;
    // Known before it is read: a component may draw itself, or one that draws it.
    let base: Component | undefined;
    const component = new Component((args) => {
      const drawn = base?.invoke(args);
      const props = isProps(args[0]) ? args[0] : {};
      if (!(drawn instanceof JsxElement)) return drawn;
      const styled = isProps(props.style)
        ? withStyle(drawn, props.style as Style)
        : drawn;
      return props['aria-label'] === undefined
        ? styled
        : withProps(styled, { 'aria-label': props['aria-label'] });
    }, copied.name);
    this.library.set(id, component);
    try {
      base = evaluateComponent(
        parseReactCode(copied.source),
        (source) => {
          const [, imported] = /^paper:components\/(.+)$/.exec(source) ?? [];
          return imported === undefined ? undefined : this.component(imported);
        },
        this.budget,
      );
    } catch (error) {
      if (error instanceof EvaluationLimitError) throw error;
      this.library.set(id, undefined);
      this.warnings.push({
        feature: 'Layer type',
        reason: `Component "${copied.name}" could not be read`,
      });
      return undefined;
    }
    return component;
  }

  private overridden(component: Component, overrides: Overrides): Component {
    if (Object.keys(overrides).length === 0) return component;
    return new Component((args) => {
      const drawn = component.invoke(args);
      const root = overrides.$root;
      return this.override(
        root && drawn instanceof JsxElement ? this.changed(drawn, root) : drawn,
        overrides,
        '',
      );
    }, component.name);
  }

  /**
   * Gives a component's drawn elements what an instance changed in them. An override is kept by
   * the element's id in the component's source, with the key of the list item it is in (`j@Hel`);
   * inside another instance, after that instance's id (`a.c`), and what fills a slot of it is
   * marked so (`a.b[slot-children]`).
   */
  private override(
    value: unknown,
    overrides: Overrides,
    keys: string,
    path = (id: string) => id,
  ): unknown {
    this.budget.visit();
    if (Array.isArray(value))
      return value.map((item) => this.override(item, overrides, keys, path));
    if (!(value instanceof JsxElement)) return value;
    const own =
      value.props.key === undefined
        ? keys
        : `${keys}@${String(value.props.key)}`;
    const id =
      typeof value.props.$id === 'string'
        ? path(`${value.props.$id}${own}`)
        : null;
    const override = id === null ? undefined : overrides[id];
    if (override?.isVisible === false) return null;
    const changed = override ? this.changed(value, override) : value;
    if (!(changed.type instanceof Component) || id === null)
      return withProps(changed, {
        children: this.override(changed.props.children, overrides, own, path),
      });
    const changes = Object.entries(overrides);
    this.budget.copy(changes.length);
    const inner = Object.fromEntries(
      changes.flatMap(([key, change]) =>
        key.startsWith(`${id}.`) ? [[key.slice(id.length + 1), change]] : [],
      ),
    );
    const slots = Object.fromEntries(
      Object.entries(changed.props).map(([name, slot]) => [
        name,
        // Drawn inside the other component, whose own ids mean other elements.
        this.withoutIds(
          this.override(
            slot,
            overrides,
            own,
            (child) => `${id}.${child}[slot-${name}]`,
          ),
        ),
      ]),
    );
    return element(this.overridden(changed.type, inner), changed.name, {
      ...slots,
      $id: changed.props.$id,
    });
  }

  private changed(value: JsxElement, override: Props): JsxElement {
    const isText =
      override.b !== undefined ||
      [...this.budget.leaves(value.props.children)].some(
        (child) => typeof child === 'string',
      );
    return withProps(withStyle(value, this.styles.style(override, isText)), {
      ...(isProps(override.props) ? override.props : {}),
      ...(override.b === undefined ? {} : { children: this.text(override.b) }),
    });
  }

  private withoutIds(value: unknown): unknown {
    this.budget.visit();
    if (Array.isArray(value)) return value.map((item) => this.withoutIds(item));
    if (!(value instanceof JsxElement)) return value;
    return withProps(value, {
      $id: undefined,
      children: this.withoutIds(value.props.children),
    });
  }
}

function withProps(value: JsxElement, props: Props): JsxElement {
  return element(value.type, value.name, { ...value.props, ...props });
}

function withStyle(value: JsxElement, style: Style): JsxElement {
  const own = isProps(value.props.style) ? value.props.style : {};
  return withProps(value, { style: { ...own, ...style } });
}

/** Paper never shrinks a layer below a size it was given along its parent's direction. */
function keepSize(style: Style, parent: Style): void {
  if (style.flexShrink !== undefined || style.flexGrow !== undefined) return;
  const size = String(parent.flexDirection).startsWith('column')
    ? style.height
    : style.width;
  // A token here is a length: Paper has none for a share of the parent.
  if (
    size !== undefined &&
    /^([\d.]+(px)?|var\(--[\w-]+\))$/.test(String(size))
  )
    style.flexShrink = 0;
}

/** A gradient, clip path or mask, which Paper keeps as parsed markup. */
function svgPart(part: unknown, depth: number): unknown[] {
  if (!isProps(part) || depth > MAX_DEPTH) return [];
  if (part.type === 'text') return [String(part.value)];
  if (typeof part.name !== 'string') return [];
  const children = Array.isArray(part.children) ? part.children : [];
  return [
    element(part.name, part.name, {
      ...(isProps(part.attributes) ? part.attributes : {}),
      children: children.flatMap((child) => svgPart(child, depth + 1)),
    }),
  ];
}

function scopeIds(value: JsxElement, scope: string): JsxElement {
  const scoped = Object.entries(value.props).map(
    ([name, prop]): [string, unknown] => {
      if (name === 'children')
        return [
          name,
          (Array.isArray(prop) ? prop : [prop]).map((child) =>
            child instanceof JsxElement ? scopeIds(child, scope) : child,
          ),
        ];
      if (typeof prop !== 'string') return [name, prop];
      if (name === 'id') return [name, `${scope}${prop}`];
      if (/^(xlink:?)?href$/i.test(name))
        return [name, prop.replace(/^#/, `#${scope}`)];
      return [name, prop.replace(/url\((["']?)#/g, `url($1#${scope}`)];
    },
  );
  return element(value.type, value.name, Object.fromEntries(scoped));
}
