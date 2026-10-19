import type { WebImportLayerNode } from '@repo/api-contracts';

/** Browser-owned measurements, with explicit parent ids; no geometric parent inference. */
export interface DomLayer {
  parent: number;
  kind: 'frame' | 'text' | 'image' | 'svg';
  name: string;
  rect: WebImportLayerNode['rect'];
  opacity: number;
  layout?: WebImportLayerNode['layout'];
  flow?: WebImportLayerNode['flow'];
  textFlow?: WebImportLayerNode['textFlow'];
  /** Parent-relative box after baking uniform CSS scale into dimensions and paint. */
  transform?: WebImportLayerNode['rect'] & { rotation: number };
  paintScale?: number;
  contentInset?: [number, number, number, number];
  clipsContent: boolean;
  background: string;
  backgroundSize: string;
  backgroundPositionX?: string;
  backgroundPositionY?: string;
  backgroundColor: string;
  boxShadow: string;
  filter: string;
  backdropFilter: string;
  radius: [number, number, number, number];
  borders: { color: string; width: number; style: string }[];
  blendMode: string;
  zIndex: number;
  positioned: boolean;
  text?: {
    sourceId?: number;
    characters: string;
    fontSize: number;
    fontFamily: string;
    color: string;
    fontWeight: number;
    fontStyle: 'normal' | 'italic';
    fontOpticalSizing: boolean;
    fontOpticalSize: number;
    fontVariations: Record<string, number>;
    /** False when the page forbids a synthesized bold (`font-synthesis-weight: none`). */
    fontSynthesisWeight: boolean;
    lineHeight: number;
    letterSpacing: number;
    textDecoration: string;
    textCase: string;
  };
  src?: string;
  imageFit?: 'fill' | 'contain' | 'cover';
  svg?: string;
  rasterReason?: string;
}

export interface DomSnapshot {
  layers: DomLayer[];
  /** Document position of the capture root (`{0,0}` for a page); layer rects are relative to it. */
  origin: { x: number; y: number };
  /**
   * The layer of an element capture's own root, when that element paints a box; `null` for a
   * page, and for an element without a box of its own (its descendants then have parent -1).
   */
  rootLayer: number | null;
  width: number;
  height: number;
  background: string;
  truncated: boolean;
}

export interface DomSnapshotOptions {
  maxNodes: number;
  maxHeight: number;
  maxDepth: number;
  maxSnapshotBytes: number;
  stateKey: string;
  /** globalThis key holding the Element to capture; absent = document.body. */
  rootKey?: string;
}

/** Subtrees carrying this attribute are never captured (e.g. a picker overlay). */
export const CAPTURE_IGNORE_ATTRIBUTE = 'data-crystal-capture-ignore';

