import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT_CONFIG,
  parentOwnedTransformFields,
} from '@repo/engine/layout';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import type { LayoutChildConfig, LayoutMode } from '@repo/engine/layout';

function fieldsFor(
  mode: LayoutMode,
  layoutChild: LayoutChildConfig,
): ReadonlySet<string> {
  const graph = createStandaloneSceneGraph();
  const parent = createTestNode('frame', {
    children: { layout: { ...DEFAULT_LAYOUT_CONFIG, mode } },
  });
  const child = createTestNode('rect', { layoutChild });
  graph.addNode(parent);
  graph.addNode(child, parent.id);
  return parentOwnedTransformFields(graph, child.id);
}

function childConfig(
  partial: Partial<LayoutChildConfig>,
): LayoutChildConfig {
  return {
    sizingAlongPrimary: 'fixed',
    sizingAlongCross: 'fixed',
    isAbsolute: false,
    ...partial,
  };
}

describe('parentOwnedTransformFields', () => {
  it.each([
    ['horizontal primary fill', 'horizontal', { sizingAlongPrimary: 'fill' }, ['width']],
    ['horizontal cross fill', 'horizontal', { sizingAlongCross: 'fill' }, ['height']],
    ['horizontal both fill', 'horizontal', { sizingAlongPrimary: 'fill', sizingAlongCross: 'fill' }, ['width', 'height']],
    ['vertical primary fill', 'vertical', { sizingAlongPrimary: 'fill' }, ['height']],
    ['vertical cross fill', 'vertical', { sizingAlongCross: 'fill' }, ['width']],
    ['vertical both fill', 'vertical', { sizingAlongPrimary: 'fill', sizingAlongCross: 'fill' }, ['width', 'height']],
    ['fixed axes', 'horizontal', {}, []],
  ] satisfies readonly [
    string,
    LayoutMode,
    Partial<LayoutChildConfig>,
    readonly string[],
  ][])('%s exposes only the physical size fields owned by fill', (
    _name,
    mode,
    partial,
    expected,
  ) => {
    expect(fieldsFor(mode, childConfig(partial))).toEqual(new Set(expected));
  });

  it('returns no fields without a parent auto-layout or child layout properties', () => {
    const graph = createStandaloneSceneGraph();
    const plainParent = createTestNode('frame');
    const autoLayoutParent = createTestNode('frame', {
      children: { layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    const childUnderPlainParent = createTestNode('rect', {
      layoutChild: childConfig({ sizingAlongPrimary: 'fill' }),
    });
    const childWithoutLayoutChild = createTestNode('rect');
    const rootWithLayoutChild = createTestNode('rect', {
      layoutChild: childConfig({ sizingAlongPrimary: 'fill' }),
    });
    graph.addNode(plainParent);
    graph.addNode(autoLayoutParent);
    graph.addNode(childUnderPlainParent, plainParent.id);
    graph.addNode(childWithoutLayoutChild, autoLayoutParent.id);
    graph.addNode(rootWithLayoutChild);

    expect([...parentOwnedTransformFields(graph, childUnderPlainParent.id)]).toEqual([]);
    expect([...parentOwnedTransformFields(graph, childWithoutLayoutChild.id)]).toEqual([]);
    expect([...parentOwnedTransformFields(graph, rootWithLayoutChild.id)]).toEqual([]);
    expect([...parentOwnedTransformFields(graph, 'missing')]).toEqual([]);
  });

  it.each([
    ['horizontal', 'horizontal', ['width', 'height']],
    ['vertical', 'vertical', ['width', 'height']],
  ] satisfies readonly [string, LayoutMode, readonly string[]][]) (
    'keeps the current size-only answer for absolute %s children',
    (_name, mode, expected) => {
      const fields = fieldsFor(
        mode,
        childConfig({
          sizingAlongPrimary: 'fill',
          sizingAlongCross: 'fill',
          isAbsolute: true,
        }),
      );

      expect(fields).toEqual(new Set(expected));
      expect(fields.has('x')).toBe(false);
      expect(fields.has('y')).toBe(false);
    },
  );
});
