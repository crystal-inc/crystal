import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorLoadingSkeleton } from '@/features/editor/templates/primary/EditorLoadingSkeleton';

afterEach(cleanup);

describe('EditorLoadingSkeleton', () => {
  it('announces that the editor is loading', () => {
    render(<EditorLoadingSkeleton />);

    expect(
      screen.getByRole('status', { name: 'Loading editor' }),
    ).not.toBeNull();
  });

  it.each(['titlebar', 'canvas', 'toolbar', 'inspector'])(
    'renders the %s loading region',
    (region) => {
      const { container } = render(<EditorLoadingSkeleton />);

      expect(
        container.querySelector(`[data-editor-loading-region="${region}"]`),
      ).not.toBeNull();
    },
  );
});
