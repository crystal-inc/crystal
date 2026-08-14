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
  it('renders "Mixed" placeholder on X when two rects have different X', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 10, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'b',
    });

    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyPanelSelectionHarness
          ids={['a', 'b']}
          component={TransformInputs}
        />
      </WorkspaceDocProvider>,
    );

    const xInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(xInput.value).toBe('');
    expect(xInput.placeholder).toBe('Mixed');
  });

  it('renders common value without "Mixed" when two rects share the same X', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `t-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0];
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 99, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 99, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'b',
    });

    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyPanelSelectionHarness
          ids={['a', 'b']}
          component={TransformInputs}
        />
      </WorkspaceDocProvider>,
    );

    const xInput = screen.getByLabelText('X') as HTMLInputElement;
    expect(xInput.value).toBe('99');
    expect(xInput.placeholder).toBe('');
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
  it.each([
    {
      name: 'horizontal line',
      type: 'line' as const,
      start: { x: 10.25, y: 20.75 },
      end: { x: 110.25, y: 20.75 },
    },
    {
      name: 'vertical arrow',
      type: 'arrow' as const,
      start: { x: 40.6, y: 105.2 },
      end: { x: 40.6, y: 5.2 },
    },
    {
      name: 'diagonal line',
      type: 'line' as const,
      start: { x: 90.8, y: 80.3 },
      end: { x: 20.4, y: 10.6 },
    },
    {
      name: 'diagonal arrow',
      type: 'arrow' as const,
      start: { x: 15.2, y: 95.7 },
      end: { x: 75.9, y: 25.4 },
    },
  ])(
    'renders whole-number endpoint X/Y for a $name',
    async ({ type, start, end }) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `t-${crypto.randomUUID()}`,
      });
      const page = doc.getPages()[0];
      attachSceneGraph(page.sceneGraph);
      const geometry = canonicalLinearSegment(start, end);
      const node = {
        ...createNode(type, {
          transform: geometry.transform,
          points: { points: geometry.points },
        }),
        id: 'linear',
      };
      page.sceneGraph.addNode(node);

      render(
        <WorkspaceDocProvider value={doc}>
          <PropertyPanelSelectionHarness
            ids={[node.id]}
            component={TransformInputs}
          />
        </WorkspaceDocProvider>,
      );

      expect((screen.getByLabelText('X') as HTMLInputElement).value).toBe(
        String(Math.round(Math.min(start.x, end.x))),
      );
      expect((screen.getByLabelText('Y') as HTMLInputElement).value).toBe(
        String(Math.round(Math.min(start.y, end.y))),
      );
      expect(
        (screen.getByLabelText('Rotation') as HTMLInputElement).value,
      ).toBe(String(Math.round(geometry.transform.rotation)));
    },
  );
});
