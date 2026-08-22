import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';

const EditorScreen = vi.fn(() => <div>editor screen</div>);

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
  EditorScreen.mockClear();
});

describe('FrontierEvaluatorRoute', () => {
  it('renders only the development evaluator route with neutral fixture studies', async () => {
    window.history.replaceState({}, '', '/dev/frontier-evaluator');

    render(
      <ProductApp
        composition={{
          screens: {
            editor: EditorScreen,
          },
          // The route under test pre-empts the product entirely, so these are
          // never reached — they are here because the composition requires
          // them, not because this test exercises them.
          services: createLocalProductServices(),
        }}
      />,
    );

    expect(await screen.findByText('Study Cedar')).toBeTruthy();
    expect(
      screen.getByRole('main', { name: 'Frontier blinded evaluator' }),
    ).toBeTruthy();
    expect(screen.getByText('Study Lumen')).toBeTruthy();
    expect(EditorScreen).not.toHaveBeenCalled();
  });
});
