import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ImageCropDialog } from '@/shared/images/ImageCropDialog';
import type { ImageCrop } from '@repo/api-contracts';

vi.mock('react-easy-crop', () => ({
  default: ({
    onCropAreaChange,
    onMediaLoaded,
    onCropChange,
    crop,
  }: {
    onCropAreaChange: (crop: ImageCrop) => void;
    onMediaLoaded: () => void;
    onCropChange: (position: { x: number; y: number }) => void;
    crop: { x: number; y: number };
  }) => (
    <button
      data-position={crop.x}
      onKeyDown={() => {
        onCropChange({ x: 9, y: 0 });
        onCropAreaChange({ x: 20, y: 20, width: 50, height: 50 });
      }}
      onClick={() => {
        onMediaLoaded();
        onCropAreaChange({ x: 10, y: 20, width: 50, height: 50 });
      }}
    >
      Move photo
    </button>
  ),
}));
afterEach(cleanup);
it('submits current crop after movement and offers accessible zoom', async () => {
  let saved: ImageCrop | undefined;
  const user = userEvent.setup();
  render(
    <ImageCropDialog
      sourceUrl='blob:photo'
      onConfirm={(crop) => {
        saved = crop;
      }}
      onCancel={() => {}}
      isSaving={false}
      error={null}
    />,
  );
  expect(
    (screen.getByRole('button', { name: 'Save photo' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Move photo' }));
  await user.click(screen.getByRole('button', { name: 'Save photo' }));
  expect(saved).toEqual({ x: 10, y: 20, width: 50, height: 50 });
  expect(screen.getByRole('slider', { name: 'Zoom' })).toBeTruthy();
});
it('routes Escape through the shared dialog and disables save while pending', async () => {
  let closed = false;
  const user = userEvent.setup();
  render(
    <ImageCropDialog
      sourceUrl='blob:photo'
      onConfirm={() => {}}
      onCancel={() => {
        closed = true;
      }}
      isSaving={true}
      error={null}
    />,
  );
  expect(
    (screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await user.keyboard('{Escape}');
  expect(closed).toBe(true);
});

it('freezes keyboard crop changes while retaining the submitted crop for retry', async () => {
  const saved = vi.fn(),
    user = userEvent.setup();
  const props = {
    sourceUrl: 'blob:photo',
    onConfirm: saved,
    onCancel() {},
    isSaving: false,
    error: null,
  };
  const view = render(<ImageCropDialog {...props} />);
  await user.click(screen.getByRole('button', { name: 'Move photo' }));
  view.rerender(<ImageCropDialog {...props} locked />);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Move photo' }), {
    key: 'ArrowRight',
  });
  await user.click(screen.getByRole('button', { name: 'Retry save' }));
  expect(saved).toHaveBeenCalledWith({ x: 10, y: 20, width: 50, height: 50 });
  expect(
    screen.getByRole('button', { name: 'Move photo' }).dataset.position,
  ).toBe('0');
});
