import {
  concatAffine,
  invertAffine,
  transformAffine,
  type Affine2D,
} from '../geometry/affine';
import { borderRegion, drawnCornerRadii } from '../geometry/borderGeometry';
import { roundedRectPathD, subPathsToPathD } from '../svg-export/emitPath';
import {
  createResponsiveGeometry,
  resolveResponsiveLayoutPass,
  type ResponsiveTextMetrics,
} from './responsiveLayout';
import type { ResponsiveDocument, ResponsiveNode } from './responsiveModel';
import type { FlexGeometry } from '../layout/flex/types';

function matrixCss(m: Affine2D): string {
  return `matrix(${m.a},${m.b},${m.c},${m.d},${m.tx},${m.ty})`;
}
function affine(geometry: FlexGeometry): Affine2D {
  return transformAffine({ ...geometry, rotation: geometry.rotation ?? 0 });
}

export interface ResponsivePreview {
  /** Rebind elements by key, rebuild solver state, re-solve now. */
  replaceModel(model: ResponsiveDocument): void;
  /** Re-read elements by key, re-measure and re-solve with the current model. */
  relayout(): void;
  /**
   * Adopts `next` without a solve when it differs from the current model
   * only in node paint (corners, borders) — nothing the solver reads.
   * Returns the keys whose paint changed, or null (and keeps the current
   * model) when anything else differs; the caller then replaces the model.
   */
  replacePaint(next: ResponsiveDocument): string[] | null;
  /**
   * Re-applies the paint of `keys` (sizes of their paint layers, radius)
   * from the geometry already solved: no measurement, no solve, no writes to
   * other nodes. For paint layers that were swapped while the model stayed
   * valid.
   */
  repaint(keys: Iterable<string>): void;
  /** Completed `layout()` calls. */
  readonly stats: { readonly layouts: number };
  dispose(): void;
}

/**
 * Lays out `main` — one exported page — against `model` and keeps it laid
 * out: on resize, font loads and `replaceModel`. Creating it is the only DOM
 * effect; `dispose` (or a non-persisted `pagehide`) removes every listener
 * and the measuring host.
 */
