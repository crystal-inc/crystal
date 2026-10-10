import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { bindingTargetKey } from '@repo/engine/tokens';
import type { Paint } from '@repo/paint';
import type { EyedropperSession } from '@repo/renderer';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet, getTestToken } from '../../../_tokenTestUtils';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import { publishCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { ColorInput } from '@/features/editor/ui/properties/inputs/ColorInput';
import { FULL_PAINT_PICKER } from '@/features/editor/ui/values/color/EditorColorPickerPopover';

const gradient = {
  type: 'linear-gradient',
  angle: 30,
  stops: [
    { id: 'start', position: 0, color: { r: 1, g: 0, b: 0, a: 0.4 } },
    { id: 'end', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
  ],
} as const satisfies Paint;
const sampled = { r: 0, g: 1, b: 0, a: 1 };
const target = {
  kind: 'fill',
  fillKey: 'gradient-fill',
  field: 'paint',
} as const;

async function mountField() {
  const onChange = vi.fn();
  const result = await renderWithDoc(
    <ColorInput
      paint={gradient}
      opacity={0.6}
      onPaintChange={onChange}
      nodeId='destination'
      target={target}
      capabilities={FULL_PAINT_PICKER}
    />,
    {
      setup: (doc) => {
        const page = attachLiveTestScene(doc);
        const destination = createNode('rect', {
          fills: {
            fills: [
              {
                referenceId: 'gradient-fill',
                paint: gradient,
                opacity: 0.6,
                visible: true,
              },
            ],
          },
        });
        destination.id = 'destination';
        page.sceneGraph.addNode(destination);
        const source = createNode('rect', {
          fills: {
            fills: [
              {
                referenceId: 'source-fill',
                paint: { type: 'solid', color: sampled },
                opacity: 1,
                visible: true,
              },
            ],
          },
          valueSources: {
            sources: {
              'fill:source-fill:paint': {
                source: '{brand.green}',
                modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
              },
            },
          },
        });
        source.id = 'source';
        page.sceneGraph.addNode(source);
        addTestSet(doc.tokenStore, {
          id: 'brand',
          name: 'Brand',
          tokens: {
            'brand.green': {
              name: 'brand.green',
              type: 'color',
              value: { type: 'color', source: '#00ff00' },
            },
          },
        });
      },
    },
  );
  let session!: EyedropperSession;
  publishCurrentCanvasEngine({
    id: 'sample-picker',
    beginReset: async () => {},
    endReset: () => {},
    resync: () => {},
    settleApplied: async () => true,
    eyedropper: {
      start: (next) => {
        session = next;
        return () => next.onCancel();
      },
      cancel: () => session?.onCancel(),
    },
  });
  await result.user.click(screen.getByRole('button', { name: 'Edit color' }));
  await result.user.click(screen.getByRole('button', { name: 'Eyedropper' }));
  return {
    ...result,
    onChange,
    pick: (createToken: boolean) =>
      act(() =>
        session.onPick(sampled, {
          color: sampled,
          clientX: 10,
          clientY: 10,
          shiftKey: true,
          createToken,
          sourceTarget: { kind: 'node', nodeId: 'source' },
        }),
      ),
  };
}

afterEach(() => {
  cleanup();
  publishCurrentCanvasEngine(null);
  clearLiveTestScene();
});

it('Shift sampling binds only the selected gradient stop and copies the source modifier', async () => {
  const { doc, onChange, pick } = await mountField();
  pick(false);
  await awaitWorkspaceActionsIdle(doc);
  const node = doc.getPages()[0]!.sceneGraph.getNode('destination')!;
  const paint = node.components.fills!.fills[0]!.paint;
  expect(paint).toEqual({
    ...gradient,
    stops: [
      { ...gradient.stops[0], color: { ...sampled, a: 0.5 } },
      gradient.stops[1],
    ],
  });
  expect(
    node.components.valueSources!.sources[
      bindingTargetKey({ ...target, stopId: 'start' })
    ],
  ).toEqual({
    source: '{brand.green}',
    modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'Color picker' })).toBeTruthy();
});

it('creates a token from the sampled pixel before applying it to the selected stop', async () => {
  const { doc, user, onChange, pick } = await mountField();
  pick(true);
  const editor = await screen.findByRole('dialog', { name: 'New Token' });
  expect(
    doc.getPages()[0]!.sceneGraph.getNode('destination')!.components.fills!
      .fills[0]!.paint,
  ).toEqual(gradient);
  expect(onChange).not.toHaveBeenCalled();
  await user.type(within(editor).getByLabelText('Name'), 'brand.sampled');
  await user.click(within(editor).getByRole('button', { name: 'Create' }));
  await waitFor(() =>
    expect(
      getTestToken(doc.tokenStore, 'brand', 'brand.sampled')?.value,
    ).toEqual({ type: 'color', source: '#00ff00ff' }),
  );
  await awaitWorkspaceActionsIdle(doc);
  const paint = doc.getPages()[0]!.sceneGraph.getNode('destination')!.components
    .fills!.fills[0]!.paint;
  expect(paint).toEqual({
    ...gradient,
    stops: [{ ...gradient.stops[0], color: sampled }, gradient.stops[1]],
  });
});
