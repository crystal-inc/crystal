// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { IDENTITY_AFFINE } from '../../../src/geometry/affine';
import { installResponsiveHtmlPreview } from '../../../src/html-export/responsiveRuntime';
import { serializeNodesToHtml } from '../../../src/html-export';
import { createNode, createInstanceNode } from '../../../src/nodes/factory';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../../src/testing';
import { componentLayerId } from '../../../src/scene/componentIdentity';
import { uniformValue } from '@repo/shared';
import type {
  ResponsiveDocument,
  ResponsiveNode,
} from '../../../src/html-export/responsiveModel';

function node(
  key: string,
  children: string[],
  corners: number,
): ResponsiveNode {
  return {
    key,
    source: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    affine: IDENTITY_AFFINE,
    children,
    constraints: { horizontal: 'min', vertical: 'min' },
    constrainsChildren: true,
    paint: {
      primitive: 'rect',
      corners: {
        topLeft: corners,
        topRight: corners,
        bottomRight: corners,
        bottomLeft: corners,
      },
      borders: [],
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('responsive HTML preview runtime', () => {
  it('publishes the drawn radius as --crystal-radius and never inline on the body', () => {
    document.body.innerHTML =
      '<main><div class="crystal-node" data-crystal-key="root"><div class="crystal-body"><div class="crystal-children">' +
      '<div class="crystal-node" data-crystal-key="card"><div class="crystal-body"><div class="crystal-paint"></div><div class="crystal-children"></div></div></div>' +
      '</div></div></div></main>';
    const model: ResponsiveDocument = {
      roots: ['root'],
      width: 100,
      height: 100,
      nodes: [node('root', ['card'], 0), node('card', [], 12)],
    };
    installResponsiveHtmlPreview(model);
    const outer = document.querySelector<HTMLElement>(
      '[data-crystal-key="card"]',
    )!;
    const body = outer.querySelector<HTMLElement>('.crystal-body')!;
    const paint = outer.querySelector<HTMLElement>('.crystal-paint')!;
    const children = outer.querySelector<HTMLElement>('.crystal-children')!;
    expect(outer.style.getPropertyValue('--crystal-radius')).toBe(
      '12px 12px 12px 12px',
    );
    expect(outer.style.borderRadius).toBe('');
    expect(body.getAttribute('style')).toBeNull();
    expect(children.style.borderRadius).toBe('');
    expect(paint.style.borderRadius).toBe('12px 12px 12px 12px');
  });

  it('binds the serialized split markup by key and drives its look radius', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
    });
    graph.addNode(root);
    const card = createNode('rect', {
      transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    graph.addNode(card, root.id);
    const result = serializeNodesToHtml(graph, [root.id], {
      layout: 'responsive',
    });
    if (!result.ok) throw new Error(result.error.kind);
    const exported = new DOMParser().parseFromString(result.html, 'text/html');
    document.body.append(exported.querySelector('main')!);
    installResponsiveHtmlPreview(
      JSON.parse(exported.getElementById('crystal-layout')!.textContent!),
    );
    const outer = document.querySelector<HTMLElement>(
      `[data-crystal-key="${card.id}"]`,
    )!;
    expect(outer.style.getPropertyValue('--crystal-radius')).toBe(
      '12px 12px 12px 12px',
    );
    expect(
      outer.querySelector('.crystal-body')!.getAttribute('style'),
    ).toBeNull();
  });
});

describe('look stylesheet selectors', () => {
  it('match their keyed nodes, including escaped virtual occurrence keys', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        componentVariant: { coordinates: {} },
        appearance: { opacity: 0.8 },
      }),
      id: 'variant',
    };
    const label = createNode('rect', {
      componentLayer: { id: componentLayerId('label-layer') },
      appearance: { opacity: 0.5 },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    const root = createNode('frame');
    graph.addNode(root);
    for (const x of [0, 120])
      graph.addNode(
        createInstanceNode({
          transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
          componentSetId: set.id,
          variantId: variant.id,
        }),
        root.id,
      );
    const result = serializeNodesToHtml(graph, [root.id], {
      scene: { pageId: 'page', components: createTestComponentIndex(graph) },
    });
    if (!result.ok) throw new Error(result.error.kind);
    const exported = new DOMParser().parseFromString(result.html, 'text/html');
    const sheet = exported.querySelector('style[data-crystal-look]')!
      .textContent!;
    const selectors = [...sheet.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(
      (match) => match[1]!,
    );
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors)
      expect(exported.querySelectorAll(selector)).toHaveLength(1);
  });
});