/** Self-contained: Playwright serializes this function into the page, including its local helpers. */
export function captureDomSnapshot(options: DomSnapshotOptions): DomSnapshot {
  const layers: DomLayer[] = [];
  let snapshotBytes = 0;
  const elements: (Element | null)[] = [];
  const state = globalThis as unknown as Record<string, unknown>;
  state[options.stateKey] = elements;
  // The closure is serialized, so the attribute name is repeated as a literal here.
  const ignoreAttr = 'data-crystal-capture-ignore';
  const requested = options.rootKey ? state[options.rootKey] : undefined;
  if (
    options.rootKey &&
    (!(requested instanceof Element) || !requested.isConnected)
  )
    throw new Error('CRYSTAL_CAPTURE_ROOT_DETACHED');
  const captureRoot: Element =
    (requested as Element | undefined) ?? document.body;
  const pseudoNodes: Element[] = [];
  const pseudoMembership = new Set<Element>();
  const marked: { el: Element; previous: string | null }[] = [];
  const attr = 'data-crystal-capture-pseudo';
  const style = document.createElement('style');
  style.textContent = `[${attr}]::before,[${attr}]::after{content:none!important}`;
  const px = (s: string) => Number.parseFloat(s) || 0;
  const textSources = new Map<Node, number>();
  const textSourceId = (node: Node): number => {
    let id = textSources.get(node);
    if (id === undefined) {
      id = textSources.size;
      textSources.set(node, id);
    }
    return id;
  };
  // Document position of the capture root; every layer rect is relative to it.
  let origin = { x: 0, y: 0 };
  let rootLayer: number | null = null;
  const rectOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.x + scrollX - origin.x,
      y: r.y + scrollY - origin.y,
      width: r.width,
      height: r.height,
    };
  };
  const nameOf = (el: Element) =>
    el.getAttribute('aria-label') ||
    el.getAttribute('name') ||
    el.id ||
    el.tagName.toLowerCase();
  const transforms = new Map<
    Element,
    {
      matrix: DOMMatrixReadOnly;
      origin: number[];
      scale: number;
      rotation: number;
      style: string | null;
    }
  >();
  const contentScales = new Map<number, number>();
  const supportedTransform = (el: Element, cs: CSSStyleDeclaration) => {
    if (
      cs.transform === 'none' &&
      [cs.rotate, cs.scale, cs.translate].every((v) => !v || v === 'none')
    )
      return;
    // Keep transforms that establish a containing block, including identity transforms.
    // Unsupported perspective/nonuniform scale stays on the explicit fallback path.
    const angle =
      cs.rotate && cs.rotate !== 'none'
        ? cs.rotate.match(/^(?:(?:z|0 0 1)\s+)?(-?[\d.]+)(deg|rad|turn|grad)$/)
        : null;
    if (cs.rotate && cs.rotate !== 'none' && !angle) return;
    const rotation = angle
      ? Number(angle[1]) *
        { deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 }[
          angle[2] as 'deg' | 'rad' | 'turn' | 'grad'
        ]
      : 0;
    const separateScale =
      cs.scale && cs.scale !== 'none' ? cs.scale.split(' ').map(Number) : [1];
    if (
      separateScale.length > 2 ||
      separateScale.some(
        (value) =>
          !Number.isFinite(value) ||
          value <= 0 ||
          Math.abs(value - separateScale[0]!) > 1e-6,
      )
    )
      return;
    const length = (value: string, size: number) =>
      value.endsWith('%')
        ? (px(value) * size) / 100
        : value.endsWith('px') || value === '0'
          ? px(value)
          : NaN;
    const width =
      px(cs.width) +
      (cs.boxSizing === 'border-box'
        ? 0
        : px(cs.paddingLeft) +
          px(cs.paddingRight) +
          px(cs.borderLeftWidth) +
          px(cs.borderRightWidth));
    const height =
      px(cs.height) +
      (cs.boxSizing === 'border-box'
        ? 0
        : px(cs.paddingTop) +
          px(cs.paddingBottom) +
          px(cs.borderTopWidth) +
          px(cs.borderBottomWidth));
    const translate =
      cs.translate && cs.translate !== 'none'
        ? cs.translate.split(' ')
        : ['0', '0'];
    const tx = length(translate[0]!, width),
      ty = length(translate[1] ?? '0', height);
    if (translate.length > 2 || !Number.isFinite(tx) || !Number.isFinite(ty))
      return;
    const matrix = new DOMMatrix()
      .translate(tx, ty)
      .rotate(rotation)
      .scale(separateScale[0]!)
      .multiply(
        new DOMMatrixReadOnly(
          cs.transform === 'none' ? undefined : cs.transform,
        ),
      );
    const sx = Math.hypot(matrix.a, matrix.b),
      sy = Math.hypot(matrix.c, matrix.d);
    if (
      !matrix.is2D ||
      sx < 1e-6 ||
      Math.abs(sx - sy) > 1e-5 ||
      Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) > 1e-5 ||
      matrix.a * matrix.d - matrix.b * matrix.c <= 0
    )
      return;
    transforms.set(el, {
      matrix,
      origin: cs.transformOrigin.split(' ').map(px),
      scale: sx,
      rotation: (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI,
      style: el.getAttribute('style'),
    });
  };
  const localTransform = (
    rect: DomLayer['rect'],
    parent: number,
    own?: ReturnType<typeof transforms.get>,
  ) => {
    const parentRect = layers[parent]?.rect ?? { x: 0, y: 0 };
    const scale = contentScales.get(parent) ?? 1;
    const width = rect.width * scale * (own?.scale ?? 1),
      height = rect.height * scale * (own?.scale ?? 1);
    const ox = own?.origin[0] ?? rect.width / 2,
      oy = own?.origin[1] ?? rect.height / 2;
    const dx = rect.width / 2 - ox,
      dy = rect.height / 2 - oy,
      m = own?.matrix;
    return {
      x:
        scale *
          (rect.x - parentRect.x + ox + (m ? m.a * dx + m.c * dy + m.e : dx)) -
        width / 2,
      y:
        scale *
          (rect.y - parentRect.y + oy + (m ? m.b * dx + m.d * dy + m.f : dy)) -
        height / 2,
      width,
      height,
      rotation: own?.rotation ?? 0,
    };
  };
  // Typed OM preserves computed percentages/auto/minmax before used pixels erase intent.
  const authoredValue = (
    el: Element,
    property: string,
    fallback: string,
  ): string => {
    const typed = el as Element & {
      computedStyleMap?: () => {
        get: (key: string) => { toString(): string } | undefined;
      };
    };
    try {
      return typed.computedStyleMap?.().get(property)?.toString() ?? fallback;
    } catch {
      return fallback;
    }
  };
  const definitePixels = (value: string, scale: number): number | undefined => {
    const match = value.match(/^([\d.]+)px$/);
    return match ? Number(match[1]) * scale : undefined;
  };
  const align = (value: string): 'start' | 'center' | 'end' | 'baseline' =>
    value.includes('center')
      ? 'center'
      : value.includes('end') || value === 'right'
        ? 'end'
        : value.includes('baseline')
          ? 'baseline'
          : 'start';
  const logicalTextSegments = (
    el: Element,
    cs: CSSStyleDeclaration,
  ): { characters: string; sourceId?: number }[] | undefined => {
    if (!['block', 'flex', 'grid'].includes(cs.display)) return;
    if (cs.columnWidth !== 'auto' || px(cs.columnCount) > 1) return;
    if (
      cs.display === 'block' &&
      !['normal', 'start', 'stretch'].includes(cs.alignContent)
    )
      return;
    const preserves = ['pre', 'pre-wrap', 'break-spaces'].includes(
      cs.whiteSpace,
    );
    const segments: { characters: string; sourceId?: number }[] = [];
    const append = (characters: string, sourceId?: number) => {
      const previous = segments[segments.length - 1];
      if (previous && previous.sourceId === sourceId)
        previous.characters += characters;
      else
        segments.push({
          characters,
          ...(sourceId === undefined ? {} : { sourceId }),
        });
    };
    let pendingSpace: { sourceId?: number } | undefined;
    let lineHasContent = false;
    const text = (node: Text) => {
      const sourceId = textSourceId(node);
      if (preserves) {
        append(node.data, sourceId);
        return;
      }
      for (const character of node.data.replace(/\r\n?/g, '\n')) {
        if (character === '\n' && cs.whiteSpace === 'pre-line') {
          pendingSpace = undefined;
          append('\n', sourceId);
          lineHasContent = false;
        } else if (/[ \t\r\n\f]/.test(character)) {
          if (lineHasContent && !pendingSpace) pendingSpace = { sourceId };
        } else {
          if (pendingSpace) append(' ', pendingSpace.sourceId);
          pendingSpace = undefined;
          append(character, sourceId);
          lineHasContent = true;
        }
      }
    };
    const safeInline = (node: Element, inline: CSSStyleDeclaration) =>
      ['inline', 'contents'].includes(inline.display) &&
      inline.visibility === 'visible' &&
      inline.position === 'static' &&
      inline.cssFloat === 'none' &&
      inline.verticalAlign === 'baseline' &&
      Number(inline.opacity) === 1 &&
      !transforms.has(node) &&
      inline.transform === 'none' &&
      [inline.rotate, inline.scale, inline.translate].every(
        (value) => !value || value === 'none',
      ) &&
      inline.backgroundImage === 'none' &&
      /^(?:transparent|rgba\([^)]*,\s*0(?:\.0+)?\))$/.test(
        inline.backgroundColor,
      ) &&
      inline.boxShadow === 'none' &&
      inline.textShadow === 'none' &&
      inline.filter === 'none' &&
      inline.backdropFilter === 'none' &&
      inline.mixBlendMode === 'normal' &&
      inline.clipPath === 'none' &&
      inline.maskImage === 'none' &&
      inline.overflowX === 'visible' &&
      inline.overflowY === 'visible' &&
      inline.whiteSpace === cs.whiteSpace &&
      ['Top', 'Right', 'Bottom', 'Left'].every((side) =>
        ['margin', 'padding', 'border'].every(
          (property) =>
            px(
              inline.getPropertyValue(
                `${property}-${side.toLowerCase()}${property === 'border' ? '-width' : ''}`,
              ),
            ) === 0,
        ),
      );
    const stack = composedChildren(el)
      .reverse()
      .map((node) => ({ node, depth: 1 }));
    let visited = 0;
    while (stack.length) {
      const { node, depth } = stack.pop()!;
      if (++visited > options.maxNodes || depth > options.maxDepth) return;
      if (node instanceof Text) {
        text(node);
        continue;
      }
      if (node.nodeType === Node.COMMENT_NODE) continue;
      if (!(node instanceof HTMLElement)) return;
      const inline = getComputedStyle(node);
      if (!safeInline(node, inline)) return;
      if (node.tagName === 'BR') {
        pendingSpace = undefined;
        append('\n', textSourceId(node));
        lineHasContent = false;
        continue;
      }
      if (
        [
          'IMG',
          'INPUT',
          'TEXTAREA',
          'SELECT',
          'CANVAS',
          'VIDEO',
          'AUDIO',
          'IFRAME',
          'OBJECT',
          'EMBED',
        ].includes(node.tagName)
      )
        return;
      const children = composedChildren(node);
      for (let index = children.length - 1; index >= 0; index--)
        stack.push({ node: children[index]!, depth: depth + 1 });
    }
    return segments.some((segment) => segment.characters.trim())
      ? segments
      : undefined;
  };
  const responsiveStyle = (
    el: Element,
    cs: CSSStyleDeclaration,
    scale: number,
    inset: [number, number, number, number],
  ) => {
    const parentStyle = el.parentElement
      ? getComputedStyle(el.parentElement)
      : undefined;
    const raw = (property: string) =>
      authoredValue(el, property, cs.getPropertyValue(property));
    const sizing = (axis: 'width' | 'height'): 'fixed' | 'fill' | 'hug' => {
      const value = raw(axis);
      if (value === '100%') return 'fill';
      if (
        axis === 'width' &&
        parentStyle?.display.includes('flex') &&
        !parentStyle.flexDirection.startsWith('column') &&
        Number(cs.flexGrow) > 0
      )
        return 'fill';
      if (
        value === 'auto' ||
        value === 'fit-content' ||
        value === 'max-content' ||
        value === 'min-content'
      ) {
        if (
          axis === 'width' &&
          parentStyle?.display.includes('flex') &&
          !parentStyle.flexDirection.startsWith('column')
        )
          return Number(cs.flexGrow) > 0 ? 'fill' : 'hug';
        if (
          axis === 'width' &&
          (cs.display === 'block' ||
            cs.display === 'flex' ||
            cs.display === 'grid' ||
            parentStyle?.display.includes('grid') ||
            (parentStyle?.display.includes('flex') &&
              parentStyle.flexDirection.startsWith('column') &&
              parentStyle.alignItems === 'stretch'))
        )
          return 'fill';
        return 'hug';
      }
      return 'fixed';
    };
    const flow: NonNullable<DomLayer['flow']> = {
      participation: ['absolute', 'fixed'].includes(cs.position)
        ? 'absolute'
        : 'flow',
      sizing: { horizontal: sizing('width'), vertical: sizing('height') },
    };
    for (const [css, key] of [
      ['min-width', 'minWidth'],
      ['max-width', 'maxWidth'],
      ['min-height', 'minHeight'],
      ['max-height', 'maxHeight'],
    ] as const) {
      const value = definitePixels(cs.getPropertyValue(css), scale);
      if (value !== undefined)
        flow[key] =
          value +
          (cs.boxSizing === 'content-box'
            ? key.endsWith('Width')
              ? inset[1] + inset[3]
              : inset[0] + inset[2]
            : 0);
    }
    const basis = definitePixels(raw('flex-basis'), scale);
    if (basis !== undefined)
      flow.basis =
        basis + (cs.boxSizing === 'content-box' ? inset[1] + inset[3] : 0);
    const display = cs.display.includes('grid')
      ? 'grid'
      : cs.display.includes('flex')
        ? 'flex'
        : cs.display === 'block'
          ? 'block'
          : undefined;
    let layout: DomLayer['layout'];
    if (display) {
      const horizontal =
        display === 'grid' ||
        (display === 'flex' && !cs.flexDirection.startsWith('column'));
      layout = {
        display,
        direction: horizontal ? 'horizontal' : 'vertical',
        wrap:
          display === 'grid' ||
          (display === 'flex' && cs.flexWrap !== 'nowrap'),
        reverse: display === 'flex' && cs.flexDirection.endsWith('reverse'),
        alignment: {
          horizontal: align(horizontal ? cs.justifyContent : cs.alignItems),
          vertical: align(horizontal ? cs.alignItems : cs.justifyContent),
        },
        distribution:
          (
            {
              'space-between': 'between',
              'space-around': 'around',
              'space-evenly': 'evenly',
            } as const
          )[cs.justifyContent as 'space-between'] ?? 'packed',
        gap: px(horizontal ? cs.columnGap : cs.rowGap) * scale,
        counterGap: px(horizontal ? cs.rowGap : cs.columnGap) * scale,
        padding: inset,
      };
      if (display === 'grid') {
        const tracks = raw('grid-template-columns');
        const auto = tracks.match(
          /^repeat\(auto-(?:fit|fill),\s*minmax\(([\d.]+)px,\s*1fr\)\)$/,
        );
        if (auto) layout.gridBasis = Number(auto[1]) * scale;
        // Other grid track policies cannot be reconstructed as equal wrapped Fill.
        else layout.wrap = false;
      }
    }
    const segments = logicalTextSegments(el, cs);
    const wrapping =
      cs.getPropertyValue('text-wrap-style') ||
      cs.getPropertyValue('text-wrap');
    const wrapStrategy =
      wrapping === 'balance' || wrapping === 'pretty' ? wrapping : 'wrap';
    const textFlow: DomLayer['textFlow'] = segments
      ? {
          characters: segments.map((segment) => segment.characters).join(''),
          segments,
          wrapStrategy,
          paragraphIndent: px(cs.textIndent) * scale,
          wrap: !['nowrap', 'pre'].includes(cs.whiteSpace),
          textAlign: ['center', 'right', 'justify'].includes(cs.textAlign)
            ? (cs.textAlign as 'center' | 'right' | 'justify')
            : 'left',
        }
      : undefined;

    return {
      flow,
      ...(layout ? { layout } : {}),
      ...(textFlow ? { textFlow } : {}),
    };
  };
  const baseline = (
    el: Element,
    cs: CSSStyleDeclaration,
    parent: number,
  ): DomLayer => {
    const rect = rectOf(el);
    const own = transforms.get(el),
      paintScale = (contentScales.get(parent) ?? 1) * (own?.scale ?? 1);
    // A radius as authored: `%` against the shorter side, and anything past this bound
    // (Tailwind's `rounded-full` is 33554400 in Chromium and f32 max in WebKit) held finite so
    // two of them cannot sum to Infinity below. No box reaches it, so CSS's own scaling still
    // decides every radius a page can paint.
    const authoredRadius = (raw: string) =>
      Math.min(
        1e12,
        raw.includes('%')
          ? (px(raw) * Math.min(rect.width, rect.height)) / 100
          : px(raw),
      ) || 0;
    const authored = [
      cs.borderTopLeftRadius,
      cs.borderTopRightRadius,
      cs.borderBottomRightRadius,
      cs.borderBottomLeftRadius,
    ].map(authoredRadius);
    // The used radii (CSS Backgrounds 3 §5.5): when the radii on any side sum past its
    // length, ALL of them scale by the one factor that makes the fullest side fit.
    const [tl, tr, br, bl] = authored as [number, number, number, number];
    const fit = Math.min(
      1,
      ...(
        [
          [rect.width, tl + tr],
          [rect.height, tr + br],
          [rect.width, br + bl],
          [rect.height, bl + tl],
        ] as const
      ).map(([side, sum]) => (sum > 0 ? side / sum : 1)),
    );
    const contentInset = [
      cs.paddingTop,
      cs.paddingRight,
      cs.paddingBottom,
      cs.paddingLeft,
    ].map(
      (padding, side) =>
        paintScale *
        (px(padding) +
          px(
            [
              cs.borderTopWidth,
              cs.borderRightWidth,
              cs.borderBottomWidth,
              cs.borderLeftWidth,
            ][side]!,
          )),
    ) as [number, number, number, number];
    return {
      parent,
      kind: 'frame',
      contentInset,
      ...responsiveStyle(el, cs, paintScale, contentInset),
      name: nameOf(el),
      rect,
      ...(transforms.size
        ? { transform: localTransform(rect, parent, own), paintScale }
        : {}),
      opacity: Number.isFinite(Number(cs.opacity)) ? Number(cs.opacity) : 1,
      clipsContent: [cs.overflowX, cs.overflowY].some((v) =>
        v !== 'visible' && v !== 'clip' ? true : v === 'clip',
      ),
      background: cs.backgroundImage,
      backgroundSize: cs.backgroundSize,
      backgroundPositionX: cs.backgroundPositionX,
      backgroundPositionY: cs.backgroundPositionY,
      backgroundColor: cs.backgroundColor,
      boxShadow: cs.boxShadow,
      filter: cs.filter,
      backdropFilter: cs.backdropFilter,
      radius: authored.map((value) => value * fit * paintScale) as [
        number,
        number,
        number,
        number,
      ],
      borders: ['Top', 'Right', 'Bottom', 'Left'].map((side) => ({
        color: cs.getPropertyValue(`border-${side.toLowerCase()}-color`),
        width:
          px(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) *
          paintScale,
        style: cs.getPropertyValue(`border-${side.toLowerCase()}-style`),
      })),
      blendMode: cs.mixBlendMode,
      zIndex: parseInt(cs.zIndex, 10) || 0,
      positioned: cs.position !== 'static',
    };
  };
  const add = (layer: DomLayer, element: Element | null = null): number => {
    const values: unknown[] = [layer];
    let bytes = 512;
    while (values.length) {
      const value = values.pop();
      if (typeof value === 'string') bytes += value.length * 2;
      else if (value && typeof value === 'object')
        values.push(...Object.values(value));
      else bytes += 24;
    }
    snapshotBytes += bytes;
    if (snapshotBytes > options.maxSnapshotBytes)
      throw new Error('CRYSTAL_CAPTURE_SNAPSHOT_LIMIT');
    if (layers.length >= options.maxNodes)
      throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
    contentScales.set(
      layers.length,
      layer.paintScale ?? contentScales.get(layer.parent) ?? 1,
    );
    layers.push(layer);
    elements.push(element);
    return layers.length - 1;
  };
  const pseudo = (el: Element, which: 'before' | 'after') => {
    const cs = getComputedStyle(el, `::${which}`);
    if (
      !cs.content ||
      ['none', 'normal', '""', "''"].includes(cs.content) ||
      cs.display === 'none'
    )
      return false;
    // Quoted generated text is measurable after materialization. CSS escapes are decoded here.
    const quoted = cs.content.match(/^(["'])([\s\S]*)\1$/);
    if (!quoted) return false;
    const node = document.createElement('span');
    for (const property of Array.from(cs))
      node.style.setProperty(
        property,
        cs.getPropertyValue(property),
        'important',
      );
    node.style.removeProperty('content');
    node.setAttribute('name', `${nameOf(el)} ::${which}`);
    node.textContent = quoted[2]!.replace(
      /\\([\da-f]{1,6})\s?|\\(.)/gi,
      (_, hex: string, character: string) =>
        hex
          ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16)))
          : character,
    );
    if (which === 'before') el.prepend(node);
    else el.append(node);
    pseudoNodes.push(node);
    pseudoMembership.add(node);
    return true;
  };
  const composedChildren = (el: Element): Node[] => {
    if (el instanceof HTMLSlotElement) {
      const assigned = el.assignedNodes({ flatten: true });
      if (assigned.length) return assigned;
    }
    return Array.from(el.shadowRoot?.childNodes ?? el.childNodes);
  };
  /**
   * The children that render. A closed `<details>` renders only its summary: the rest keeps
   * `display: block` in both engines, and WebKit even reports layout boxes for it, so neither
   * computed style nor geometry can be the gate.
   */
  const renderedChildren = (el: Element): Node[] => {
    if (!(el instanceof HTMLDetailsElement) || el.open)
      return composedChildren(el);
    const summary = Array.from(el.children).find(
      (child) => child.tagName === 'SUMMARY',
    );
    return summary ? [summary] : [];
  };
  /**
   * Content the engine skips although its own style says it renders: under a
   * `content-visibility: hidden` ancestor, which is how a closed `<details>`,
   * `hidden="until-found"` and author code hide it. `display: contents` has no box, so
   * `checkVisibility` reports it hidden; its children are asked on their own.
   */
  const skippedContent = (el: Element, cs: CSSStyleDeclaration): boolean =>
    cs.display !== 'contents' &&
    typeof el.checkVisibility === 'function' &&
    !el.checkVisibility();
  const svgMarkup = (el: SVGSVGElement): string => {
    const clone = el.cloneNode(true) as SVGSVGElement;
    const originals = [el, ...el.querySelectorAll('*')];
    const copies = [clone, ...clone.querySelectorAll('*')];
    const properties = [
      'opacity',
      'fill',
      'fill-opacity',
      'stroke',
      'stroke-width',
      'stroke-opacity',
      'stroke-linecap',
      'stroke-linejoin',
      'stroke-dasharray',
      'color',
      'stop-color',
      'stop-opacity',
      'font-family',
      'font-size',
      'font-weight',
    ];
    originals.forEach((source, i) => {
      const cs = getComputedStyle(source),
        target = copies[i]!;
      for (const property of properties)
        target.setAttribute(
          property,
          source.getAttribute(property) === 'currentColor'
            ? 'currentColor'
            : cs.getPropertyValue(property),
        );
      target.removeAttribute('class');
    });
    // Symbols often live in a separate <svg> sprite elsewhere in the document.
    for (const use of Array.from(clone.querySelectorAll('use'))) {
      const href =
        use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '';
      if (!href.startsWith('#')) continue;
      const id = href.slice(1),
        target = document.getElementById(id);
      if (target && !el.contains(target)) {
        const defs = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'defs',
        );
        defs.append(target.cloneNode(true));
        clone.prepend(defs);
      }
      // Engine <use> expansion does not inherit use styles: bake them onto the referenced symbol.
      const reference = clone.querySelector(`[id="${CSS.escape(id)}"]`);
      if (reference)
        for (const descendant of [
          reference,
          ...reference.querySelectorAll('*'),
        ]) {
          if (descendant.getAttribute('fill') === 'currentColor') {
            descendant.setAttribute(
              'fill',
              use.getAttribute('color') || 'black',
            );
            (descendant as SVGElement).style.setProperty(
              'fill',
              use.getAttribute('color') || 'black',
            );
          }
        }
    }
    clone.setAttribute('opacity', '1');
    clone.style.setProperty('opacity', '1');
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const style = getComputedStyle(el),
      box = el.getBoundingClientRect();
    clone.setAttribute(
      'width',
      String(
        box.width -
          px(style.borderLeftWidth) -
          px(style.borderRightWidth) -
          px(style.paddingLeft) -
          px(style.paddingRight),
      ),
    );
    clone.setAttribute(
      'height',
      String(
        box.height -
          px(style.borderTopWidth) -
          px(style.borderBottomWidth) -
          px(style.paddingTop) -
          px(style.paddingBottom),
      ),
    );
    return new XMLSerializer().serializeToString(clone);
  };
  const simpleBlur = (value: string): boolean =>
    value === 'none' || /^blur\([\d.]+px\)$/.test(value);
  const unsupportedTransform = (cs: CSSStyleDeclaration): boolean => {
    if ([cs.rotate, cs.scale].some((v) => v && v !== 'none')) return true;
    if (cs.transform === 'none') return false;
    const matrix = new DOMMatrixReadOnly(cs.transform);
    return (
      !matrix.is2D ||
      Math.abs(matrix.a - 1) > 1e-6 ||
      Math.abs(matrix.d - 1) > 1e-6 ||
      Math.abs(matrix.b) > 1e-6 ||
      Math.abs(matrix.c) > 1e-6
    );
  };
  // Zero-size style leaves share the normal source-font normalization path.
  const addTextLayer = (
    el: Element,
    cs: CSSStyleDeclaration,
    parent: number,
    box: DomLayer['rect'],
    characters: string,
    sourceId: number,
  ) => {
    const base = baseline(el, cs, parent);
    const textScale = contentScales.get(parent) ?? 1;
    add({
      ...base,
      kind: 'text',
      layout: undefined,
      flow: undefined,
      textFlow: undefined,
      name: characters.trim().slice(0, 80) || 'Paragraph whitespace style',
      rect: box,
      ...(transforms.size
        ? {
            transform: localTransform(box, parent),
            paintScale: contentScales.get(parent) ?? 1,
          }
        : {}),
      opacity: 1,
      clipsContent: false,
      background: 'none',
      backgroundColor: 'transparent',
      boxShadow: cs.textShadow,
      filter: 'none',
      backdropFilter: 'none',
      borders: [],
      radius: [0, 0, 0, 0],
      blendMode: 'normal',
      zIndex: 0,
      positioned: false,
      text: {
        sourceId,
        characters: (['normal', 'nowrap', 'pre-line'].includes(cs.whiteSpace)
          ? characters.replace(/[ \t\r\n\f]+/g, ' ')
          : characters
        ).replace(/[ \t\r\n\f]+$/, ''),
        fontSize: px(cs.fontSize) * textScale,
        fontFamily: cs.fontFamily,
        color: cs.color,
        fontWeight: parseInt(cs.fontWeight, 10) || 400,
        fontStyle: cs.fontStyle === 'normal' ? 'normal' : 'italic',
        fontOpticalSizing: cs.fontOpticalSizing !== 'none',
        fontOpticalSize: px(cs.fontSize),
        // The longhand where the engine has it, else the shorthand's list of what it allows.
        fontSynthesisWeight: cs.getPropertyValue('font-synthesis-weight')
          ? cs.getPropertyValue('font-synthesis-weight') !== 'none'
          : (cs.getPropertyValue('font-synthesis') || 'weight').includes(
              'weight',
            ),
        fontVariations: Object.fromEntries(
          [
            ...cs.fontVariationSettings.matchAll(
              /["']([\x20-\x7e]{4})["']\s+(-?[\d.]+)/g,
            ),
          ]
            .slice(0, 16)
            .map((match) => [match[1]!, Number(match[2])]),
        ),
        lineHeight: (px(cs.lineHeight) || px(cs.fontSize) * 1.2) * textScale,
        letterSpacing: px(cs.letterSpacing) * textScale,
        textDecoration: cs.textDecorationLine,
        textCase: cs.textTransform,
      },
    });
  };
  const addStyleLeaf = (node: Node, el: Element, parent: number) => {
    if (!textSources.has(node)) return;
    const rect = rectOf(el);
    addTextLayer(
      el,
      getComputedStyle(el),
      parent,
      { ...rect, width: 0, height: 0 },
      '',
      textSourceId(node),
    );
  };
  const captureText = (node: Text, parent: number) => {
    const el = node.parentElement;
    if (!el || !node.data) return;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible') return;
    if (!node.data.trim()) {
      addStyleLeaf(node, el, parent);
      return;
    }
    const range = document.createRange();
    let offset = 0,
      characters = '',
      box: DomLayer['rect'] | null = null;
    const flush = () => {
      if (box && characters.trim())
        addTextLayer(el, cs, parent, box, characters, textSourceId(node));
      characters = '';
      box = null;
    };
    for (const char of node.data) {
      range.setStart(node, offset);
      offset += char.length;
      range.setEnd(node, offset);
      const r = range.getBoundingClientRect();
      // The engine trims paragraph-leading ASCII whitespace. Anchor the run at the
      // first painted glyph; its browser position already includes the inline gap.
      if (!characters && /^[ \t\r\n\f]$/.test(char)) continue;
      if (r.width <= 0 || r.height <= 0) continue;
      const next = {
        x: r.x + scrollX - origin.x,
        y: r.y + scrollY - origin.y,
        width: r.width,
        height: r.height,
      };
      if (box && Math.abs(box.y - next.y) > Math.max(1, next.height / 3))
        flush();
      if (box) {
        const right = Math.max(box.x + box.width, next.x + next.width);
        box.x = Math.min(box.x, next.x);
        box.width = right - box.x;
        box.height = Math.max(box.height, next.height);
      } else box = next;
      characters += char;
    }
    flush();
  };
  try {
    // Retire every frozen animation of a transform property before any transform is read.
    // Measurement and every region grab neutralize transforms with an inline `!important`
    // identity; an animation still attached to the property competes with it, and WebKit
    // applies the override to a paused animation only after a later animation update
    // (~500 ms), so the box would be measured at the animated pose and the pixels grabbed at
    // the identity one. The element's computed values of every property the animation
    // drives are written inline and the animation is cancelled: the page keeps drawing the
    // same frame, now as plain style, and the saved inline style restored below keeps that
    // pose. `commitStyles()` is NOT used for this: on a delayed animation that has reached
    // its end, WebKit commits the FROM keyframe although the element computes the end
    // values, which turned a finished fade-in back to `opacity: 0`. Scroll and view
    // timelines keep following the viewport, as preparation left them.
    //
    // `document.getAnimations()` is page-wide, not limited to the capture root: an element
    // capture retires the transform animations of the whole page too. That is acceptable
    // because a capture runs in a hidden session the user never sees, whose page is discarded
    // (or captured again from the same frozen frame) afterwards; and the root's own pose can
    // depend on an ancestor's animated transform, which a root-only walk would miss.
    const timingKeys = ['offset', 'computedOffset', 'easing', 'composite'];
    // Keyframe keys are IDL names: `webkitTextFillColor` is `-webkit-text-fill-color`, and
    // `MozX` is `-moz-x` (aliases such as `-webkit-transform` arrive unprefixed already).
    const cssName = (key: string) => {
      if (key.startsWith('--')) return key;
      if (key === 'cssFloat') return 'float';
      if (key === 'cssOffset') return 'offset';
      const vendor = /^(webkit|Webkit|Moz|ms)(?=[A-Z])/.exec(key)?.[0];
      const rest = vendor ? key.slice(vendor.length) : key;
      const kebab = rest.replace(
        /[A-Z]/g,
        (letter) => `-${letter.toLowerCase()}`,
      );
      return vendor ? `-${vendor.toLowerCase()}${kebab}` : kebab;
    };
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (
        !(effect instanceof KeyframeEffect) ||
        !effect.target ||
        effect.pseudoElement ||
        (animation.timeline && 'axis' in animation.timeline)
      )
        continue;
      const target = effect.target;
      const animated = new Set<string>();
      for (const keyframe of effect.getKeyframes())
        for (const key of Object.keys(keyframe))
          if (!timingKeys.includes(key)) animated.add(cssName(key));
      if (
        !['transform', 'translate', 'rotate', 'scale'].some((property) =>
          animated.has(property),
        ) ||
        !(target instanceof HTMLElement || target instanceof SVGElement)
      )
        continue;
      const computed = getComputedStyle(target);
      const frozen = [...animated].map(
        (property) => [property, computed.getPropertyValue(property)] as const,
      );
      animation.cancel();
      // An inline `!important` already outranked the animation: it keeps its rank.
      for (const [property, value] of frozen)
        if (value)
          target.style.setProperty(
            property,
            value,
            target.style.getPropertyPriority(property),
          );
    }
    // Materialize generated text before measuring, including pseudo elements inside open shadow roots.
    const pending: Element[] = [captureRoot];
    let visited = 0;
    while (pending.length) {
      const el = pending.pop()!;
      if (el.hasAttribute(ignoreAttr)) continue;
      if (++visited > options.maxNodes * 4)
        throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
      const pendingStyle = getComputedStyle(el);
      if (pendingStyle.display === 'none' || skippedContent(el, pendingStyle))
        continue;
      if (
        el instanceof HTMLElement &&
        ![
          'SCRIPT',
          'STYLE',
          'INPUT',
          'IMG',
          'CANVAS',
          'VIDEO',
          'IFRAME',
        ].includes(el.tagName)
      ) {
        const before = pseudo(el, 'before'),
          after = pseudo(el, 'after');
        if (before || after) {
          marked.push({ el, previous: el.getAttribute(attr) });
          el.setAttribute(attr, '');
        }
      }
      supportedTransform(el, pendingStyle);
      for (const child of renderedChildren(el))
        if (child instanceof Element && !pseudoMembership.has(child))
          pending.push(child);
      if (pending.length + marked.length > options.maxNodes * 2)
        throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
    }
    document.head.append(style);
    // Measure layout with the supported affine orientation neutralized. Identity matrix
    // preserves CSS containing blocks; scale is baked into every descendant's geometry.
    for (const [el] of transforms) {
      const target = el as HTMLElement;
      target.style.setProperty('transition', 'none', 'important');
      target.style.setProperty('transform', 'matrix(1,0,0,1,0,0)', 'important');
      for (const property of ['rotate', 'scale', 'translate'])
        target.style.setProperty(property, 'none', 'important');
    }
    state[`${options.stateKey}_transforms`] = [...transforms.keys()];
    if (options.rootKey) {
      const r = captureRoot.getBoundingClientRect();
      origin = { x: r.x + scrollX, y: r.y + scrollY };
    }
    const root = document.documentElement;
    const fullHeight = Math.max(
      innerHeight,
      root.scrollHeight,
      document.body.scrollHeight,
    );
    const stack: { node: Node; parent: number; depth: number }[] = [
      { node: captureRoot, parent: -1, depth: 0 },
    ];
    while (stack.length) {
      const { node, parent, depth } = stack.pop()!;
      if (node instanceof Element && node.hasAttribute(ignoreAttr)) continue;
      if (node instanceof Text) {
        captureText(node, parent);
        continue;
      }
      if (node instanceof Element && node.tagName === 'BR') {
        addStyleLeaf(node, node, parent);
        continue;
      }
      if (
        !(node instanceof Element) ||
        [
          'SCRIPT',
          'STYLE',
          'LINK',
          'META',
          'NOSCRIPT',
          'TEMPLATE',
          'BR',
        ].includes(node.tagName)
      )
        continue;
      const cs = getComputedStyle(node);
      if (
        cs.display === 'none' ||
        Number(cs.opacity) === 0 ||
        skippedContent(node, cs)
      )
        continue;
      const layer = baseline(node, cs, parent);
      if (layer.rect.y >= options.maxHeight) continue;
      const rendered =
        layer.rect.width > 0 &&
        layer.rect.height > 0 &&
        cs.visibility === 'visible' &&
        cs.display !== 'contents';
      let nextParent = parent,
        terminal = false;
      if (rendered) {
        if (depth >= options.maxDepth) {
          layer.kind = 'image';
          layer.rasterReason = 'DOM nesting exceeds the editable depth budget';
          terminal = true;
        } else if (
          !simpleBlur(cs.filter) ||
          !simpleBlur(cs.backdropFilter) ||
          cs.clipPath !== 'none' ||
          cs.maskImage !== 'none' ||
          cs.backgroundClip.includes('text') ||
          unsupportedTransform(cs)
        ) {
          layer.kind = 'image';
          layer.rasterReason =
            'CSS filter, mask, clipping path or transform imported as pixels';
          terminal = true;
        } else if (node instanceof SVGSVGElement) {
          const unsupportedFilter = Array.from(
            node.querySelectorAll('filter'),
          ).some((filter) =>
            Array.from(filter.children).some(
              (primitive) =>
                !['feGaussianBlur', 'feDropShadow'].includes(
                  primitive.localName,
                ),
            ),
          );
          if (
            unsupportedFilter ||
            node.querySelector(
              'mask, pattern, marker, foreignObject, textPath, image',
            )
          ) {
            layer.kind = 'image';
            layer.rasterReason = 'Complex SVG effect imported as pixels';
          } else {
            layer.kind = 'svg';
            layer.svg = svgMarkup(node);
          }
          terminal = true;
        } else if (node instanceof HTMLImageElement) {
          layer.kind = 'image';
          layer.src = node.currentSrc || node.src;
          layer.imageFit =
            cs.objectFit === 'contain' || cs.objectFit === 'scale-down'
              ? 'contain'
              : cs.objectFit === 'cover'
                ? 'cover'
                : 'fill';
          terminal = true;
        } else if (
          node instanceof HTMLCanvasElement ||
          node instanceof HTMLVideoElement ||
          node instanceof HTMLIFrameElement
        ) {
          layer.kind = 'image';
          layer.rasterReason = `${node.tagName.toLowerCase()} imported as pixels`;
          terminal = true;
        }
        if (
          node instanceof HTMLInputElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLSelectElement
        ) {
          layer.kind = 'image';
          layer.rasterReason = 'Form control imported as pixels';
          terminal = true;
        }
        nextParent = add(layer, node);
        if (options.rootKey && node === captureRoot) rootLayer = nextParent;
      }
      if (!terminal) {
        const children = renderedChildren(node);
        for (let i = children.length - 1; i >= 0; i--)
          stack.push({
            node: children[i]!,
            parent: nextParent,
            depth: depth + 1,
          });
      }
    }
    const htmlColor = getComputedStyle(root).backgroundColor;
    if (options.rootKey) {
      const box = captureRoot.getBoundingClientRect();
      const color = getComputedStyle(captureRoot).backgroundColor;
      return {
        layers,
        origin,
        rootLayer,
        width: box.width,
        height: Math.min(options.maxHeight, box.height),
        background: color === 'rgba(0, 0, 0, 0)' ? 'transparent' : color,
        truncated: box.height > options.maxHeight,
      };
    }
    return {
      layers,
      origin,
      rootLayer,
      width: innerWidth,
      height: Math.min(options.maxHeight, fullHeight),
      background: htmlColor === 'rgba(0, 0, 0, 0)' ? 'white' : htmlColor,
      truncated: fullHeight > options.maxHeight,
    };
  } finally {
    for (const [el, saved] of transforms) {
      if (saved.style === null) el.removeAttribute('style');
      else el.setAttribute('style', saved.style);
    }
    style.remove();
    pseudoNodes.forEach((n) => n.remove());
    marked.forEach(({ el, previous }) => {
      if (previous === null) el.removeAttribute(attr);
      else el.setAttribute(attr, previous);
    });
  }
}
