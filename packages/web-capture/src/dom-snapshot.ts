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
  interaction?: WebImportLayerNode['interaction'];
  /** Parent-relative box after baking uniform CSS scale into dimensions and paint. */
  transform?: WebImportLayerNode['rect'] & { rotation: number };
  paintScale?: number;
  contentInset?: [number, number, number, number];
  clipsContent: boolean;
  background: string;
  backgroundSize: string;
  backgroundPositionX?: string;
  backgroundPositionY?: string;
  /** One no-repeat background with a known positioning box, relative to this layer. */
  backgroundPlacement?: {
    pixelRatio: number;
    fragment?: WebImportLayerNode['rect'];
  };
  backgroundColor: string;
  boxShadow: string;
  filter: string;
  backdropFilter: string;
  radius: [number, number, number, number];
  borders: { color: string; width: number; style: string }[];
  /** The CSS outline, for a host without pixels; others never carried it. */
  outline?: { color: string; width: number; style: string };
  blendMode: string;
  zIndex: number;
  positioned: boolean;
  /** CSS paint boundary; ordinary DOM wrappers do not trap fixed descendants. */
  stackingContext?: boolean;
  text?: {
    sourceId?: number;
    characters: string;
    fontSize: number;
    fontFamily: string;
    color: string;
    /** `-webkit-text-stroke`, for a host without pixels. */
    stroke?: { color: string; width: number };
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
    /** A field's line alignment; omitted for `left` and for page text, whose paragraph carries it. */
    textAlign?: 'left' | 'center' | 'right' | 'justify';
  };
  src?: string;
  imageFit?: 'fill' | 'contain' | 'cover';
  svg?: string;
  rasterReason?: string;
  /** What was dropped to keep this layer editable, for a host without pixels (`withoutPixels`). */
  droppedEffect?: string;
}

