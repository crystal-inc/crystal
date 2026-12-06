import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { TransformInputs } from '@/features/editor/ui/properties/sections/TransformInputs';
import { createNode } from '@repo/engine/nodes';
import { canonicalLinearSegment } from '@repo/engine/geometry';

afterEach(() => cleanup());

// Smoke test for the Mixed-indicator plumbing chain:
//   section → PropertyInput → Input.Provider.mixed → "Mixed" placeholder.
// Renders TransformInputs directly to avoid the PropertiesPanel provider
// stack — TransformInputs is the load-bearing consumer of the prop.
//
// X label is a string in TransformInputs, so PropertyInput forwards it as
// the input's accessible name → `getByLabelText('X')` works idiomatically.
describe('TransformInputs — Mixed indicator', () => {
  it('updates the X input between mixed and common selections', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    for (const [id, x] of [
      ['a', 10],
      ['b', 50],
      ['c', 99],
      ['d', 99],
    ] as const) {
      page.sceneGraph.addNode({
        ...createNode('rect', {
          transform: { x, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id,
      });
    }

    const section = (ids: readonly string[]) => (
      <WorkspaceDocProvider value={doc}>
        <PropertyPanelSelectionHarness ids={ids} component={TransformInputs} />
      </WorkspaceDocProvider>
    );
    const { rerender } = render(section(['a', 'b']));
    const mixedInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(mixedInput.value).toBe('');
    expect(mixedInput.placeholder).toBe('Mixed');

    rerender(section(['c', 'd']));
    const commonInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(commonInput.value).toBe('99');
    expect(commonInput.placeholder).toBe('');
  });

  it('shows endpoint X values rather than raw linear transforms in mixed details', async () => {
    const user = userEvent.setup();
    const doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    const firstGeometry = canonicalLinearSegment(
      { x: 50.25, y: 40.75 },
      { x: 20.5, y: 10.25 },
    );
    const secondGeometry = canonicalLinearSegment(
      { x: 100.75, y: 120 },
      { x: 70.25, y: 40.5 },
    );
    const first = {
      ...createNode('line', {
        transform: firstGeometry.transform,
        points: { points: firstGeometry.points },
      }),
      id: 'first',
      name: 'First linear',
    };
    const second = {
      ...createNode('arrow', {
        transform: secondGeometry.transform,
        points: { points: secondGeometry.points },
      }),
      id: 'second',
      name: 'Second linear',
    };
    page.sceneGraph.addNode(first);
    page.sceneGraph.addNode(second);

    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyPanelSelectionHarness
          ids={[first.id, second.id]}
          component={TransformInputs}
        />
      </WorkspaceDocProvider>,
    );

    await user.click(screen.getByLabelText('X'));
    const firstItem = (await screen.findByText('First linear')).closest('li');
    const secondItem = screen.getByText('Second linear').closest('li');
    expect(firstItem?.textContent).toContain('21');
    expect(firstItem?.textContent).not.toContain(
      String(Math.round(firstGeometry.transform.x)),
    );
    expect(secondItem?.textContent).toContain('70');
    expect(secondItem?.textContent).not.toContain(
      String(Math.round(secondGeometry.transform.x)),
    );
  });

  it('shows raw local origins for rotated non-linear nodes in mixed details', async () => {
    const user = userEvent.setup();
    const doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: {
          x: 10,
          y: 20,
          width: 100,
          height: 20,
          rotation: 45,
        },
      }),
      id: 'alpha',
      name: 'Alpha',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: {
          x: 200,
          y: 150,
          width: 60,
          height: 30,
          rotation: -30,
        },
      }),
      id: 'beta',
      name: 'Beta',
    });

    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyPanelSelectionHarness
          ids={['alpha', 'beta']}
          component={TransformInputs}
        />
      </WorkspaceDocProvider>,
    );

    await user.click(screen.getByLabelText('X'));
    const alphaItem = (await screen.findByText('Alpha')).closest('li');
    const betaItem = screen.getByText('Beta').closest('li');
    expect(alphaItem?.textContent).toBe('Alpha10');
    expect(betaItem?.textContent).toBe('Beta200');

    await user.click(screen.getByLabelText('X'));
    await user.click(screen.getByLabelText('Y'));
    const alphaYItem = (await screen.findByText('Alpha')).closest('li');
    const betaYItem = screen.getByText('Beta').closest('li');
    expect(alphaYItem?.textContent).toBe('Alpha20');
    expect(betaYItem?.textContent).toBe('Beta150');
  });
});

describe('TransformInputs — linear position display', () => {
  it('updates whole-number endpoint X/Y and rotation across linear selections', async () => {
    const cases = [
      {
        id: 'horizontal-line',
        type: 'line',
        start: { x: 10.25, y: 20.75 },
        end: { x: 110.25, y: 20.75 },
        display: { x: '10', y: '21', rotation: '0' },
      },
      {
        id: 'vertical-arrow',
        type: 'arrow',
        start: { x: 40.6, y: 105.2 },
        end: { x: 40.6, y: 5.2 },
        display: { x: '41', y: '5', rotation: '-90' },
      },
      {
        id: 'diagonal-line',
        type: 'line',
        start: { x: 90.8, y: 80.3 },
        end: { x: 20.4, y: 10.6 },
        display: { x: '20', y: '11', rotation: '-135' },
      },
      {
        id: 'diagonal-arrow',
        type: 'arrow',
        start: { x: 15.2, y: 95.7 },
        end: { x: 75.9, y: 25.4 },
        display: { x: '15', y: '25', rotation: '-49' },
      },
    ] as const;
    const doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    for (const { id, type, start, end } of cases) {
      const geometry = canonicalLinearSegment(start, end);
      page.sceneGraph.addNode({
        ...createNode(type, {
          transform: geometry.transform,
          points: { points: geometry.points },
        }),
        id,
      });
    }

    const section = (id: string) => (
      <WorkspaceDocProvider value={doc}>
        <PropertyPanelSelectionHarness ids={[id]} component={TransformInputs} />
      </WorkspaceDocProvider>
    );
    const { rerender } = render(section(cases[0].id));
    for (const { id, display } of cases) {
      if (id !== cases[0].id) rerender(section(id));
      expect((screen.getByLabelText('X') as HTMLInputElement).value, id).toBe(
        display.x,
      );
      expect((screen.getByLabelText('Y') as HTMLInputElement).value, id).toBe(
        display.y,
      );
      expect(
        (screen.getByLabelText('Rotation') as HTMLInputElement).value,
        id,
      ).toBe(display.rotation);
    }
  });
});
