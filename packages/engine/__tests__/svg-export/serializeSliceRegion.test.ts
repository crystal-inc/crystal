import { solidFill, hexToRgba, type Fill } from '@repo/paint';
import { describe, expect, it } from 'vitest';
import { uniformValue } from '@repo/shared';
import { createInstanceNode, createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { readPlainText } from '../../src/nodes/text/plainText';
import type { BaseNode } from '../../src/nodes/types';
import { componentLayerId } from '../../src/scene/componentIdentity';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '../../src/testing';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';

const red: Fill = {
  paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
};
const blue: Fill = {
  paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
  opacity: 1,
  visible: true,
};

describe('serializeNodeToSvg — Slice region', () => {
  it('uses the Slice box as the exact crop while composing independent scene roots', () => {
    const graph = createStandaloneSceneGraph();
    const behind = {
      ...createNode('rect', {
        transform: { x: 5, y: 10, width: 30, height: 20, rotation: 0 },
        fills: { fills: [red] },
      }),
      id: 'behind',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 10, y: 20, width: 40, height: 30, rotation: 0 },
      }),
      id: 'slice',
    };
    const above = {
      ...createNode('rect', {
        transform: { x: 20, y: 30, width: 50, height: 20, rotation: 0 },
        fills: { fills: [red] },
      }),
      id: 'above',
    };
    graph.addNode(behind);
    graph.addNode(slice);
    graph.addNode(above);

    const { svg, report } = serializeNodeToSvg(graph, slice.id);

    expect(svg).toContain('width="40" height="30" viewBox="0 0 40 30"');
    expect(svg).toContain(
      '<clipPath id="slice-crop0"><rect x="0" y="0" width="40" height="30"/></clipPath>',
    );
    expect(svg).toContain('transform="matrix(1 0 0 1 -10 -20)"');
    expect(svg).toContain('transform="matrix(1 0 0 1 5 10)"');
    expect(svg).toContain('transform="matrix(1 0 0 1 20 30)"');
    expect(svg.indexOf('5 10')).toBeLessThan(svg.indexOf('20 30'));
    expect(svg).not.toContain('data-node-id="slice"');
    expect(report.outcomes).toEqual([
      { kind: 'vector', nodeId: behind.id },
      { kind: 'vector', nodeId: above.id },
    ]);
  });

  it('paints an instance as the active variant snapshot', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
        componentVariant: { coordinates: {} },
        fills: { fills: [blue] },
      }),
      id: 'variant',
    };
    const source = {
      ...createNode('rect', {
        transform: { x: 5, y: 6, width: 20, height: 10, rotation: 0 },
        componentLayer: { id: componentLayerId('art') },
        fills: { fills: [red] },
      }),
      id: 'source-art',
    };
    const instance = {
      ...createInstanceNode({
        transform: { x: 10, y: 20, width: 40, height: 40, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      id: 'instance',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(instance);
    graph.addNode(slice);

    const { svg } = serializeNodeToSvg(graph, slice.id, {
      scene: {
        pageId: 'page',
        components: createTestComponentIndex(graph),
      },
    });

    expect(svg.match(/fill="#ff0000"/g)).toHaveLength(2);
    expect(svg.match(/fill="#0000ff"/g)).toHaveLength(2);
    expect(svg).toContain('transform="matrix(1 0 0 1 10 20)"');
  });

  it('keeps physical node ids distinct from virtual occurrence identities', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
        appearance: { visible: false },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
        componentVariant: { coordinates: {} },
        fills: { fills: [blue] },
      }),
      id: 'variant',
    };
    const instance = {
      ...createInstanceNode({
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      id: 'root',
    };
    const physical = {
      ...createNode('rect', {
        transform: { x: 50, y: 0, width: 40, height: 40, rotation: 0 },
        fills: { fills: [red] },
      }),
      // This is the old delimiter encoding of occurrence 0 for `root`.
      id: 'root:0',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    graph.addNode(physical);
    graph.addNode(slice);

    const { svg } = serializeNodeToSvg(graph, slice.id, {
      scene: {
        pageId: 'page',
        components: createTestComponentIndex(graph),
      },
    });

    expect(svg.match(/fill="#0000ff"/g) ?? []).toHaveLength(1);
    expect(svg.match(/fill="#ff0000"/g) ?? []).toHaveLength(1);
  });

  it('positions each materialized instance text occurrence without sharing base geometry', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 500, y: 500, width: 120, height: 40, rotation: 0 },
        appearance: { visible: false },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 500, y: 500, width: 120, height: 40, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    };
    const labelId = componentLayerId('label');
    const label = {
      ...createNode('text', {
        transform: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
        componentLayer: { id: labelId },
      }),
      id: 'source-label',
    };
    label.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Base', marks: [] }] },
    ]);
    const occurrence = (id: string, x: number, text: string): BaseNode => {
      const instance = createInstanceNode({
        transform: { x, y: 0, width: 120, height: 40, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      });
      return {
        ...instance,
        id,
        components: {
          ...instance.components,
          instanceOverrides: {
            properties: [
              {
                layerPath: [labelId],
                property: { kind: 'text-field', field: 'content' },
                value: { kind: 'value', value: text },
              },
            ],
          },
        },
      };
    };
    const first = occurrence('first-instance', 0, 'Override A');
    const second = occurrence('second-instance', 120, 'Override B');
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 240, height: 40, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(slice);

    const occurrenceKeys: string[] = [];
    const { svg } = serializeNodeToSvg(graph, slice.id, {
      scene: {
        pageId: 'page',
        components: createTestComponentIndex(graph),
      },
      text: {
        getPositionedText(
          nodeId: string,
          effectiveOccurrence?: {
            readonly key: string;
            readonly node: BaseNode;
          },
        ) {
          const node = effectiveOccurrence?.node ?? graph.getNode(nodeId);
          if (!node?.components.text) return null;
          if (effectiveOccurrence) occurrenceKeys.push(effectiveOccurrence.key);
          return [
            {
              x: 0,
              baseline: 16,
              runs: [
                {
                  xOffset: 0,
                  text: readPlainText(node.components.text.doc),
                  fontFamily: 'Arial',
                  fontSize: 16,
                  fontWeight: 400,
                  fontStyle: 'normal' as const,
                  fills: [solidFill(hexToRgba('#000000'))],
                },
              ],
            },
          ];
        },
      },
    });

    expect(svg).toContain('>Override A</tspan>');
    expect(svg).toContain('>Override B</tspan>');
    expect(svg).not.toContain('>Base</tspan>');
    expect(new Set(occurrenceKeys).size).toBe(2);
  });

  it('reports missing context and failed instance resolution instead of silently claiming vector output', () => {
    const graph = createStandaloneSceneGraph();
    const instance = {
      ...createInstanceNode({
        transform: { x: 10, y: 20, width: 40, height: 40, rotation: 0 },
        componentSetId: 'missing-set',
        variantId: 'missing-variant',
      }),
      id: 'instance',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(instance);
    graph.addNode(slice);

    const { report: missingContextReport } = serializeNodeToSvg(
      graph,
      slice.id,
    );

    expect(missingContextReport.outcomes).toEqual([
      {
        kind: 'omitted',
        nodeId: instance.id,
        reason: {
          code: 'instance-not-vectorized',
          detail: 'component scene context is required for SVG region export',
        },
      },
    ]);

    const { report: unresolvedReport } = serializeNodeToSvg(graph, slice.id, {
      scene: {
        pageId: 'page',
        components: createTestComponentIndex(graph),
      },
    });
    expect(unresolvedReport.outcomes).toEqual([
      {
        kind: 'omitted',
        nodeId: instance.id,
        reason: {
          code: 'instance-not-vectorized',
          detail: 'instance source could not be resolved for SVG region export',
        },
      },
    ]);
  });

  it('reports an unresolved nested instance inside an otherwise resolved snapshot', () => {
    const graph = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        transform: { x: 200, y: 200, width: 40, height: 40, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 200, y: 200, width: 40, height: 40, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    };
    const nestedBase = createInstanceNode({
      transform: { x: 4, y: 6, width: 20, height: 10, rotation: 0 },
      componentSetId: 'missing-nested-set',
      variantId: 'missing-nested-variant',
    });
    const nested = {
      ...nestedBase,
      id: 'nested-instance-source',
      components: {
        ...nestedBase.components,
        componentLayer: { id: componentLayerId('nested') },
      },
    };
    const outer = {
      ...createInstanceNode({
        transform: { x: 10, y: 20, width: 40, height: 40, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      }),
      id: 'outer-instance',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(nested, variant.id);
    graph.addNode(outer);
    graph.addNode(slice);

    const { report } = serializeNodeToSvg(graph, slice.id, {
      scene: {
        pageId: 'page',
        components: createTestComponentIndex(graph),
      },
    });

    expect(report.outcomes).toContainEqual({
      kind: 'omitted',
      nodeId: nested.id,
      reason: {
        code: 'instance-not-vectorized',
        detail: 'instance source could not be resolved for SVG region export',
      },
    });
  });

  it('preserves nested transforms, effective visibility, clipping, opacity, blends, and supported effects', () => {
    const graph = createStandaloneSceneGraph();
    const parent = {
      ...createNode('frame', {
        transform: { x: 10, y: 12, width: 60, height: 50, rotation: 0 },
        appearance: { opacity: 0.5, blendMode: 'multiply' },
        children: { clipContent: true },
      }),
      id: 'parent',
    };
    const nested = {
      ...createNode('frame', {
        transform: { x: 4, y: 6, width: 40, height: 30, rotation: 15 },
      }),
      id: 'nested',
    };
    const artwork = {
      ...createNode('rect', {
        transform: { x: 3, y: 5, width: 20, height: 10, rotation: 25 },
        fills: { fills: [blue] },
        effects: {
          effects: [
            {
              type: 'dropShadow',
              visible: true,
              radius: 8,
              offset: { x: 12, y: 0 },
            },
          ],
        },
      }),
      id: 'artwork',
    };
    const hiddenParent = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        appearance: { visible: false },
      }),
      id: 'hidden-parent',
    };
    const concealed = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        fills: { fills: [red] },
      }),
      id: 'concealed',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 80, height: 70, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(parent);
    graph.addNode(nested, parent.id);
    graph.addNode(artwork, nested.id);
    graph.addNode(hiddenParent);
    graph.addNode(concealed, hiddenParent.id);
    graph.addNode(slice);

    const { svg, report } = serializeNodeToSvg(graph, slice.id);

    expect(svg).toContain('opacity="0.5"');
    expect(svg).toContain('style="mix-blend-mode:multiply"');
    expect(svg).toContain('clip-path="url(#clip');
    expect(svg).toContain('fill="#0000ff"');
    expect(svg).toContain('<feDropShadow');
    expect(svg).not.toContain('fill="#ff0000"');
    expect(report.outcomes.map((outcome) => outcome.nodeId)).toEqual([
      parent.id,
      nested.id,
      artwork.id,
    ]);
    expect(report.outcomes.every((outcome) => outcome.kind === 'vector')).toBe(
      true,
    );
  });

  it('clips frame descendants without clipping the frame own shadow', () => {
    const graph = createStandaloneSceneGraph();
    const frame = {
      ...createNode('frame', {
        transform: { x: 20, y: 20, width: 30, height: 30, rotation: 0 },
        fills: { fills: [red] },
        children: { clipContent: true },
        effects: {
          effects: [
            {
              type: 'dropShadow',
              visible: true,
              radius: 4,
              offset: { x: 8, y: 0 },
            },
          ],
        },
      }),
      id: 'shadowed-frame',
    };
    const child = {
      ...createNode('rect', {
        transform: { x: 25, y: 5, width: 20, height: 20, rotation: 0 },
        fills: { fills: [blue] },
      }),
      id: 'overflowing-child',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 80, height: 70, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    graph.addNode(slice);

    const { svg } = serializeNodeToSvg(graph, slice.id);

    expect(svg).not.toMatch(/<g [^>]*filter="[^"]+"[^>]*clip-path=/);
    expect(svg).toMatch(
      /<g [^>]*filter="[^"]+"[^>]*>.*<g clip-path="url\(#clip\d+\)">/,
    );
  });

  it('keeps transformed Slice dimensions while mapping document space into its local crop', () => {
    const graph = createStandaloneSceneGraph();
    const slice = {
      ...createNode('slice', {
        transform: { x: 10, y: 20, width: 40, height: 20, rotation: 90 },
      }),
      id: 'slice',
    };
    graph.addNode(slice);

    const { svg } = serializeNodeToSvg(graph, slice.id);

    expect(svg).toContain('width="40" height="20" viewBox="0 0 40 20"');
    expect(svg).toContain('transform="matrix(0 -1 1 0 -10 40)"');
  });

  it('emits a valid empty SVG without Slice artwork or guide-only degradation', () => {
    const graph = createStandaloneSceneGraph();
    const target = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 32, height: 24, rotation: 0 },
      }),
      id: 'target-slice',
    };
    const other = {
      ...createNode('slice', {
        transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
      }),
      id: 'other-slice',
    };
    graph.addNode(target);
    graph.addNode(other);

    const { svg, report } = serializeNodeToSvg(graph, target.id);

    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('viewBox="0 0 32 24"');
    expect(svg).not.toContain('<rect x="5"');
    expect(report.outcomes).toEqual([]);
  });

  it('keeps real SVG limitations in the report while omitting Slice guides silently', () => {
    const graph = createStandaloneSceneGraph();
    const frosted = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
        fills: { fills: [red] },
        effects: {
          effects: [
            {
              type: 'backgroundBlur',
              visible: true,
              radius: 12,
            },
          ],
        },
      }),
      id: 'frosted',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(frosted);
    graph.addNode(slice);

    const { report } = serializeNodeToSvg(graph, slice.id);

    expect(report.outcomes).toEqual([
      {
        kind: 'omitted',
        nodeId: frosted.id,
        reason: {
          code: 'backdrop-unsupported',
          detail: 'backgroundBlur has no SVG equivalent',
        },
      },
    ]);
  });

  it('serializes an outside source when its supported effect reaches the Slice', () => {
    const graph = createStandaloneSceneGraph();
    const source = {
      ...createNode('rect', {
        transform: { x: -120, y: 0, width: 20, height: 20, rotation: 0 },
        fills: { fills: [red] },
        effects: {
          effects: [
            {
              type: 'dropShadow',
              visible: true,
              radius: 4,
              offset: { x: 120, y: 0 },
            },
          ],
        },
      }),
      id: 'outside-source',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(source);
    graph.addNode(slice);

    const { svg, report } = serializeNodeToSvg(graph, slice.id);

    expect(svg).toContain('transform="matrix(1 0 0 1 -120 0)"');
    expect(svg).toContain('<feDropShadow dx="120"');
    expect(svg).toContain('filterUnits="userSpaceOnUse"');
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: source.id }]);
  });

  it('sizes a parent filter from transformed descendant artwork before the Slice crop', () => {
    const graph = createStandaloneSceneGraph();
    const parent = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        effects: {
          effects: [{ type: 'blur', visible: true, radius: 4 }],
        },
      }),
      id: 'filtered-parent',
    };
    const overflowingChild = {
      ...createNode('rect', {
        transform: { x: 100, y: 0, width: 20, height: 10, rotation: 0 },
        fills: { fills: [red] },
      }),
      id: 'overflowing-child',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 95, y: 0, width: 30, height: 20, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(parent);
    graph.addNode(overflowingChild, parent.id);
    graph.addNode(slice);

    const { svg } = serializeNodeToSvg(graph, slice.id);

    expect(svg).toContain(
      'filterUnits="userSpaceOnUse" x="-6" y="-6" width="132" height="22"',
    );
  });

  it('sizes a fixed-height text filter from positioned layout beyond its authored box', () => {
    const graph = createStandaloneSceneGraph();
    const text = {
      ...createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 10, rotation: 0 },
        effects: {
          effects: [{ type: 'blur', visible: true, radius: 4 }],
        },
      }),
      id: 'fixed-height-text',
    };
    if (!text.components.text) throw new Error('text component missing');
    text.components.text.autoResize = 'fixed';
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(text);
    graph.addNode(slice);
    const lines = [
      {
        x: 0,
        blockStart: 0,
        baseline: 15,
        height: 20,
        runs: [
          {
            xOffset: 0,
            text: 'first',
            fontFamily: 'Inter',
            fontSize: 16,
            fontWeight: 400,
            fontStyle: 'normal' as const,
            fills: [solidFill(hexToRgba('#000000'))],
          },
        ],
      },
      {
        x: 0,
        blockStart: 20,
        baseline: 35,
        height: 20,
        runs: [
          {
            xOffset: 0,
            text: 'second',
            fontFamily: 'Inter',
            fontSize: 16,
            fontWeight: 400,
            fontStyle: 'normal' as const,
            fills: [solidFill(hexToRgba('#000000'))],
          },
        ],
      },
    ];

    const { svg } = serializeNodeToSvg(graph, slice.id, {
      text: { getPositionedText: () => lines },
    });

    expect(svg).toContain(
      'filterUnits="userSpaceOnUse" x="-6" y="-6" width="112" height="52"',
    );
  });

  it('clips frame descendants to the rounded silhouette and reports squircle approximation once', () => {
    const graph = createStandaloneSceneGraph();
    const frame = {
      ...createNode('frame', {
        transform: { x: 10, y: 10, width: 40, height: 30, rotation: 0 },
        fills: { fills: [red] },
        cornerRadius: { cornerRadius: uniformValue(8) },
        cornerSmoothing: { cornerSmoothing: 0.6 },
        children: { clipContent: true },
      }),
      id: 'rounded-frame',
    };
    const child = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 30, rotation: 0 },
        fills: { fills: [blue] },
      }),
      id: 'rounded-child',
    };
    const slice = {
      ...createNode('slice', {
        transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
      }),
      id: 'slice',
    };
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    graph.addNode(slice);

    const { svg, report } = serializeNodeToSvg(graph, slice.id);

    expect(svg).toMatch(
      /<clipPath id="clip\d+"><rect x="0" y="0" width="40" height="30" rx="8" ry="8"\/><\/clipPath>/,
    );
    expect(report.outcomes).toEqual([
      {
        kind: 'approximated',
        nodeId: frame.id,
        reason: {
          code: 'squircle-approximated',
          detail: 'corner smoothing approximated as rounded corners',
        },
      },
      { kind: 'vector', nodeId: child.id },
    ]);
  });
});