export interface DomSnapshot {
  layers: DomLayer[];
  /** When set, the layer array was retained in the page for bounded reads. */
  layerJsonCharacters?: number;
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
  /** Limit on the layer JSON carried by the initial browser evaluation. */
  layerChunkCharacters?: number;
  stateKey: string;
  /**
   * globalThis key holding the Element to capture; absent = document.body, or the document
   * element of a document without a body (a standalone SVG file).
   */
  rootKey?: string;
  /** Session-scoped DOM identities shared by the document and its local component observations. */
  identityKey?: string;
  /** The host has no pixels (`CaptureHost.capturesPixels`): drop effects, never subtrees. */
  withoutPixels?: boolean;
  /** Additional scroll scenes retain only this document-space viewport. */
  viewport?: { x: number; y: number; width: number; height: number };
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
  const layerPayload = (): Pick<
    DomSnapshot,
    'layers' | 'layerJsonCharacters'
  > => {
    const chunk = options.layerChunkCharacters;
    if (chunk !== undefined && snapshotBytes > chunk) {
      const json = JSON.stringify(layers);
      if (json.length > options.maxSnapshotBytes)
        throw new Error('CRYSTAL_CAPTURE_SNAPSHOT_LIMIT');
      if (json.length > chunk) {
        state[`${options.stateKey}_layerJson`] = json;
        return { layers: [], layerJsonCharacters: json.length };
      }
    }
    return { layers };
  };
  // The closure is serialized, so the attribute name is repeated as a literal here.
  const ignoreAttr = 'data-crystal-capture-ignore';
  const requested = options.rootKey ? state[options.rootKey] : undefined;
  if (
    options.rootKey &&
    (!(requested instanceof Element) || !requested.isConnected)
  )
    throw new Error('CRYSTAL_CAPTURE_ROOT_DETACHED');
  // A standalone SVG (or other XML) document has no body: its document element is the page.
  const captureRoot: Element =
    (requested as Element | undefined) ??
    document.body ??
    document.documentElement;
  const pseudoNodes: {
    owner: Element;
    node: Element;
    which: 'before' | 'after';
  }[] = [];
  const pseudoMembership = new Set<Element>();
  const marked: { el: Element; previous: string | null }[] = [];
  const attr = 'data-crystal-capture-pseudo';
  const style = document.createElement('style');
  style.textContent = `[${attr}]::before,[${attr}]::after{content:none!important}`;
  const px = (s: string) => Number.parseFloat(s) || 0;
  // The used alignment of a line: `start` / `end` resolve against the
  // element's direction, as the browser lays the line out.
  const textAlignOf = (
    cs: CSSStyleDeclaration,
  ): 'left' | 'center' | 'right' | 'justify' => {
    const align = cs.textAlign.replace(/^-webkit-/, '');
    const rtl = cs.direction === 'rtl';
    if (align === 'center' || align === 'right' || align === 'justify')
      return align;
    if (align === 'end') return rtl ? 'left' : 'right';
    if (align === 'start' && rtl) return 'right';
    return 'left';
  };
  const textSources = new Map<Node, number>();
  const animatedStackingContexts = new Set<Element>();
  const animatedZIndex = new Set<Element>();
  const interactionSources = new Map<Element, number>();
  const sharedIdentity = options.identityKey
    ? (state[options.identityKey] as
        | {
            ids: WeakMap<Element, number>;
            next: number;
            retained?: WeakSet<Element>;
          }
        | undefined)
    : undefined;
  const interactionKey = (el: Element): number => {
    const identities = sharedIdentity?.ids ?? interactionSources;
    let key = identities.get(el);
    if (key === undefined) {
      key = sharedIdentity ? sharedIdentity.next++ : interactionSources.size;
      identities.set(el, key);
    }
    return key;
  };
  const capturedInteraction = (
    el: Element,
    cs: CSSStyleDeclaration,
  ): DomLayer['interaction'] => {
    const domId = el.getAttribute('id');
    const rawHref =
      el.tagName.toLowerCase() === 'a' ? el.getAttribute('href') : null;
    const unsupported: string[] = [];
    const tag = el.tagName.toLowerCase();
    const opaqueControl =
      tag === 'button' ||
      el.getAttribute('role') === 'button' ||
      el.hasAttribute('aria-expanded') ||
      el.hasAttribute('onclick');
    if (tag === 'details')
      unsupported.push(
        'Disclosure states and hidden content were not captured',
      );
    else if (tag === 'form')
      unsupported.push(
        'Form submission is unavailable in imported interactions',
      );
    else if (['input', 'select', 'textarea'].includes(tag))
      unsupported.push('Form control behavior was not captured');
    else if (tag === 'canvas')
      unsupported.push('Canvas animation or WebGL behavior was not captured');
    else if (opaqueControl)
      unsupported.push(
        'Control handlers and alternate UI states were not captured',
      );
    let href: string | undefined;
    if (rawHref !== null) {
      try {
        const resolved = new URL(rawHref, el.baseURI).href;
        if (resolved.length <= 8192) href = resolved;
        else unsupported.push('Link URL exceeds the capture metadata budget');
      } catch {
        unsupported.push('Link URL could not be resolved');
      }
    }
    let position: NonNullable<DomLayer['interaction']>['position'];
    if (cs.position === 'sticky' || cs.position === 'fixed') {
      const rect = el.getBoundingClientRect();
      const parent = el.parentElement;
      // Fixed-position resolved styles erase `auto`. Typed OM retains intent;
      // engines without it require an explicit inline top before replaying it.
      const inline =
        el instanceof HTMLElement || el instanceof SVGElement
          ? el.style
          : undefined;
      const topIntent = authoredValue(el, 'top', inline?.top || 'auto');
      const bottomIntent = authoredValue(
        el,
        'bottom',
        inline?.bottom || 'auto',
      );
      const bottomAnchored =
        cs.position === 'fixed' &&
        topIntent === 'auto' &&
        bottomIntent !== 'auto' &&
        /^[\d.]+px$/.test(cs.bottom);
      const bottom = Number.parseFloat(cs.bottom);
      const top = bottomAnchored ? rect.top : Number.parseFloat(cs.top);
      let unsafe =
        !!options.rootKey ||
        Math.abs(scrollY) > 1 ||
        !parent ||
        (!bottomAnchored && !/^-?[\d.]+px$/.test(cs.top)) ||
        !Number.isFinite(top) ||
        top < 0 ||
        (cs.position === 'fixed' && topIntent === 'auto' && !bottomAnchored) ||
        (bottomIntent !== 'auto' && !bottomAnchored) ||
        (cs.position === 'sticky' &&
          (rect.height >= innerHeight / 2 || rect.width < innerWidth / 2));
      for (
        let ancestor: Element | null = el;
        ancestor && !unsafe;
        ancestor = ancestor.parentElement
      ) {
        const style = ancestor === el ? cs : getComputedStyle(ancestor);
        // An identity transform on the overlay itself does not change its anchor.
        // An ancestor identity transform still establishes a fixed containing block.
        const ownIdentity =
          ancestor === el &&
          transforms.get(ancestor)?.matrix.isIdentity === true;
        unsafe =
          (!ownIdentity &&
            (transforms.has(ancestor) ||
              style.transform !== 'none' ||
              [style.translate, style.rotate, style.scale].some(
                (value) => value && value !== 'none',
              ))) ||
          style.perspective !== 'none' ||
          style.filter !== 'none' ||
          style.backdropFilter !== 'none' ||
          style.animationName !== 'none' ||
          style.contain
            .split(' ')
            .some(
              (value) =>
                ['paint', 'strict', 'content'].includes(value) ||
                (ancestor !== el && value === 'layout'),
            ) ||
          (ancestor !== el &&
            style.willChange
              .split(',')
              .some((value) =>
                [
                  'transform',
                  'perspective',
                  'filter',
                  'backdrop-filter',
                ].includes(value.trim()),
              )) ||
          (cs.position === 'sticky' &&
            ancestor !== el &&
            (['sticky', 'fixed'].includes(style.position) ||
              [style.overflowX, style.overflowY].some(
                (value) => !['visible', 'clip'].includes(value),
              )));
      }
      if (unsafe)
        unsupported.push(
          'Complex or sampled fixed/sticky positioning kept at its captured position',
        );
      else
        position = {
          kind: cs.position,
          top,
          ...(bottomAnchored ? { bottom } : {}),
          ...(cs.position === 'sticky' && parent
            ? {
                containerSourceKey: interactionKey(parent),
                containerBottom:
                  parent.getBoundingClientRect().bottom + scrollY,
              }
            : {}),
        };
    }
    return {
      sourceKey: interactionKey(el),
      ...(domId && domId.length <= 1024 ? { domId } : {}),
      ...(href === undefined ? {} : { href }),
      ...(rawHref !== null && location.href.length <= 8192
        ? { documentUrl: location.href }
        : {}),
      ...(position ? { position } : {}),
      ...(opaqueControl ? { opaqueControl: true } : {}),
      ...(unsupported.length ? { unsupported } : {}),
    };
  };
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
    // Not `el.id`: on a form, a field named "id" answers in its place.
    el.getAttribute('id') ||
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
  // The clips that do not cut a layer although its element is inside theirs: its containing
  // block is outside them. By layer index, and for the element being walked.
  const sparedBy = new Map<number, number[]>();
  let sparing: number[] = [];
  /** Layers that clip on one axis only, by the axis they leave open. */
  const openAxes = new Map<number, 'x' | 'y'>();
  /** Layers of boxes that paint nothing themselves, and would clip away all they hold. */
  const hollow = new Set<number>();
  // Each transformed layer's own box space in document space, as painted: its parent's
  // composed with its parent-relative `transform` (the composition `nodeWorld` makes after
  // import). Scale is already baked into the boxes, so only translation and rotation compose.
  const paintedWorlds = new Map<number, DOMMatrixReadOnly>();
  const paintedWorld = (layer: DomLayer): DOMMatrixReadOnly | undefined => {
    const box = layer.transform;
    if (!box) return undefined;
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    return (paintedWorlds.get(layer.parent) ?? new DOMMatrixReadOnly())
      .translate(cx, cy)
      .rotate(box.rotation)
      .translate(-box.width / 2, -box.height / 2);
  };
  type Span = [start: number, end: number];
  type Box = { x: Span; y: Span };
  /** The bounds a layer's box paints in, in document space, transforms applied. */
  const paintedBox = (layer: DomLayer): Box => {
    const { width, height } = layer.transform ?? layer.rect;
    const world =
      paintedWorld(layer) ??
      new DOMMatrixReadOnly().translate(layer.rect.x, layer.rect.y);
    const corner = (x: number, y: number) => world.transformPoint({ x, y });
    const { left, right, top, bottom } = new DOMQuad(
      corner(0, 0),
      corner(width, 0),
      corner(width, height),
      corner(0, height),
    ).getBounds();
    return { x: [left, right], y: [top, bottom] };
  };
  const transformableElement = (
    el: Element,
    cs: CSSStyleDeclaration,
  ): boolean =>
    !['inline', 'table-column', 'table-column-group'].includes(cs.display) ||
    el instanceof SVGElement ||
    [
      'img',
      'video',
      'audio',
      'canvas',
      'iframe',
      'object',
      'embed',
      'input',
      'select',
      'textarea',
      'button',
    ].includes(el.localName);
  // The axes a box cuts its content on. `overflow` applies to a box of its own: not to a plain
  // inline, a table row or row group, nor to a body whose overflow the viewport took over.
  const clippedAxes = (el: Element, cs: CSSStyleDeclaration) => {
    const applies =
      cs.display !== 'contents' &&
      transformableElement(el, cs) &&
      !/^table-(row|row-group|header-group|footer-group)$/.test(cs.display) &&
      (el !== document.body ||
        getComputedStyle(document.documentElement).overflow !== 'visible');
    return {
      x: applies && cs.overflowX !== 'visible',
      y: applies && cs.overflowY !== 'visible',
    };
  };
  /** Whether a box is the containing block of its `fixed` (and so `absolute`) descendants. */
  const containsFixed = (el: Element, cs: CSSStyleDeclaration): boolean => {
    const set = (...values: string[]) =>
      values.some((value) => !!value && value !== 'none');
    return (
      set(cs.filter, cs.backdropFilter) ||
      /\bfilter\b/.test(cs.willChange) ||
      (transformableElement(el, cs) &&
        (set(cs.transform, cs.translate, cs.rotate, cs.scale, cs.perspective) ||
          cs.transformStyle === 'preserve-3d' ||
          cs.contentVisibility === 'auto' ||
          /\b(layout|paint|strict|content)\b/.test(cs.contain) ||
          /\b(transform|translate|rotate|scale|perspective|offset-path|contain)\b/.test(
            cs.willChange,
          )))
    );
  };
  const supportedTransform = (el: Element, cs: CSSStyleDeclaration) => {
    if (!transformableElement(el, cs)) return;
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
          textAlign: textAlignOf(cs),
        }
      : undefined;

