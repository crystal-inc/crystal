import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { CanvasToaster, Toaster } from '../../src/feedback/Toaster';
import { LastingToast } from '../../src/feedback/LastingToast';
import { clearAllToasts, getToastsSnapshot } from '../../src/feedback/notify';

afterEach(() => {
  clearAllToasts();
  cleanup();
});

describe('<LastingToast>', () => {
  it('lasts while mounted, follows the canvas, and goes with it', async () => {
    const view = render(
      <>
        <Toaster />
        <LastingToast
          id='status'
          message='View only.'
          options={{ placement: 'canvas' }}
        />
      </>,
    );
    await waitFor(() =>
      expect(getToastsSnapshot().map((t) => [t.message, t.placement])).toEqual([
        ['View only.', 'app'],
      ]),
    );
    view.rerender(
      <>
        <Toaster />
        <CanvasToaster />
        <LastingToast
          id='status'
          message='View only.'
          options={{ placement: 'canvas' }}
        />
      </>,
    );
    await waitFor(() =>
      expect(getToastsSnapshot().map((t) => t.placement)).toEqual(['canvas']),
    );
    act(() =>
      view.rerender(
        <>
          <Toaster />
          <CanvasToaster />
        </>,
      ),
    );
    await waitFor(() => expect(getToastsSnapshot()).toEqual([]));
  });
});
