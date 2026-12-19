import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget, LocalScene } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';

afterEach(() => {
  cleanup();
  setCurrentLocalScene(null);
  useSelectionStore.getState().clearSelection();
  useToolStore.setState(useToolStore.getInitialState());
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it.each([
  { case: 'a Desktop preset frame', name: 'Desktop', width: 1440, height: 900 },
  {
    case: 'a Desktop preset frame with a child',
    name: 'Desktop',
    width: 1440,
    height: 900,
    withChild: true,
  },
  {
    case: 'an iPhone 16 preset frame',
    name: 'iPhone 16',
    width: 393,
    height: 852,
  },
  {
    case: 'a MacBook Pro 14" preset frame',
    name: 'MacBook Pro 14"',
    width: 1512,
    height: 982,
  },
  { case: 'a drawn frame', name: 'Manual', width: 1440, height: 900 },
  {
    case: 'a drawn frame with a child',
    name: 'Manual',
    width: 1440,
    height: 900,
    withChild: true,
  },
])(
  'keeps W and H independent when adding auto layout to $case',
  async ({ name, width, height, withChild }) => {
    const { user, doc } = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        setCurrentLocalScene(new LocalScene(graph));
        if (name === 'Manual') {
          const node = createNode('frame', {
            transform: { x: 50, y: 80, width, height, rotation: 0 },
          });
          graph.addNode(node);
          useSelectionStore.getState().setSelection([nodeSceneTarget(node.id)]);
        } else useToolStore.getState().setSubTool('frame', 'frame');
      },
    });
    if (name !== 'Manual') {
      if (name === 'iPhone 16')
        await user.click(screen.getByRole('button', { name: 'Phone' }));
      await user.click(
        screen.getByRole('button', { name: `${name} ${width} × ${height}` }),
      );
    }
    const graph = doc.getPages()[0]!.sceneGraph;
    const [id] = graph.getAllNodes().keys();
    const frame = () => graph.getNode(id!)!.components;
    expect(frame().transform).toMatchObject({ width, height });
    if (withChild) {
      act(() => {
        graph.addNode(
          createNode('rect', {
            transform: { x: 24, y: 16, width: 96, height: 32, rotation: 0 },
          }),
          id!,
        );
      });
    }
    await user.click(
      await screen.findByRole('button', { name: 'Horizontal layout' }),
    );
    const sizing = () => frame().children?.flexLayout?.sizing;
    await waitFor(() =>
      expect(sizing()).toEqual({ horizontal: 'fixed', vertical: 'fixed' }),
    );
    expect(frame().transform).toMatchObject({ width, height });
    if (withChild) {
      expect(frame().children?.flexLayout?.padding).toEqual({
        top: 16,
        bottom: 16,
        left: 24,
        right: 24,
      });
    }
    for (const axis of ['Width', 'Height']) {
      await user.click(screen.getByLabelText(`${axis} sizing`));
      await user.click(await screen.findByRole('option', { name: 'Hug' }));
    }
    await waitFor(() =>
      expect(sizing()).toEqual({ horizontal: 'hug', vertical: 'hug' }),
    );
    if (withChild)
      expect(frame().transform).toMatchObject({ width: 144, height: 64 });
    const setDimension = async (label: string, value: number) => {
      const input = screen.getByLabelText<HTMLInputElement>(label);
      await user.click(input);
      await act(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      await user.clear(input);
      await user.type(input, `${value}{Enter}`);
    };
    await setDimension('Width', width - 20);
    await waitFor(() =>
      expect(sizing()).toEqual({ horizontal: 'fixed', vertical: 'hug' }),
    );
    await setDimension('Height', height - 10);
    await waitFor(() =>
      expect(sizing()).toEqual({ horizontal: 'fixed', vertical: 'fixed' }),
    );
    expect(frame().transform).toMatchObject({
      width: width - 20,
      height: height - 10,
    });
  },
);
