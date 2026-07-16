/**
 * Wiring guard: the `radialShape` inspector section is registered for polygon
 * and star (single-selection via `ELEMENT_SECTIONS`, multi-selection via
 * `getMultiSelectionSections`) and NOT for unrelated types.
 */
import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { ELEMENT_SECTIONS } from '@/features/editor/core/constants/elementSections';
import { getMultiSelectionSections } from '@/features/editor/core/utils/getMultiSelectionSections';

const hasRadial = (types: readonly { type: string }[]) =>
  types.some((s) => s.type === 'radialShape');

describe('radialShape section registry', () => {
  it('polygon and star carry the radialShape section', () => {
    expect(hasRadial(ELEMENT_SECTIONS.polygon)).toBe(true);
    expect(hasRadial(ELEMENT_SECTIONS.star)).toBe(true);
  });

  it('rect / ellipse do NOT carry the radialShape section', () => {
    expect(hasRadial(ELEMENT_SECTIONS.rect)).toBe(false);
    expect(hasRadial(ELEMENT_SECTIONS.ellipse)).toBe(false);
  });

  it('a polygon+star multi-selection still shows the radialShape section', () => {
    const graph = createStandaloneSceneGraph();
    const poly = createNode('polygon');
    const st = createNode('star');
    graph.addNode(poly);
    graph.addNode(st);
    const sections = getMultiSelectionSections(graph, [poly.id, st.id]);
    expect(hasRadial(sections)).toBe(true);
  });

  it('a polygon+rect multi-selection hides the radialShape section', () => {
    const graph = createStandaloneSceneGraph();
    const poly = createNode('polygon');
    const rect = createNode('rect');
    graph.addNode(poly);
    graph.addNode(rect);
    const sections = getMultiSelectionSections(graph, [poly.id, rect.id]);
    expect(hasRadial(sections)).toBe(false);
  });
});
