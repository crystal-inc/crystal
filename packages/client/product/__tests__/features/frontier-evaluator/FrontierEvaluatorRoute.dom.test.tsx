import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';

const EditorScreen = vi.fn(() => <div>editor screen</div>);
const WorkspacePickerScreen = vi.fn(() => <div>workspace picker screen</div>);

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  EditorScreen.mockClear();
  WorkspacePickerScreen.mockClear();
});

describe('FrontierEvaluatorRoute', () => {
  it('renders only the development evaluator route with neutral fixture studies', async () => {
    window.history.replaceState({}, '', '/dev/frontier-evaluator');

    render(
      <ProductApp
        composition={{
          screens: {
            editor: EditorScreen,
            workspacePicker: WorkspacePickerScreen,
          },
        }}
      />,
    );

    expect(await screen.findByText('Study Cedar')).toBeTruthy();
    expect(
      screen.getByRole('main', { name: 'Frontier blinded evaluator' }),
    ).toBeTruthy();
    expect(screen.getByText('Study Lumen')).toBeTruthy();
    expect(EditorScreen).not.toHaveBeenCalled();
    expect(WorkspacePickerScreen).not.toHaveBeenCalled();
  });
});
