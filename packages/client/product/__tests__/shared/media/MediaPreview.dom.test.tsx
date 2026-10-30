import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { FilePreview } from '@/shared/file-preview/FilePreview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('opens the original image in the shared modal and restores focus after Escape', async () => {
  const user = userEvent.setup();
  render(<FilePreview src='asset://photo' alt='Gym photo' />);
  const trigger = screen.getByRole('button', { name: 'Open image: Gym photo' });
  await user.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Gym photo' });
  expect(
    within(dialog).getByRole('img', { name: 'Gym photo' }).getAttribute('src'),
  ).toBe('asset://photo');
  expect(within(dialog).getByRole('button', { name: 'Zoom in' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: 'Zoom out' })).toBeTruthy();
  const fit = within(dialog).getByRole<HTMLButtonElement>('button', {
    name: 'Fit image',
  });
  expect(fit.disabled).toBe(true);
  await user.click(within(dialog).getByRole('button', { name: 'Zoom in' }));
  expect(fit.disabled).toBe(false);
  await user.click(fit);
  expect(fit.disabled).toBe(true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('closes with the shared close control and safely dismisses an unavailable original', async () => {
  const user = userEvent.setup();
  const onError = vi.fn();
  render(<FilePreview src='asset://photo' alt='Photo' onError={onError} />);
  await user.click(screen.getByRole('button', { name: 'Open image: Photo' }));
  await user.click(screen.getByRole('button', { name: 'Close image preview' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Open image: Photo' }));
  fireEvent.error(within(screen.getByRole('dialog')).getByRole('img'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(onError).toHaveBeenCalledOnce();
});

it('closes from the background while clicks on the image keep it open', async () => {
  const user = userEvent.setup();
  render(<FilePreview src='asset://photo' alt='Photo' />);
  await user.click(screen.getByRole('button', { name: 'Open image: Photo' }));
  const dialog = screen.getByRole('dialog', { name: 'Photo' });
  await user.click(within(dialog).getByRole('img'));
  expect(screen.getByRole('dialog', { name: 'Photo' })).toBeTruthy();
  await user.click(
    within(dialog).getByRole('group', { name: 'Image viewport' }),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('controls video playback, seeking and mute, and pauses on dismissal', async () => {
  const user = userEvent.setup();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', {
        configurable: true,
        value: false,
      });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, 'pause')
    .mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', {
        configurable: true,
        value: true,
      });
      this.dispatchEvent(new Event('pause'));
    });
  render(<FilePreview kind='video' src='asset://movie' alt='Clip' />);
  await user.click(screen.getByRole('button', { name: 'Open video: Clip' }));
  const dialog = screen.getByRole('dialog', { name: 'Clip' });
  const video = dialog.querySelector('video')!;
  const position = within(dialog).getByRole<HTMLInputElement>('slider', {
    name: 'Video position',
  });
  expect(video.controls).toBe(false);
  expect(position.disabled).toBe(true);
  Object.defineProperty(video, 'duration', { configurable: true, value: 90 });
  fireEvent.loadedMetadata(video);
  expect(position.disabled).toBe(false);
  await user.click(video);
  expect(play).toHaveBeenCalledOnce();
  await user.keyboard(' ');
  expect(pause).toHaveBeenCalledOnce();
  await user.keyboard(' ');
  expect(play).toHaveBeenCalledTimes(2);
  await user.click(video);
  expect(pause).toHaveBeenCalledTimes(2);
  await user.click(within(dialog).getByRole('button', { name: 'Zoom in' }));
  const viewport = within(dialog).getByRole('group', {
    name: 'Video viewport',
  });
  Object.assign(viewport, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  });
  fireEvent.pointerDown(video, {
    pointerId: 1,
    button: 0,
    clientX: 10,
    clientY: 10,
  });
  fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 40, clientY: 10 });
  fireEvent.pointerUp(viewport, { pointerId: 1 });
  fireEvent.click(video);
  expect(play).toHaveBeenCalledTimes(2);
  expect(pause).toHaveBeenCalledTimes(2);
  fireEvent.change(position, { target: { value: '30' } });
  expect(video.currentTime).toBe(30);
  expect(position.value).toBe('30');
  fireEvent.timeUpdate(video);
  expect(position.getAttribute('aria-valuetext')).toBe('0:30 of 1:30');
  await user.click(within(dialog).getByRole('button', { name: 'Mute' }));
  expect(video.muted).toBe(true);
  fireEvent.volumeChange(video);
  await user.click(within(dialog).getByRole('button', { name: 'Unmute' }));
  expect(video.muted).toBe(false);
  await user.click(within(dialog).getByRole('button', { name: 'Play' }));
  fireEvent.keyDown(
    within(dialog).getByRole('group', { name: 'Video viewport' }),
    { key: ' ', repeat: true },
  );
  expect(pause).toHaveBeenCalledTimes(2);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(pause).toHaveBeenCalledTimes(3);
});

it('handles rejected playback and unavailable video without leaving an open viewer', async () => {
  const user = userEvent.setup();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
    new DOMException('Cannot play', 'NotSupportedError'),
  );
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
    () => undefined,
  );
  const onError = vi.fn();
  render(
    <FilePreview
      kind='video'
      src='asset://movie'
      alt='Clip'
      onError={onError}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Open video: Clip' }));
  await user.click(screen.getByRole('dialog').querySelector('video')!);
  expect(await screen.findByRole('status')).toBeTruthy();
  fireEvent.error(screen.getByRole('dialog').querySelector('video')!);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onError).toHaveBeenCalledOnce();
});
