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

/**
 * Explicit browser entry. Importing or serializing this module has no DOM
 * effects. Lays out `main` (default: the document's first `<main>`) — one
 * exported page — against its own model.
 */
export function installResponsiveHtmlPreview(
  model: ResponsiveDocument,
  main: HTMLElement | null = document.querySelector('main'),
): void {
  if (!main) return;
  if (model.roots.length !== 1) {
    main.style.width = `${model.width}px`;
    main.style.height = `${model.height}px`;
    main.style.overflow = 'hidden';
    return;
  }
  const elements = new Map<string, HTMLElement>();
  for (const element of main.querySelectorAll<HTMLElement>(
    '[data-crystal-key]',
  ))
    elements.set(element.dataset.crystalKey!, element);
  const geometry = createResponsiveGeometry(model);
  // Finite lookup owned by this page, valid for its immutable serialized model.
  const residual = new Map(
    model.nodes.map((node) => [
      node.key,
      concatAffine(node.affine, invertAffine(affine(node.source))),
    ]),
  );
  const measureHost = document.createElement('div');
  measureHost.style.cssText =
    'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;contain:layout style;';
  document.body.append(measureHost);
  const textSources = new Map<string, HTMLElement>();
  for (const node of model.nodes) {
    if (!node.text) continue;
    const element = elements.get(node.key);
    const text = element?.querySelector<HTMLElement>('.crystal-text');
    if (text) textSources.set(node.key, text);
  }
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
    const width = main.clientWidth;
    for (let pass = 0; pass < 16; pass++) {
      const changed = resolveResponsiveLayoutPass(
        model,
        geometry,
        width,
        measure,
      );
      apply();
      if (!changed) break;
    }
  };
  let pending = false;
  const schedule = (): void => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      layout();
    });
  };
  const observer =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(schedule)
      : undefined;
  observer?.observe(main);
  window.addEventListener('resize', schedule);
  document.fonts?.ready.then(schedule);
  document.fonts?.addEventListener('loadingdone', schedule);
  window.addEventListener(
    'pagehide',
    (event) => {
      if (event.persisted) return;
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      document.fonts?.removeEventListener('loadingdone', schedule);
      measureHost.remove();
    },
    { once: true },
  );
  layout();
}
