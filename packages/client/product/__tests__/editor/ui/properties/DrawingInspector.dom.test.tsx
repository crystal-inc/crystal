import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useDrawingStrokeStore } from '@/features/editor/core/stores/drawingStrokes';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';

afterEach(() => {
  cleanup();
  useToolStore.setState(useToolStore.getInitialState());
  useDrawingStrokeStore.getState().reset();
});

it('edits the pen before the first vertex and keeps pencil settings independent', async () => {
  useToolStore.getState().setSubTool('pen', 'pen');
  const { user } = await renderWithDoc(<PrimaryPropertiesPanel />);
  const color = screen.getByLabelText(
    'Hex color: Drawing stroke color',
  ) as HTMLInputElement;
  const weight = screen.getByLabelText(
    'Drawing stroke width',
  ) as HTMLInputElement;
  await user.clear(color);
  await user.type(color, '7357EA{Enter}');
  await user.click(weight);
  await act(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await user.clear(weight);
  await user.type(weight, '6{Enter}');
  expect(color.value).toBe('#7357EA');
  expect(weight.value).toBe('6');
  act(() => useToolStore.getState().setSubTool('pen', 'pencil'));
  expect(
    screen.getByLabelText<HTMLInputElement>('Drawing stroke width').value,
  ).toBe('3');
  act(() => useToolStore.getState().setSubTool('pen', 'pen'));
  expect(
    screen.getByLabelText<HTMLInputElement>('Drawing stroke width').value,
  ).toBe('6');
  expect(
    screen.getByLabelText<HTMLInputElement>('Hex color: Drawing stroke color')
      .value,
  ).toBe('#7357EA');
});

it('folds the colour alpha into one stroke opacity when the opacity is typed', async () => {
  useToolStore.getState().setSubTool('pen', 'pen');
  useDrawingStrokeStore
    .getState()
    .update('pen', { color: { r: 1, g: 0, b: 0, a: 0.5 }, opacity: 1 });
  const { user } = await renderWithDoc(<PrimaryPropertiesPanel />);
  const opacity = screen.getByLabelText(
    'Drawing stroke opacity',
  ) as HTMLInputElement;
  expect(opacity.value).toBe('50');
  await user.click(opacity);
  await act(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await user.clear(opacity);
  await user.type(opacity, '40{Enter}');
  expect(useDrawingStrokeStore.getState().properties.pen).toMatchObject({
    color: { r: 1, g: 0, b: 0, a: 1 },
    opacity: 0.4,
  });
});