export function createResponsivePreview(
  win: Window,
  main: HTMLElement,
  model: ResponsiveDocument,
): ResponsivePreview {
  const document = win.document;
  const getComputedStyle = (element: Element) => win.getComputedStyle(element);
  const NodeFilter = { SHOW_TEXT: 4 } as const;
  const measureHost = document.createElement('div');
  measureHost.style.cssText =
    'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;contain:layout style;';
  // Solver state owned by this preview, rebuilt by `bind` from the model it
  // was handed and from `main`'s current keyed elements; dropped on dispose.
  let current = model;
  let staticSize = false;
  let elements = new Map<string, HTMLElement>();
  let geometry = createResponsiveGeometry(model);
  let residual = new Map<string, Affine2D>();
  let textSources = new Map<string, HTMLElement>();
  let layouts = 0;
  let disposed = false;

  const bindElements = (): void => {
    elements = new Map();
    for (const element of main.querySelectorAll<HTMLElement>(
      '[data-crystal-key]',
    ))
      elements.set(element.dataset.crystalKey!, element);
    textSources = new Map();
    for (const node of current.nodes) {
      if (!node.text) continue;
      const element = elements.get(node.key);
      const text = element?.querySelector<HTMLElement>('.crystal-text');
      if (text) textSources.set(node.key, text);
    }
  };
  const bind = (next: ResponsiveDocument): void => {
    current = next;
    staticSize = next.roots.length !== 1;
    if (staticSize) {
      main.style.width = `${next.width}px`;
      main.style.height = `${next.height}px`;
      main.style.overflow = 'hidden';
      return;
    }
    if (!measureHost.isConnected) document.body.append(measureHost);
    geometry = createResponsiveGeometry(next);
    residual = new Map(
      next.nodes.map((node) => [
        node.key,
        concatAffine(node.affine, invertAffine(affine(node.source))),
      ]),
    );
    bindElements();
  };
  const measure = (
    node: ResponsiveNode,
    current: FlexGeometry,
  ): ResponsiveTextMetrics | undefined => {
    const source = textSources.get(node.key);
    if (!source || !node.text) return;
    const clone = source.cloneNode(true) as HTMLElement;
    const unbounded =
      node.text.autoResize === 'auto-width' ||
      node.text.autoResize === 'auto-both';
    clone.style.position = 'relative';
    clone.style.inset = 'auto';
    clone.style.display = 'block';
    clone.style.width = unbounded ? 'max-content' : `${current.width}px`;
    clone.style.height = 'auto';
    clone.style.justifyContent = 'start';
    measureHost.append(clone);
    const box = clone.getBoundingClientRect();
    const paragraph = clone.querySelector<HTMLElement>('p');
    const first = paragraph?.getBoundingClientRect();
    let baselineOffset: number | undefined;
    if (paragraph) {
      const marker = document.createElement('span');
      marker.style.cssText =
        'display:inline-block;width:0;height:0;vertical-align:baseline;';
      paragraph.prepend(marker);
      baselineOffset = marker.getBoundingClientRect().top - box.top;
    }
    const firstRun = paragraph?.querySelector<HTMLElement>(
      'span:not([style*="inline-block"])',
    );
    const lineHeight = firstRun
      ? getComputedStyle(firstRun).lineHeight
      : undefined;
    let firstLineHeight =
      lineHeight && lineHeight !== 'normal'
        ? Number.parseFloat(lineHeight)
        : (first?.height ?? box.height);
    if (paragraph && (!lineHeight || lineHeight === 'normal')) {
      const firstLine = paragraph.cloneNode(true) as HTMLElement;
      firstLine.style.whiteSpace = 'pre';
      firstLine.style.width = 'max-content';
      firstLine.style.margin = '0';
      let ended = false;
      const walker = document.createTreeWalker(firstLine, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        const value = text.textContent ?? '';
        text.textContent = ended ? '' : value.split('\n')[0]!;
        if (value.includes('\n')) ended = true;
      }
      measureHost.append(firstLine);
      firstLineHeight = firstLine.getBoundingClientRect().height;
      firstLine.remove();
    }
    clone.remove();
    return {
      width: box.width,
      height: box.height,
      firstLineHeight,
      baselineOffset,
    };
  };
  const paint = (
    node: ResponsiveNode,
    element: HTMLElement,
    box: FlexGeometry,
  ): void => {
    if (!node.paint) return;
    const own = <ElementType extends Element>(
      selector: string,
    ): ElementType[] =>
      Array.from(element.querySelectorAll<ElementType>(selector)).filter(
        (candidate) => candidate.closest('[data-crystal-key]') === element,
      );
    const corners = drawnCornerRadii(box, node.paint.corners);
    const radius =
      node.paint.primitive === 'ellipse'
        ? '50%'
        : Object.values(corners)
            .map((value) => `${value}px`)
            .join(' ');
    // The look sheet reads the radius for the body, variant and clip region.
    element.style.setProperty('--crystal-radius', radius);
    for (const child of own<HTMLElement>('.crystal-paint'))
      child.style.borderRadius = radius;
    for (const svg of own<SVGSVGElement>('svg.crystal-paint')) {
      svg.setAttribute('width', String(box.width));
      svg.setAttribute('height', String(box.height));
      if (node.paint.primitive === 'scaled') {
        svg.setAttribute('preserveAspectRatio', 'none');
        for (const shape of svg.querySelectorAll('[stroke-width]'))
          shape.setAttribute('vector-effect', 'non-scaling-stroke');
        continue;
      }
      svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
      if (node.paint.primitive === 'ellipse') {
        for (const shape of svg.querySelectorAll('ellipse')) {
          shape.setAttribute('cx', String(box.width / 2));
          shape.setAttribute('cy', String(box.height / 2));
          shape.setAttribute('rx', String(box.width / 2));
          shape.setAttribute('ry', String(box.height / 2));
        }
      } else {
        for (const shape of svg.querySelectorAll('rect')) {
          shape.setAttribute('width', String(box.width));
          shape.setAttribute('height', String(box.height));
          shape.setAttribute('rx', String(corners.topLeft));
          shape.setAttribute('ry', String(corners.topLeft));
        }
        let border = 0;
        for (const shape of svg.querySelectorAll('path')) {
          if (shape.getAttribute('fill-rule') === 'evenodd') {
            const stroke = node.paint.borders[border++];
            if (stroke)
              shape.setAttribute(
                'd',
                subPathsToPathD(
                  borderRegion(
                    box,
                    node.paint.corners,
                    stroke.weight,
                    stroke.position,
                  ),
                ),
              );
          } else
            shape.setAttribute(
              'd',
              roundedRectPathD(box.width, box.height, node.paint.corners),
            );
        }
      }
    }
  };
  const apply = (): void => {
    const model = current;
    let height = model.height;
    for (const node of model.nodes) {
      const box = geometry.get(node.key)!;
      const element = elements.get(node.key);
      if (!element) continue;
      element.style.width = `${box.width}px`;
      element.style.height = `${box.height}px`;
      element.style.transform = matrixCss(
        concatAffine(residual.get(node.key)!, affine(box)),
      );
      paint(node, element, box);
      if (model.roots.includes(node.key))
        height = Math.max(
          model.roots.length === 1 ? 0 : height,
          box.y + box.height,
        );
    }
    main.style.height = `${Math.max(0, height)}px`;
  };
  const layout = (): void => {
    if (disposed || staticSize) return;
    const width = main.clientWidth;
    for (let pass = 0; pass < 16; pass++) {
      const changed = resolveResponsiveLayoutPass(
        current,
        geometry,
        width,
        measure,
      );
      apply();
      if (!changed) break;
    }
    layouts++;
  };
  let pending = false;
  const schedule = (): void => {
    if (pending || disposed) return;
    pending = true;
    win.requestAnimationFrame(() => {
      pending = false;
      layout();
    });
  };
  const Observer = (win as Window & { ResizeObserver?: typeof ResizeObserver })
    .ResizeObserver;
  const observer = Observer ? new Observer(schedule) : undefined;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    win.removeEventListener('resize', schedule);
    win.removeEventListener('pagehide', onPageHide);
    document.fonts?.removeEventListener('loadingdone', schedule);
    measureHost.remove();
  };
  const onPageHide = (event: PageTransitionEvent): void => {
    if (!event.persisted) dispose();
  };
  bind(model);
  if (!staticSize) {
    observer?.observe(main);
    win.addEventListener('resize', schedule);
    void document.fonts?.ready.then(schedule);
    document.fonts?.addEventListener('loadingdone', schedule);
    win.addEventListener('pagehide', onPageHide);
  }
  layout();
  return {
    replaceModel(next) {
      if (disposed) return;
      bind(next);
      layout();
    },
    relayout() {
      if (disposed || staticSize) return;
      bindElements();
      layout();
    },
    replacePaint(next) {
      if (disposed) return null;
      if (
        next.nodes.length !== current.nodes.length ||
        next.width !== current.width ||
        next.height !== current.height ||
        JSON.stringify(next.roots) !== JSON.stringify(current.roots)
      )
        return null;
      // Compared as JSON: both models come from the same serializer
      // (`captureResponsiveNode`) and `JSON.parse`, so equal nodes list
      // their keys in the same order. A model built another way could
      // compare unequal while equal and fall back to `replaceModel` — slower,
      // never wrong.
      const keys: string[] = [];
      for (let index = 0; index < next.nodes.length; index++) {
        const { paint: before, ...restBefore } = current.nodes[index]!;
        const { paint: after, ...restAfter } = next.nodes[index]!;
        if (JSON.stringify(restBefore) !== JSON.stringify(restAfter))
          return null;
        if (JSON.stringify(before) !== JSON.stringify(after))
          keys.push(restAfter.key);
      }
      current = next;
      return keys;
    },
    repaint(keys) {
      if (disposed || staticSize) return;
      bindElements();
      const byKey = new Map(current.nodes.map((node) => [node.key, node]));
      for (const key of new Set(keys)) {
        const node = byKey.get(key);
        const element = elements.get(key);
        const box = geometry.get(key);
        if (node && element && box) paint(node, element, box);
      }
    },
    get stats() {
      return { layouts };
    },
    dispose,
  };
}

/**
 * Explicit browser entry. Importing or serializing this module has no DOM
 * effects. Lays out `main` (default: the document's first `<main>`) — one
 * exported page — against its own model.
 */
export function installResponsiveHtmlPreview(
  model: ResponsiveDocument,
  main: HTMLElement | null = document.querySelector('main'),
): ResponsivePreview | null {
  if (!main) return null;
  return createResponsivePreview(window, main, model);
}
