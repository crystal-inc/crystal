import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import {
  PropertyPanelSelectionHarness,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { renderWithDoc } from '../../../../_test-utils';
import { createTestNode } from '@repo/engine/testing';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createDefaultGeometryStages,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
} from '@repo/renderer/geometry-projection';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { LayoutChildInputs } from '@/features/editor/ui/properties/sections/LayoutChildInputs';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';

const environment: GeometryProjectionEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text) => ({ width: text.length * 10 }),
  }),
  resolveFontCoverageFallback: (runs) => [...runs],
  segmentGraphemes: (text) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left, right) => (left < right ? -1 : left > right ? 1 : 0),
  createStages: createDefaultGeometryStages,
};

function CurrentFlexControls({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  return (
    <>
      <TransformInputs selection={selection} />
      <LayoutChildInputs selection={selection} />
    </>
  );
}

afterEach(() => {
  cleanup();
  clearLiveTestScene();
});

describe('current Flex basic authoring', () => {
  it('authors Included stroke through the public panel and materializes its hard minimum', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['frame']}
        component={CurrentFlexControls}
      />,
      {
        setup: (workspace) => {
          const page = attachLiveTestScene(workspace);
          const frame = createTestNode('frame', {
            transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
            children: {
              clipContent: false,
              flexLayout: {
                mode: 'flex',
                direction: 'horizontal',
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                alignment: { horizontal: 'start', vertical: 'start' },
                distribution: { mode: 'packed', gap: 0 },
                wrap: false,
                counterAxis: { mode: 'auto' },
                stacking: 'last-on-top',
                padding: { top: 10, right: 40, bottom: 10, left: 40 },
                strokesIncludedInLayout: false,
              },
            },
            strokes: {
              strokes: [
                {
                  ...createDefaultStroke(),
                  position: 'inside',
                  weight: uniformValue(10),
                },
              ],
            },
          });
          frame.id = 'frame';
          page.sceneGraph.addNode(frame);
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    const included = screen.getByRole('checkbox', {
      name: 'Include inside stroke in layout',
    });

    expect((included as HTMLInputElement).checked).toBe(false);
    await user.click(included);

    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout
          ?.strokesIncludedInLayout,
      ).toBe(true);
      expect(graph.getNode('frame')?.components.transform.width).toBe(100);
    });

    const firstOnTop = screen.getByRole('checkbox', {
      name: 'First child on top',
    });
    expect((firstOnTop as HTMLInputElement).checked).toBe(false);
    await user.click(firstOnTop);
    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout?.stacking,
      ).toBe('first-on-top');
    });
    const stackingReload = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    expect(
      stackingReload.getNode('frame')?.components.children?.flexLayout
        ?.stacking,
    ).toBe('first-on-top');

    const padding = screen.getByLabelText('Padding shorthand');
    await user.clear(padding);
    await user.type(padding, '-10');
    await user.tab();
    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout?.padding,
      ).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    });
  });

  it('creates, changes physical sizing/direction with undo, and keeps canvas geometry after reload', async () => {
    const ids = ['frame', 'first', 'second'] as const;
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['frame']}
        component={CurrentFlexControls}
      />,
      {
        setup: (workspace) => {
          const page = attachLiveTestScene(workspace);
          const frame = createTestNode('frame', {
            transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
          });
          frame.id = 'frame';
          const first = createTestNode('rect', {
            transform: { x: 50, y: 50, width: 10, height: 12, rotation: 0 },
          });
          first.id = 'first';
          const second = createTestNode('rect', {
            transform: { x: 60, y: 50, width: 20, height: 14, rotation: 0 },
          });
          second.id = 'second';
          page.sceneGraph.addNode(frame);
          page.sceneGraph.addNode(first, frame.id);
          page.sceneGraph.addNode(second, frame.id);
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;

    await user.click(screen.getByRole('button', { name: 'Horizontal layout' }));
    await waitFor(() => {
      expect(graph.getNode('frame')?.components.children?.flexLayout).toEqual({
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 0, right: 20, bottom: 0, left: 20 },
        strokesIncludedInLayout: true,
      });
    });
    const gap = await screen.findByLabelText('Gap');
    await user.clear(gap);
    await user.type(gap, '8');
    await user.tab();
    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(8);
    });

    await user.click(screen.getByTitle(/Width sizing: Hug contents/i));
    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout?.sizing,
      ).toEqual({
        horizontal: 'fixed',
        vertical: 'hug',
      });
    });
    graph.updateComponent('first', 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'fill' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    graph.updateComponent('first', 'appearance', { visible: false });
    await user.click(screen.getByRole('checkbox', { name: 'Wrap' }));
    const rowGap = await screen.findByLabelText('Row gap');
    expect(
      graph.getNode('first')?.components.layoutChild?.sizing.vertical,
    ).toBe('fixed');
    graph.updateComponent('first', 'appearance', { visible: true });
    expect((rowGap as HTMLInputElement).value).toBe('');
    expect((rowGap as HTMLInputElement).placeholder).toBe('8');
    const linkedReload = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    expect(
      linkedReload.getNode('frame')?.components.children?.flexLayout,
    ).toMatchObject({
      wrap: true,
      counterAxis: { mode: 'auto' },
    });
    expect(
      linkedReload.getNode('frame')?.components.children?.flexLayout
        ?.counterAxis?.gap,
    ).toBeUndefined();
    await user.type(rowGap, '20');
    await user.tab();
    await user.click(
      screen.getByRole('combobox', { name: 'Row distribution' }),
    );
    await user.click(
      screen.getByRole('option', { name: 'Space between rows' }),
    );
    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout,
      ).toMatchObject({
        wrap: true,
        counterAxis: { mode: 'space-between', gap: 20 },
      });
    });
    const explicitReload = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    expect(
      explicitReload.getNode('frame')?.components.children?.flexLayout,
    ).toMatchObject({
      wrap: true,
      counterAxis: { mode: 'space-between', gap: 20 },
    });
    doc.undo.stopCapturing();
    const beforeDirection = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Vertical layout' }));
    await waitFor(() => {
      expect(
        graph.getNode('frame')?.components.children?.flexLayout,
      ).toMatchObject({
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        padding: { top: 0, right: 20, bottom: 0, left: 20 },
      });
      expect(
        graph.getNode('frame')?.components.children?.flexLayout?.wrap,
      ).toBe(false);
      expect(
        graph.getNode('frame')?.components.children?.flexLayout?.counterAxis
          ?.gap,
      ).toBeUndefined();
      expect(
        graph.getNode('frame')?.components.children?.flexLayout,
      ).toMatchObject({
        direction: 'vertical',
        distribution: { gap: 20 },
        wrap: false,
        counterAxis: { mode: 'auto' },
      });
    });
    expect(doc.undo.undoStackLength).toBe(beforeDirection + 1);
    await doc.undo.undoAsync();
    expect(
      graph.getNode('frame')?.components.children?.flexLayout?.direction,
    ).toBe('horizontal');
    await doc.undo.redoAsync();
    expect(
      graph.getNode('frame')?.components.children?.flexLayout?.direction,
    ).toBe('vertical');

    const initialPlan = projectSceneGeometry(graph, {
      environment,
      allowedNodeIds: ids,
      maxPasses: 8,
    });
    for (const patch of initialPlan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }
    const saved = encodeNativeSceneSnapshot(graph, ['frame']);
    const reloaded = decodeNativeSceneSnapshot(saved);

    expect(reloaded.getNode('frame')?.components.children?.flexLayout).toEqual(
      graph.getNode('frame')?.components.children?.flexLayout,
    );
    expect(reloaded.getNode('first')?.components.transform).toEqual(
      graph.getNode('first')?.components.transform,
    );
    expect(reloaded.getNode('second')?.components.transform).toEqual(
      graph.getNode('second')?.components.transform,
    );
    expect(
      projectSceneGeometry(reloaded, {
        environment,
        allowedNodeIds: ids,
        maxPasses: 8,
      }).patches,
    ).toEqual([]);
  });

  it('keeps public flow/absolute/flow geometry and position ownership coherent', async () => {
    const { doc, user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['child']}
        component={CurrentFlexControls}
      />,
      {
        setup: (workspace) => {
          const page = attachLiveTestScene(workspace);
          const frame = createTestNode('frame', {
            transform: { x: 0, y: 0, width: 80, height: 50, rotation: 0 },
            children: {
              clipContent: false,
              flexLayout: {
                mode: 'flex',
                direction: 'horizontal',
                sizing: { horizontal: 'hug', vertical: 'fixed' },
                alignment: { horizontal: 'start', vertical: 'start' },
                distribution: { mode: 'packed', gap: 10 },
                wrap: false,
                counterAxis: { mode: 'auto' },
                stacking: 'last-on-top',
                padding: { top: 10, right: 10, bottom: 10, left: 10 },
                strokesIncludedInLayout: true,
              },
            },
          });
          frame.id = 'frame';
          const child = createTestNode('rect', {
            transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
            layoutChild: {
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              participation: 'flow',
              bounds: { horizontal: {}, vertical: {} },
            },
          });
          child.id = 'child';
          const sibling = createTestNode('rect', {
            transform: { x: 40, y: 10, width: 30, height: 20, rotation: 0 },
            layoutChild: {
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              participation: 'flow',
              bounds: { horizontal: {}, vertical: {} },
            },
          });
          sibling.id = 'sibling';
          page.sceneGraph.addNode(frame);
          page.sceneGraph.addNode(child, frame.id);
          page.sceneGraph.addNode(sibling, frame.id);
        },
      },
    );

    expect((screen.getByLabelText('X') as HTMLInputElement).readOnly).toBe(
      true,
    );
    expect(screen.queryByLabelText('Token binding: X')).toBeNull();
    expect(screen.queryByLabelText('Token binding: Y')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Toggle constraints' }),
    ).toBeNull();

    const graph = doc.getPages()[0]!.sceneGraph;
    doc.undo.stopCapturing();
    const beforeAbsolute = doc.undo.undoStackLength;
    const flowBytes = JSON.stringify(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    await user.click(
      screen.getByRole('button', { name: 'Toggle absolute position' }),
    );

    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.participation,
      ).toBe('absolute');
      expect(graph.getNode('child')?.components.transform.x).toBe(10);
      expect(graph.getNode('sibling')?.components.transform.x).toBe(10);
      expect(graph.getNode('frame')?.components.transform.width).toBe(50);
      expect((screen.getByLabelText('X') as HTMLInputElement).readOnly).toBe(
        false,
      );
      expect(screen.getByLabelText('Token binding: X')).not.toBeNull();
      expect(screen.getByLabelText('Token binding: Y')).not.toBeNull();
      expect(
        screen.getByRole('button', { name: 'Toggle constraints' }),
      ).not.toBeNull();
    });
    expect(doc.undo.undoStackLength).toBe(beforeAbsolute + 1);
    const absoluteBytes = JSON.stringify(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    await doc.undo.undoAsync();
    expect(JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']))).toBe(
      flowBytes,
    );
    await doc.undo.redoAsync();
    expect(JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']))).toBe(
      absoluteBytes,
    );

    graph.reorderChildren('frame', ['sibling', 'child']);
    doc.undo.stopCapturing();
    const beforeFlow = doc.undo.undoStackLength;
    const reorderedAbsoluteBytes = JSON.stringify(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    await user.click(
      screen.getByRole('button', { name: 'Toggle absolute position' }),
    );

    await waitFor(() => {
      expect(
        graph.getNode('child')?.components.layoutChild?.participation,
      ).toBe('flow');
      expect(graph.getNode('sibling')?.components.transform.x).toBe(10);
      expect(graph.getNode('child')?.components.transform.x).toBe(50);
      expect(graph.getNode('frame')?.components.transform.width).toBe(80);
      expect((screen.getByLabelText('X') as HTMLInputElement).readOnly).toBe(
        true,
      );
      expect(screen.queryByLabelText('Token binding: X')).toBeNull();
      expect(screen.queryByLabelText('Token binding: Y')).toBeNull();
    });
    expect(doc.undo.undoStackLength).toBe(beforeFlow + 1);
    const returnedFlowBytes = JSON.stringify(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    await doc.undo.undoAsync();
    expect(JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']))).toBe(
      reorderedAbsoluteBytes,
    );
    await doc.undo.redoAsync();
    expect(JSON.stringify(encodeNativeSceneSnapshot(graph, ['frame']))).toBe(
      returnedFlowBytes,
    );
    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['frame']),
    );
    expect(JSON.stringify(encodeNativeSceneSnapshot(reloaded, ['frame']))).toBe(
      returnedFlowBytes,
    );
  });
});