    return {
      flow,
      ...(layout ? { layout } : {}),
      ...(textFlow ? { textFlow } : {}),
    };
  };
  const sampledPaintContexts = new Map<string, boolean | undefined>();
  const probePaintContext = (
    key: string,
    configure: (child: Document, shell: HTMLElement) => void,
  ): boolean | undefined => {
    if (sampledPaintContexts.has(key)) return sampledPaintContexts.get(key);
    if (sampledPaintContexts.size >= 16) return undefined;
    sampledPaintContexts.set(key, undefined);
    const frame = document.createElement('iframe');
    // The source may style every iframe or use :has(iframe). This isolated,
    // offscreen document is removed before any more source styles are read.
    for (const [property, value] of Object.entries({
      all: 'initial',
      display: 'block',
      position: 'fixed',
      left: '-10000px',
      top: '0',
      width: '64px',
      height: '64px',
      border: '0',
      visibility: 'hidden',
      'pointer-events': 'none',
    }))
      frame.style.setProperty(property, value, 'important');
    try {
      document.documentElement.append(frame);
      const child = frame.contentDocument;
      if (!child?.body) return undefined;
      // CSSOM writes also work when the inherited source CSP disallows <style>.
      child.documentElement.style.cssText = 'margin:0;display:block';
      child.body.style.cssText = 'margin:0;display:block';
      const shell = child.createElement('div');
      shell.append('Probe');
      const header = child.createElement('div');
      header.style.cssText =
        'position:fixed;left:0;top:0;width:32px;height:32px;background:yellow;z-index:999';
      shell.append(header);
      const cover = child.createElement('div');
      cover.style.cssText =
        'position:absolute;left:0;top:0;width:32px;height:32px;background:red;z-index:1';
      child.body.replaceChildren(shell, cover);
      configure(child, shell);
      // WebKit needs the embedding box laid out before child-document hit tests.
      frame.getBoundingClientRect();
      const hit = child.elementFromPoint(10, 10);
      if (hit !== cover && hit !== header) return undefined;
      const createsContext = hit === cover;
      sampledPaintContexts.set(key, createsContext);
      return createsContext;
    } catch {
      return undefined;
    } finally {
      frame.remove();
    }
  };
  const probeWillChangeContext = (
    display: string,
    position: string,
    willChange: string,
  ) =>
    probePaintContext(
      `will-change:${display}:${position}:${willChange}`,
      (_child, shell) => {
        shell.style.display = display;
        shell.style.position = position;
        shell.style.willChange = willChange;
      },
    );
  const probeZeroEndOpacityContext = (playState: AnimationPlayState) =>
    probePaintContext(`zero-end-opacity:${playState}`, (child, shell) => {
      const realm = child.defaultView as Window & typeof globalThis;
      const sheet = new realm.CSSStyleSheet();
      sheet.replaceSync(
        '@keyframes crystalOpacityProbe { from { opacity:1 } to { opacity:1 } }',
      );
      child.adoptedStyleSheets = [sheet];
      shell.style.animation = 'crystalOpacityProbe 1s -2s both paused';
      const animation = shell.getAnimations()[0];
      if (!animation) throw new Error('Opacity animation probe unavailable');
      if (playState === 'finished') animation.finish();
    });
  const createsStackingContext = (
    el: Element,
    cs: CSSStyleDeclaration,
  ): boolean => {
    if (el === captureRoot || ['fixed', 'sticky'].includes(cs.position))
      return true;
    const willChange = cs.willChange.split(',').map((value) => value.trim());
    let zIndexApplies = cs.position !== 'static';
    if (
      !zIndexApplies &&
      (cs.zIndex !== 'auto' || willChange.includes('z-index'))
    ) {
      // display:contents contributes no box: its children can be flex/grid items.
      let parent = el.parentElement;
      while (parent) {
        const display = getComputedStyle(parent).display;
        if (display !== 'contents') {
          zIndexApplies = display.includes('flex') || display.includes('grid');
          break;
        }
        parent = parent.parentElement;
      }
    }
    if (
      zIndexApplies &&
      ((cs.zIndex !== 'auto' && cs.zIndex !== '') ||
        willChange.includes('z-index') ||
        animatedZIndex.has(el))
    )
      return true;
    // An opacity/transform animation retains its paint boundary even at an
    // identity endpoint. Paint-only animations do not create that boundary.
    if (animatedStackingContexts.has(el)) return true;
    const transformable = transformableElement(el, cs);
    let hintedContext =
      /\b(opacity|transform|translate|rotate|scale|perspective|filter|backdrop-filter|clip-path|mask|isolation|mix-blend-mode|contain)\b/.test(
        cs.willChange,
      );
    if (
      (!transformable &&
        willChange.some((property) =>
          ['transform', 'translate', 'rotate', 'scale', 'perspective'].includes(
            property,
          ),
        )) ||
      (!zIndexApplies && willChange.includes('z-index'))
    ) {
      // Actual used paint behavior differs between Chromium and WebKit for
      // these hints. Ask this engine instead of inferring it from its name.
      hintedContext =
        probeWillChangeContext(cs.display, cs.position, cs.willChange) ??
        hintedContext;
    }
    return (
      Number(cs.opacity) < 1 ||
      cs.isolation === 'isolate' ||
      cs.contentVisibility === 'auto' ||
      (transformable && cs.transformStyle === 'preserve-3d') ||
      (!!cs.getPropertyValue('view-transition-name') &&
        cs.getPropertyValue('view-transition-name') !== 'none') ||
      (!!cs.mixBlendMode && cs.mixBlendMode !== 'normal') ||
      (transformable &&
        (transforms.has(el) ||
          [
            cs.transform,
            cs.translate,
            cs.rotate,
            cs.scale,
            cs.perspective,
          ].some((value) => !!value && value !== 'none'))) ||
      [cs.filter, cs.backdropFilter, cs.clipPath, cs.maskImage].some(
        (value) => !!value && value !== 'none',
      ) ||
      /\b(layout|paint|strict|content)\b/.test(cs.contain) ||
      hintedContext
    );
  };
  const fixedPaintParent = (parent: number): number => {
    while (parent >= 0) {
      const ancestor = layers[parent]!;
      if (ancestor.stackingContext) return parent;
      parent = ancestor.parent;
    }
    return -1;
  };
  const backgroundPlacement = (
    el: Element,
    cs: CSSStyleDeclaration,
    paintScale: number,
  ): DomLayer['backgroundPlacement'] => {
    const border = {
      top: px(cs.borderTopWidth),
      right: px(cs.borderRightWidth),
      bottom: px(cs.borderBottomWidth),
      left: px(cs.borderLeftWidth),
    };
    const isBordered = Object.values(border).some((width) => width !== 0);
    if (
      cs.backgroundImage === 'none' ||
      cs.backgroundRepeat !== 'no-repeat' ||
      cs.backgroundAttachment !== 'scroll' ||
      cs.backgroundOrigin !== 'padding-box' ||
      cs.backgroundClip !== 'border-box' ||
      cs.backgroundBlendMode !== 'normal' ||
      (isBordered && !options.withoutPixels) ||
      [
        cs.borderTopLeftRadius,
        cs.borderTopRightRadius,
        cs.borderBottomRightRadius,
        cs.borderBottomLeftRadius,
      ].some((radius) => !/^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(radius))
    )
      return;
    const fragments = el.getClientRects();
    if (fragments.length === 1 && isBordered) {
      // The image is placed inside the border.
      const [box] = fragments;
      return {
        pixelRatio: devicePixelRatio,
        fragment: {
          x: border.left * paintScale,
          y: border.top * paintScale,
          width: (box!.width - border.left - border.right) * paintScale,
          height: (box!.height - border.top - border.bottom) * paintScale,
        },
      };
    }
    if (fragments.length === 1) return { pixelRatio: devicePixelRatio };
    const decorationBreak =
      cs.getPropertyValue('box-decoration-break') ||
      cs.getPropertyValue('-webkit-box-decoration-break');
    const last = fragments[fragments.length - 1];
    if (
      !last ||
      cs.display !== 'inline' ||
      cs.writingMode !== 'horizontal-tb' ||
      cs.direction !== 'ltr' ||
      cs.unicodeBidi !== 'normal' ||
      isBordered ||
      decorationBreak !== 'slice' ||
      !['100%', 'right'].includes(cs.backgroundPositionX) ||
      Array.from(fragments).some(
        (fragment, index) =>
          Math.abs(fragment.height - last.height) > 1 / 64 ||
          (index > 0 && fragment.top < fragments[index - 1]!.bottom),
      )
    )
      return;
    // A sliced inline's no-repeat image is positioned along the unwrapped box.
    // At its right edge the image sits in the final fragment if it fits there.
    const box = el.getBoundingClientRect();
    return {
      pixelRatio: devicePixelRatio,
      fragment: {
        x: (last.left - box.left) * paintScale,
        y: (last.top - box.top) * paintScale,
        width: last.width * paintScale,
        height: last.height * paintScale,
      },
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
    const placement = backgroundPlacement(el, cs, paintScale);
    const clipped = clippedAxes(el, cs);
    return {
      parent,
      kind: 'frame',
      contentInset,
      ...responsiveStyle(el, cs, paintScale, contentInset),
      name: nameOf(el),
      interaction: capturedInteraction(el, cs),
      rect,
      ...(transforms.size
        ? { transform: localTransform(rect, parent, own), paintScale }
        : {}),
      opacity: Number.isFinite(Number(cs.opacity)) ? Number(cs.opacity) : 1,
      clipsContent: clipped.x || clipped.y,
      background: cs.backgroundImage,
      backgroundSize: cs.backgroundSize,
      backgroundPositionX: cs.backgroundPositionX,
      backgroundPositionY: cs.backgroundPositionY,
      ...(placement ? { backgroundPlacement: placement } : {}),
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
      ...(options.withoutPixels &&
      cs.outlineStyle !== 'none' &&
      px(cs.outlineWidth) > 0
        ? {
            outline: {
              color: cs.outlineColor,
              width: px(cs.outlineWidth) * paintScale,
              style: cs.outlineStyle,
            },
          }
        : {}),
      blendMode: cs.mixBlendMode,
      zIndex: parseInt(cs.zIndex, 10) || 0,
      positioned: cs.position !== 'static',
      stackingContext: createsStackingContext(el, cs),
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
    const world = paintedWorld(layer);
    if (world) paintedWorlds.set(layers.length, world);
    if (sparing.length) sparedBy.set(layers.length, sparing);
    layers.push(layer);
    elements.push(element);
    return layers.length - 1;
  };
  const paintsBox = (cs: CSSStyleDeclaration) =>
    (cs.backgroundImage !== '' && cs.backgroundImage !== 'none') ||
    !/^(transparent|rgba\([^)]*,\s*0\))$/.test(cs.backgroundColor) ||
    ['Top', 'Right', 'Bottom', 'Left'].some(
      (side) =>
        parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) >
          0 &&
        cs.getPropertyValue(`border-${side.toLowerCase()}-style`) !== 'none',
    ) ||
    (cs.boxShadow !== '' && cs.boxShadow !== 'none');
  const pseudo = (el: Element, which: 'before' | 'after') => {
    const cs = getComputedStyle(el, `::${which}`);
    if (
      !cs.content ||
      ['none', 'normal'].includes(cs.content) ||
      cs.display === 'none'
    )
      return false;
    // Quoted generated text is measurable after materialization. CSS escapes are decoded here.
    const quoted = cs.content.match(/^(["'])([\s\S]*)\1$/);
    if (!quoted) return false;
    // An EMPTY generated box is captured only when it paints something of its own: a decorative layer (a photo
    // behind a panel, a scrim, a rule) is part of the picture; an empty clearfix or spacer is not.
    if (quoted[2] === '' && !paintsBox(cs)) return false;
    const node = document.createElement('span');
    // Keep every computed declaration, including registered custom properties,
    // while crossing the browser's style-mutation boundary only once. Design
    // systems can inherit hundreds of variables onto every generated glyph.
    node.style.cssText = Array.from(
      cs,
      (property) =>
        `${CSS.escape(property)}:${cs.getPropertyValue(property)}!important;`,
    ).join('');
    node.style.removeProperty('content');
    node.setAttribute('name', `${nameOf(el)} ::${which}`);
    node.textContent = quoted[2]!.replace(
      /\\([\da-f]{1,6})\s?|\\(.)/gi,
      (_, hex: string, character: string) =>
        hex
          ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16)))
          : character,
    );
    pseudoNodes.push({ owner: el, node, which });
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
    value === 'none' ||
    (options.withoutPixels
      ? // Blurs and shadows stay editable effects (`parseFilterEffects`).
        /^(?:(?:blur|drop-shadow)\((?:[^()]|\([^()]*\))*\)\s*)+$/
      : /^blur\([\d.]+px\)$/
    ).test(value);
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
  /** A layer that has no box paint, order or CSS behaviour of its own. */
  const UNPAINTED = {
    layout: undefined,
    textFlow: undefined,
    interaction: undefined,
    opacity: 1,
    background: 'none',
    backgroundColor: 'transparent',
    boxShadow: 'none',
    filter: 'none',
    backdropFilter: 'none',
    borders: [],
    outline: undefined,
    radius: [0, 0, 0, 0],
    blendMode: 'normal',
    zIndex: 0,
    positioned: false,
  } satisfies Partial<DomLayer>;
  // Zero-size style leaves share the normal source-font normalization path.
  /**
   * The colour text is drawn in. Text painted by its background (`background-clip: text`) is
   * itself transparent; without pixels it takes the first colour of that background.
   */
  const textColor = (el: Element, cs: CSSStyleDeclaration): string => {
    if (!options.withoutPixels) return cs.color;
    const fill =
      cs.getPropertyValue('-webkit-text-fill-color') || cs.color || '';
    if (!/^(transparent|rgba\([^)]*,\s*0\))$/.test(fill)) return fill;
    for (let owner: Element | null = el; owner; owner = owner.parentElement) {
      const style = getComputedStyle(owner);
      if (!style.backgroundClip.includes('text')) continue;
      const first = /(?:rgba?|hsla?|oklab|oklch|lab|lch|color)\([^()]*\)/.exec(
        style.backgroundImage,
      );
      return first?.[0] ?? style.backgroundColor;
    }
    return fill;
  };
  const addTextLayer = (
    el: Element,
    cs: CSSStyleDeclaration,
    parent: number,
    box: DomLayer['rect'],
    characters: string,
    sourceId: number,
    textAlign?: 'left' | 'center' | 'right' | 'justify',
  ) => {
    const base = baseline(el, cs, parent);
    const textScale = contentScales.get(parent) ?? 1;
    add({
      ...base,
      ...UNPAINTED,
      kind: 'text',
      flow: undefined,
      name: characters.trim().slice(0, 80) || 'Paragraph whitespace style',
      rect: box,
      ...(transforms.size
        ? {
            transform: localTransform(box, parent),
            paintScale: contentScales.get(parent) ?? 1,
          }
        : {}),
      clipsContent: false,
      boxShadow: cs.textShadow,
      text: {
        sourceId,
        characters: (['normal', 'nowrap', 'pre-line'].includes(cs.whiteSpace)
          ? characters.replace(/[ \t\r\n\f]+/g, ' ')
          : characters
        ).replace(/[ \t\r\n\f]+$/, ''),
        fontSize: px(cs.fontSize) * textScale,
        fontFamily: cs.fontFamily,
        color: textColor(el, cs),
        ...(options.withoutPixels &&
        px(cs.getPropertyValue('-webkit-text-stroke-width')) > 0
          ? {
              stroke: {
                color: cs.getPropertyValue('-webkit-text-stroke-color'),
                width:
                  px(cs.getPropertyValue('-webkit-text-stroke-width')) *
                  (contentScales.get(parent) ?? 1),
              },
            }
          : {}),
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
        ...(textAlign && textAlign !== 'left' ? { textAlign } : {}),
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
    if (options.viewport && !options.rootKey && cs.textShadow === 'none') {
      range.selectNodeContents(node);
      const bounds = range.getBoundingClientRect();
      const viewport = options.viewport;
      const outside =
        bounds.right + scrollX <= viewport.x ||
        bounds.left + scrollX >= viewport.x + viewport.width ||
        bounds.bottom + scrollY <= viewport.y ||
        bounds.top + scrollY >= viewport.y + viewport.height;
      if (outside) {
        // Only avoid glyph work when neutralization has not moved the source
        // text and no ancestor effect can extend its paint into this viewport.
        // Keep every ancestor and still visit overflowing/fixed descendants.
        let safe = true;
        for (let ancestor: Element | null = el; ancestor && safe;) {
          const matrix = transforms.get(ancestor)?.matrix;
          const style = ancestor === el ? cs : getComputedStyle(ancestor);
          safe =
            (!matrix ||
              (Math.abs(matrix.a - 1) < 1e-6 &&
                Math.abs(matrix.d - 1) < 1e-6 &&
                [matrix.b, matrix.c, matrix.e, matrix.f].every(
                  (value) => Math.abs(value) < 1e-6,
                ))) &&
            style.filter === 'none' &&
            style.backdropFilter === 'none';
          const root = ancestor.getRootNode();
          ancestor =
            ancestor.parentElement ??
            (root instanceof ShadowRoot ? root.host : null);
        }
        if (safe) return;
      }
    }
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
  /**
   * A frame clips both axes or none, and everything inside it. Settles the clips CSS draws
   * otherwise against what the layers paint, so that nothing visible is cut. A layer that a clip
   * would cut though it does not apply to it hangs from further out. Otherwise, and where a
   * one-axis clip would cut the axis it leaves open, the clip goes if it hides nothing else, or
   * moves to a frame inside the box that holds the rest. Whatever would newly cover something
   * CSS paints above it, anywhere on the page, is not done: the clip then stays, except on a
   * box that paints nothing itself, where it could hide everything.
   */
  const settleClips = (page: Box) => {
    if (!openAxes.size && !sparedBy.size) return;
    const meet = (a: Span, b: Span): Span => [
      Math.max(a[0], b[0]),
      Math.min(a[1], b[1]),
    ];
    const join = (a: Span, b: Span): Span => [
      Math.min(a[0], b[0]),
      Math.max(a[1], b[1]),
    ];
    const joined = (a: Box, b: Box): Box => ({
      x: join(a.x, b.x),
      y: join(a.y, b.y),
    });
    const common = (a: Box, b: Box): Box => ({
      x: meet(a.x, b.x),
      y: meet(a.y, b.y),
    });
    const overlap = (a: Box, b: Box) =>
      a.x[0] < b.x[1] && b.x[0] < a.x[1] && a.y[0] < b.y[1] && b.y[0] < a.y[1];
    const crosses = (a: Span, b: Span) =>
      a[0] < b[0] - 0.5 || a[1] > b[1] + 0.5;
    // A clipped 1px box is how pages hide words meant for screen readers.
    const isVisible = ({ x, y }: Box) => {
      const width = x[1] - x[0];
      const height = y[1] - y[0];
      return width > 0 && height > 0 && (width > 1 || height > 1);
    };
    const paints = (layer: DomLayer) =>
      layer.kind !== 'frame' ||
      layer.background !== 'none' ||
      !/^(transparent|rgba\([^)]*,\s*0\))$/.test(layer.backgroundColor) ||
      layer.borders.some(({ width, style }) => width > 0 && style !== 'none') ||
      layer.boxShadow !== 'none' ||
      layer.backdropFilter !== 'none';
    const boxes = layers.map(paintedBox);
    // What shows of each layer; what each clip applies to, before it cuts; and what shows of the
    // layers each clip would cut: on the axis it leaves open, or though it does not apply to
    // them (by the outermost such layer).
    const shown: [index: number, box: Box][] = [];
    const held = new Map<number, Box>();
    const poking = new Map<number, Map<number, Box>>();
    const trapped = new Map<number, Map<number, Box>>();
    layers.forEach((layer, index) => {
      if (!paints(layer) || !layer.rect.width || !layer.rect.height) return;
      // No shadow or blur reaches further than twice its lengths added up.
      const reach = [
        ...`${layer.boxShadow} ${layer.filter}`.matchAll(/([\d.]+)px/g),
      ].reduce(
        (sum, [, px]) => sum + 2 * Number(px) * (layer.paintScale ?? 1),
        0,
      );
      const { x, y } = boxes[index]!;
      let box: Box = {
        x: meet([x[0] - reach, x[1] + reach], page.x),
        y: meet([y[0] - reach, y[1] + reach], page.y),
      };
      const clips: number[] = [];
      for (let at = layer.parent; at >= 0; at = layers[at]!.parent) {
        if (!isVisible(box)) return;
        if (!layers[at]!.clipsContent) continue;
        clips.push(at);
        if (sparedBy.get(index)?.includes(at)) continue;
        const open = openAxes.get(at);
        const cut = common(box, boxes[at]!);
        held.set(at, joined(held.get(at) ?? box, box));
        box = open ? { ...cut, [open]: box[open] } : cut;
      }
      if (!isVisible(box)) return;
      shown.push([index, box]);
      for (const at of clips) {
        const { x, y } = boxes[at]!;
        if (!crosses(box.x, x) && !crosses(box.y, y)) continue;
        let unit = index;
        while (sparedBy.get(layers[unit]!.parent)?.includes(at))
          unit = layers[unit]!.parent;
        const cutting = sparedBy.get(index)?.includes(at) ? trapped : poking;
        const units = cutting.get(at) ?? new Map<number, Box>();
        units.set(unit, joined(units.get(unit) ?? box, box));
        cutting.set(at, units);
      }
    });
    if (!trapped.size && !poking.size) return;

    /** Where a layer comes in a paint order: rank and index of what it is in, outermost first. */
    type Place = [rank: number, index: number][];
    const isOver = (a: Place, b: Place) => {
      for (let i = 0; i < a.length && i < b.length; i++) {
        const step = a[i]![0] - b[i]![0] || a[i]![1] - b[i]![1];
        if (step) return step > 0;
      }
      return a.length > b.length;
    };
    const rank = (at: number, positioned = layers[at]!.positioned) =>
      layers[at]!.zIndex || (positioned ? 0.5 : 0);
    // CSS goes by the stacking contexts, and in the innermost by the nearest positioned box.
    const cssPlaces = layers.map((_, index) => {
      const place: Place = [];
      let settled = false;
      for (let at = index; at >= 0; at = layers[at]!.parent) {
        const { positioned, stackingContext } = layers[at]!;
        if (stackingContext || (positioned && !settled)) {
          place.unshift([rank(at, true), at]);
          settled = true;
        } else if (at === index) place.unshift([0, at]);
      }
      return place;
    });
    /** Layers that would hang from `to`, over one frame with the rest of it if `framed`. */
    type Move = {
      units: Pick<ReadonlySet<number>, 'has'>;
      to: number;
      framed?: boolean;
    };
    // The import goes by every frame around a layer.
    const importPlace = (index: number, move?: Move) => {
      const place: Place = [];
      for (let at = index; at >= 0;) {
        place.unshift([rank(at), at]);
        const moves = move?.units.has(at);
        const parent = moves ? move!.to : layers[at]!.parent;
        if (move?.framed && !moves && parent === move.to)
          place.unshift([0, parent + 0.5]);
        at = parent;
      }
      return place;
    };
    /**
     * Whether a layer that shows in `region` would, moved or no longer clipped, cover something
     * of `others` that CSS paints above it and that it does not cover yet.
     */
    const wouldCover = (
      [unit, region]: [number, Box],
      others: typeof shown,
      move?: Move,
    ) => {
      const before = importPlace(unit);
      const after = importPlace(unit, move);
      let seen = region;
      for (let at = layers[unit]!.parent; at >= 0; at = layers[at]!.parent)
        if (layers[at]!.clipsContent && !hollow.has(at))
          seen = common(seen, boxes[at]!);
      return others.some(([index, box]) => {
        if (
          !overlap(box, region) ||
          !isOver(cssPlaces[index]!, cssPlaces[unit]!) ||
          !isOver(after, importPlace(index, move))
        )
          return false;
        const covered = common(box, region);
        return (
          !isOver(before, importPlace(index)) ||
          crosses(covered.x, seen.x) ||
          crosses(covered.y, seen.y)
        );
      });
    };
    /** Hangs a layer from an ancestor further out; it stays where it is on the page. */
    const hang = (index: number, target: number) => {
      const layer = layers[index]!;
      for (let at = layer.parent; at !== target; at = layers[at]!.parent) {
        trapped.get(at)?.delete(index);
        if (!layer.transform) continue;
        layer.transform.x += layers[at]!.transform!.x;
        layer.transform.y += layers[at]!.transform!.y;
      }
      layer.parent = target;
    };
    const paddingBox = (at: number): Box => {
      const { x, y } = boxes[at]!;
      const [top, right, bottom, left] = layers[at]!.borders.map(
        ({ width }) => width,
      ) as [number, number, number, number];
      return { x: [x[0] + left, x[1] - right], y: [y[0] + top, y[1] - bottom] };
    };
    /** Whether a clip hides anything of what it applies to, at its rounded corners too. */
    const isNeeded = (at: number): boolean => {
      const content = held.get(at);
      const open = openAxes.get(at);
      const corner = open ? 0 : 0.3 * Math.max(...layers[at]!.radius);
      const { x, y } = paddingBox(at);
      return (
        !!content &&
        ((open !== 'x' && crosses(content.x, [x[0] + corner, x[1] - corner])) ||
          (open !== 'y' && crosses(content.y, [y[0] + corner, y[1] - corner])))
      );
    };
    // Bounds say too little about a turned box: it keeps its clip.
    const isTurned = (at: number) =>
      Math.abs(paintedWorlds.get(at)?.b ?? 0) > 1e-6;

    /** The layers near those a clip would cut; none if comparing them all would take too long. */
    const around = (units: ReadonlyMap<number, Box>) => {
      const region = [...units.values()].reduce(joined);
      const near = shown.filter(([, box]) => overlap(box, region));
      return units.size * near.length > 1_000_000 ? undefined : near;
    };
    const isInside = (index: number, at: number): boolean =>
      index > at &&
      (layers[index]!.parent === at || isInside(layers[index]!.parent, at));
    /** Whether a box can stop clipping without `units` covering anything outside it. */
    const canOpen = (
      at: number,
      units: ReadonlyMap<number, Box>,
      near: typeof shown,
    ) => {
      const outside = near.filter(([index]) => !isInside(index, at));
      return [...units].every((unit) => !wouldCover(unit, outside));
    };
    /** What a layer may hang from, outermost first: any layer out to its stacking context or a
     *  clip that cuts it. */
    const holdersOf = (unit: number) => {
      const holders = [layers[unit]!.parent];
      for (
        let outer = holders[0]!;
        outer >= 0 &&
        !layers[outer]!.positioned &&
        !layers[outer]!.stackingContext &&
        (!layers[outer]!.clipsContent || sparedBy.get(unit)!.includes(outer));
        outer = holders[0]!
      )
        holders.unshift(layers[outer]!.parent);
      return holders;
    };
    // The boxes that stop clipping, with the layers that stay out of a frame for the rest.
    const opened = new Map<number, DomLayer[]>();
    const giveUp = (at: number) => {
      opened.delete(at);
      if (hollow.has(at)) layers[at]!.clipsContent = false;
    };
    for (const [at, units] of poking) {
      const near = around(units);
      if (near && !isTurned(at) && canOpen(at, units, near)) opened.set(at, []);
      else giveUp(at);
    }
    for (const [at, units] of trapped) {
      if (!units.size) continue;
      const near = around(units);
      for (const unit of near ? units : []) {
        const holders = holdersOf(unit[0]);
        // The further out it hangs, the fewer plain boxes paint over it as a whole.
        const target = holders
          .slice(0, Math.max(0, holders.indexOf(at)))
          .find(
            (to) => !wouldCover(unit, near!, { units: new Set([unit[0]]), to }),
          );
        if (target !== undefined) hang(unit[0], target);
      }
      if (!units.size) continue;
      const move = { units, to: at, framed: true };
      if (
        near &&
        isNeeded(at) &&
        !isTurned(at) &&
        [...units].every(
          (unit) =>
            holdersOf(unit[0]).includes(at) && !wouldCover(unit, near, move),
        )
      ) {
        for (const unit of units.keys()) hang(unit, at);
        opened.set(
          at,
          [...units.keys()].map((unit) => layers[unit]!),
        );
        continue;
      }
      const opens = !!near && canOpen(at, units, near);
      if (opens && !isNeeded(at)) opened.set(at, []);
      else if (!opens || hollow.has(at)) giveUp(at);
    }
    // Last first: the frame inserted for one leaves the layers before it in place.
    for (const [at, outside] of [...opened].sort(([a], [b]) => b - a)) {
      const layer = layers[at]!;
      const needed = isNeeded(at);
      if (needed && layers.length >= options.maxNodes) continue;
      layer.clipsContent = false;
      if (!needed) continue;
      const own = boxes[at]!;
      const open = openAxes.get(at);
      const { x, y }: Box = {
        ...paddingBox(at),
        ...(open && { [open]: join(own[open], held.get(at)![open]) }),
      };
      const size = {
        width: Math.max(0, x[1] - x[0]),
        height: Math.max(0, y[1] - y[0]),
      };
      const from = { x: x[0] - own.x[0], y: y[0] - own.y[0] };
      const { layout, textFlow } = layer;
      const clipFrame: DomLayer = {
        ...layer,
        ...UNPAINTED,
        parent: at,
        name: `${layer.name} clip`,
        rect: { x: x[0], y: y[0], ...size },
        transform: layer.transform && { ...from, ...size, rotation: 0 },
        radius: layer.radius.map((radius) =>
          open ? 0 : Math.max(0, radius - from.x),
        ) as DomLayer['radius'],
        contentInset: undefined,
        backgroundPlacement: undefined,
        stackingContext: false,
        clipsContent: true,
        flow: {
          participation: 'absolute',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
        // The content keeps its layout: the same content box, from this frame's edges.
        layout: layout && {
          ...layout,
          padding: [
            layout.padding[0] - from.y,
            layout.padding[1] + x[1] - own.x[1],
            layout.padding[2] + y[1] - own.y[1],
            layout.padding[3] - from.x,
          ],
        },
        textFlow,
      };
      layer.layout = layer.textFlow = undefined;
      for (const child of layers) {
        if (outside.includes(child)) continue;
        if (child.parent === at && child.transform) {
          child.transform.x -= from.x;
          child.transform.y -= from.y;
        }
        if (child.parent >= at) child.parent += 1;
      }
      layers.splice(at + 1, 0, clipFrame);
      elements.splice(at + 1, 0, null);
      if (rootLayer !== null && rootLayer > at) rootLayer += 1;
    }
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
        effect.pseudoElement
      )
        continue;
      const target = effect.target;
      const animated = new Set<string>();
      for (const keyframe of effect.getKeyframes())
        for (const key of Object.keys(keyframe))
          if (!timingKeys.includes(key)) animated.add(cssName(key));
      const contextProperties = [
        'opacity',
        'filter',
        'backdrop-filter',
        'clip-path',
        'mask',
        'mask-image',
        'isolation',
        'mix-blend-mode',
        'contain',
        'content-visibility',
      ].filter((property) => animated.has(property));
      // Chromium and WebKit disagree about the retained boundary of CSS
      // opacity animations whose negative delay consumes their entire duration.
      // Their computed opacity and exposed keyframes are identical. Measure the
      // native used paint behavior, as for ambiguous will-change hints above.
      const retainedOpacityContext =
        contextProperties.length === 1 &&
        contextProperties[0] === 'opacity' &&
        typeof CSSAnimation !== 'undefined' &&
        animation instanceof CSSAnimation &&
        Number(effect.getTiming().delay) < 0 &&
        Number(effect.getTiming().duration) > 0 &&
        ['both', 'forwards'].includes(effect.getTiming().fill ?? 'auto') &&
        effect.getComputedTiming().endTime === 0 &&
        typeof animation.currentTime === 'number' &&
        animation.currentTime >= 0 &&
        (animation.playState === 'paused' || animation.playState === 'finished')
          ? (probeZeroEndOpacityContext(animation.playState) ?? true)
          : true;
      if (
        (contextProperties.length > 0 && retainedOpacityContext) ||
        ([
          'transform',
          'translate',
          'rotate',
          'scale',
          'perspective',
          'transform-style',
        ].some((property) => animated.has(property)) &&
          transformableElement(target, getComputedStyle(target)))
      )
        animatedStackingContexts.add(target);
      if (animated.has('z-index')) animatedZIndex.add(target);
      if (animation.timeline && 'axis' in animation.timeline) continue;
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
        }
      }
      supportedTransform(el, pendingStyle);
      for (const child of renderedChildren(el))
        if (child instanceof Element && !pseudoMembership.has(child))
          pending.push(child);
      if (pending.length + marked.length > options.maxNodes * 2)
        throw new Error('CRYSTAL_CAPTURE_NODE_LIMIT');
    }
    // Read source styles as one unchanged DOM. Inserting each span immediately
    // changes :has()/child selectors for the next source element and forces a
    // style flush between generated glyphs. Materialize only after the read pass.
    for (const { owner, node, which } of pseudoNodes)
      if (which === 'before') owner.prepend(node);
      else owner.append(node);
    for (const { el } of marked) el.setAttribute(attr, '');
    (document.head ?? document.documentElement).append(style);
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
      document.body?.scrollHeight ?? 0,
    );
    // `spared`: the clipping layers above that do not cut a child, by how it is positioned.
    const stack: {
      node: Node;
      parent: number;
      depth: number;
      spared: Record<'flow' | 'absolute' | 'fixed', number[]>;
    }[] = [
      {
        node: captureRoot,
        parent: -1,
        depth: 0,
        spared: { flow: [], absolute: [], fixed: [] },
      },
    ];
    while (stack.length) {
      const { node, parent, depth, spared } = stack.pop()!;
      sparing = spared.flow;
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
        (Number(cs.opacity) === 0 && !sharedIdentity?.retained?.has(node)) ||
        skippedContent(node, cs)
      )
        continue;
      // A fixed box participates in its nearest CSS stacking context, even
      // through ordinary DOM wrappers. Every Crystal frame is atomic when
      // painted, so retaining those wrappers as paint parents hides a header
      // behind later content regardless of the header's own z-index.
      const paintParent =
        cs.position === 'fixed' ? fixedPaintParent(parent) : parent;
      const boxed = cs.display !== 'contents';
      if (boxed && (cs.position === 'absolute' || cs.position === 'fixed'))
        sparing = spared[cs.position];
      const layer = baseline(node, cs, paintParent);
      // Cut at the captured height where the box paints, not where it is laid out: a scaled
      // world lays out far below the page yet paints on screen.
      if (paintedBox(layer).y[0] >= options.maxHeight) continue;
      const rendered =
        layer.rect.width > 0 &&
        layer.rect.height > 0 &&
        cs.visibility === 'visible' &&
        cs.display !== 'contents';
      let nextParent = parent,
        terminal = false;
      if (
        !rendered &&
        (transforms.has(node) || layer.clipsContent) &&
        cs.display !== 'contents' &&
        node !== captureRoot
      ) {
        // A box that paints nothing of its own (0×0, hidden) still moves and scales
        // everything inside it when transformed, and still cuts it to its own box when its
        // overflow clips: a collapsed overflow box (a closed side panel, width 0) shows
        // nothing it holds. It stays as a frame that paints nothing, so its transform, scale
        // and clip reach its descendants.
        Object.assign(layer, {
          background: 'none',
          backgroundColor: 'rgba(0, 0, 0, 0)',
          boxShadow: 'none',
          filter: 'none',
          backdropFilter: 'none',
          borders: layer.borders.map((border) => ({ ...border, width: 0 })),
        });
        nextParent = add(layer, node);
        hollow.add(nextParent);
      } else if (rendered) {
        const unsupportedEffect =
          !simpleBlur(cs.filter) ||
          !simpleBlur(cs.backdropFilter) ||
          cs.clipPath !== 'none' ||
          cs.maskImage !== 'none' ||
          cs.backgroundClip.includes('text') ||
          (transformableElement(node, cs) && unsupportedTransform(cs));
        if (unsupportedEffect && options.withoutPixels) {
          layer.droppedEffect = 'CSS filter, mask, clipping path or transform';
          // The background paints the glyphs, not the box.
          if (cs.backgroundClip.includes('text')) {
            layer.background = 'none';
            layer.backgroundColor = 'rgba(0, 0, 0, 0)';
          }
        }
        if (depth >= options.maxDepth) {
          layer.kind = 'image';
          layer.rasterReason = 'DOM nesting exceeds the editable depth budget';
          terminal = true;
        } else if (unsupportedEffect && !options.withoutPixels) {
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
            // A host without pixels can still draw the markup on its own.
            if (options.withoutPixels)
              layer.src = `data:image/svg+xml,${encodeURIComponent(svgMarkup(node))}`;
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
          if (!options.withoutPixels) {
            layer.kind = 'image';
            layer.rasterReason = `${node.tagName.toLowerCase()} imported as pixels`;
          } else if (node instanceof HTMLVideoElement && node.poster) {
            layer.kind = 'image';
            layer.src = node.poster;
            layer.imageFit = cs.objectFit === 'cover' ? 'cover' : 'contain';
          } else layer.droppedEffect = `${node.tagName.toLowerCase()} content`;
          terminal = true;
        }
        // A TEXT FIELD IS ITS BOX AND ITS TEXT. The browser paints a field's text itself (its value, or the
        // placeholder while it is empty), so the page holds no text node for it; that text is read from the field
        // and drawn as a text layer inside the field's padding, in the field's own style (the placeholder in its
        // `::placeholder` style), a password as the dots the browser shows. A control the system draws (a
        // checkbox, a radio button, a slider, the arrow of a select) is still imported as pixels.
        const textField =
          node instanceof HTMLTextAreaElement ||
          (node instanceof HTMLInputElement &&
            /^(text|email|password|search|tel|url|number)$/.test(node.type));
        if (textField) {
          layer.clipsContent = true;
          terminal = true;
        } else if (
          node instanceof HTMLInputElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLSelectElement
        ) {
          if (options.withoutPixels)
            layer.droppedEffect = 'Form control drawn by the system';
          else {
            layer.kind = 'image';
            layer.rasterReason = 'Form control imported as pixels';
          }
          terminal = true;
        }
        nextParent = add(layer, node);
        if (textField) {
          const field = node as HTMLInputElement | HTMLTextAreaElement;
          const value = field.value;
          const characters = value
            ? field instanceof HTMLInputElement && field.type === 'password'
              ? '\u2022'.repeat([...value].length)
              : value
            : field.placeholder;
          if (characters) {
            const style = value ? cs : getComputedStyle(field, '::placeholder');
            const left = px(cs.borderLeftWidth) + px(cs.paddingLeft);
            const top = px(cs.borderTopWidth) + px(cs.paddingTop);
            const width =
              layer.rect.width -
              left -
              px(cs.borderRightWidth) -
              px(cs.paddingRight);
            const height =
              layer.rect.height -
              top -
              px(cs.borderBottomWidth) -
              px(cs.paddingBottom);
            const line = px(style.lineHeight) || px(style.fontSize) * 1.2;
            // a single-line field centres its line in the space it has; a text area starts at the top
            const y =
              field instanceof HTMLInputElement
                ? layer.rect.y + top + (height - line) / 2
                : layer.rect.y + top;
            addTextLayer(
              field,
              style,
              nextParent,
              {
                x: layer.rect.x + left,
                y,
                width: Math.max(0, width),
                height:
                  field instanceof HTMLInputElement
                    ? line
                    : Math.max(0, height),
              },
              characters,
              textSourceId(field),
              // the field lays its one line out by its own alignment
              textAlignOf(cs),
            );
          }
        }
        if (options.rootKey && node === captureRoot) rootLayer = nextParent;
      }
      if (!terminal) {
        const clips = nextParent !== parent && layer.clipsContent;
        const clipped = clippedAxes(node, cs);
        if (clips && clipped.x !== clipped.y)
          openAxes.set(nextParent, clipped.x ? 'y' : 'x');
        // A picked element is cut to its own box, whatever its descendants hang from.
        const own =
          clips && !(options.rootKey && node === captureRoot)
            ? [nextParent]
            : [];
        const holdsFixed = boxed && containsFixed(node, cs);
        const holdsAbsolute = holdsFixed || (boxed && cs.position !== 'static');
        const childSpared = {
          flow: sparing,
          absolute: holdsAbsolute ? sparing : [...spared.absolute, ...own],
          fixed: holdsFixed ? sparing : [...spared.fixed, ...own],
        };
        const children = renderedChildren(node);
        for (let i = children.length - 1; i >= 0; i--)
          stack.push({
            node: children[i]!,
            parent: nextParent,
            depth: depth + 1,
            spared: childSpared,
          });
      }
    }
    // The page's own frame clips; an element capture has no frame around the element.
    settleClips(
      options.rootKey
        ? { x: [-Infinity, Infinity], y: [-Infinity, Infinity] }
        : { x: [0, innerWidth], y: [0, fullHeight] },
    );
    const alpha = (color: string): number => {
      const value = /(?:^rgba\([^)]*,|\/)\s*([\d.]+%?)\s*\)$/.exec(color)?.[1];
      if (value === undefined) return 1;
      return Number.parseFloat(value) / (value.endsWith('%') ? 100 : 1);
    };
    const transparent = (color: string) => alpha(color) === 0;
    // The canvas takes the root's background, and the body's when the root has none
    // (CSS Backgrounds 3 §2.11.2), also below a body shorter than the page.
    const rootStyle = getComputedStyle(root);
    const bodyColor =
      transparent(rootStyle.backgroundColor) &&
      rootStyle.backgroundImage === 'none' &&
      document.body
        ? getComputedStyle(document.body).backgroundColor
        : null;
    // The body's own layer paints its colour as well: a translucent one would count twice.
    const pageColor =
      bodyColor === null
        ? rootStyle.backgroundColor
        : alpha(bodyColor) === 1
          ? bodyColor
          : 'white';
    if (options.rootKey) {
      const box = captureRoot.getBoundingClientRect();
      const color = getComputedStyle(captureRoot).backgroundColor;
      return {
        ...layerPayload(),
        origin,
        rootLayer,
        width: box.width,
        height: Math.min(options.maxHeight, box.height),
        background: transparent(color) ? 'transparent' : color,
        truncated: box.height > options.maxHeight,
      };
    }
    return {
      ...layerPayload(),
      origin,
      rootLayer,
      width: innerWidth,
      height: Math.min(options.maxHeight, fullHeight),
      background: transparent(pageColor) ? 'white' : pageColor,
      truncated: fullHeight > options.maxHeight,
    };
  } finally {
    for (const [el, saved] of transforms) {
      if (saved.style === null) {
        // Flush lazy CSSOM attribute serialization before removing the temporary
        // transform override, or a later read can resurrect style="".
        el.getAttribute('style');
        el.removeAttribute('style');
      } else el.setAttribute('style', saved.style);
    }
    style.remove();
    pseudoNodes.forEach(({ node }) => node.remove());
    marked.forEach(({ el, previous }) => {
      if (previous === null) el.removeAttribute(attr);
      else el.setAttribute(attr, previous);
    });
  }
}
