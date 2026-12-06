import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ConstraintsSection } from '@/features/editor/ui/properties/sections/ConstraintsSection';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

/** Seed a container parent + one child; render the section for that child. */
async function renderChildInFrame(
  opts: {
    autoLayoutParent?: boolean;
    parentType?: 'frame' | 'group';
    componentSetParent?: boolean;
  } = {},
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness
      ids={['child']}
      component={ConstraintsSection}
    />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode(opts.parentType ?? 'frame', {
            transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
            ...(opts.componentSetParent && {
              componentSet: { defaultVariantId: 'child', variantAxes: [] },
              componentVariant: { coordinates: {} },
            }),
          }),
          id: 'parent',
        });
        if (opts.autoLayoutParent) {
          page.sceneGraph.updateComponent('parent', 'children', {
            flexLayout: DEFAULT_FLEX_LAYOUT,
          });
        }
        page.sceneGraph.addNode(
          {
            ...createNode(opts.componentSetParent ? 'frame' : 'rect', {
              transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
              ...(opts.componentSetParent && {
                componentVariant: { coordinates: {} },
              }),
            }),
            id: 'child',
          },
          'parent',
        );
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readConstraints = () =>
    page.sceneGraph.getNode('child')?.components.constraints;
  return { ...utils, readConstraints };
}

afterEach(() => cleanup());

describe('ConstraintsSection', () => {
  it('writes and undoes the right pin, then applies stretch through the Horizontal menu', async () => {
    const { user, doc, readConstraints } = await renderChildInFrame();
    const initial = readConstraints();
    doc.undo.stopCapturing();
    await user.click(screen.getByLabelText('Constrain right'));
    await waitFor(() => expect(readConstraints()?.horizontal).toBe('max'));
    act(() => doc.undo.undo());
    await waitFor(() => expect(readConstraints()).toEqual(initial));

    // Open the Horizontal select and choose "Left & right" (stretch).
    await user.click(screen.getByLabelText('Horizontal'));
    await user.click(await screen.findByText('Left & right'));
    await waitFor(() => expect(readConstraints()?.horizontal).toBe('stretch'));
  });

  it('is HIDDEN for a child of an auto-layout parent (mutual exclusivity)', async () => {
    await renderChildInFrame({ autoLayoutParent: true });
    // The whole section (its pin group) must not render.
    expect(screen.queryByLabelText('Constraints pin')).toBeNull();
    expect(screen.queryByLabelText('Horizontal')).toBeNull();
  });

  it('is HIDDEN for a child of a GROUP parent (a group scales its children, does not constrain them)', async () => {
    await renderChildInFrame({ parentType: 'group' });
    // Group's `constrainsChildren === false` → no Constraints section for its child.
    expect(screen.queryByLabelText('Constraints pin')).toBeNull();
    expect(screen.queryByLabelText('Horizontal')).toBeNull();
  });

  it('is hidden for a variant of an auto-fitting component set', async () => {
    await renderChildInFrame({ componentSetParent: true });
    expect(screen.queryByLabelText('Constraints pin')).toBeNull();
    expect(screen.queryByLabelText('Horizontal')).toBeNull();
  });

  it('shows "Mixed" when two children carry different constraints', async () => {
    const { user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['a', 'b']}
        component={ConstraintsSection}
      />,
      {
        setup: (doc) => {
          const page = doc.getPages()[0];
          attachSceneGraph(page.sceneGraph);
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
            }),
            id: 'parent',
          });
          page.sceneGraph.addNode(
            {
              ...createNode('rect', {
                transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
              }),
              id: 'a',
            },
            'parent',
          );
          page.sceneGraph.addNode(
            {
              ...createNode('rect', {
                transform: { x: 40, y: 40, width: 20, height: 20, rotation: 0 },
              }),
              id: 'b',
            },
            'parent',
          );
          page.sceneGraph.updateComponent('a', 'constraints', {
            horizontal: 'min',
            vertical: 'min',
          });
          page.sceneGraph.updateComponent('b', 'constraints', {
            horizontal: 'max',
            vertical: 'min',
          });
        },
      },
    );
    void user;
    // Horizontal is mixed across a/b → the select shows the "Mixed" option label.
    expect(screen.getByText('Mixed')).toBeTruthy();
  });
});
