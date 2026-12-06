import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChatFile } from '@/features/editor/ui/agent-chat/AgentChatFile';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const file = {
  canOpenExternally: true,
  deviceId: 'device',
  path: '/movie.mp4',
  name: 'movie.mp4',
  mediaType: 'video/mp4',
  modifiedAt: 1000,
  byteLength: 10,
  previewUrl: 'asset://movie',
  posterUrl: 'asset://movie-poster',
};
it('hides a deleted video without an error card', async () => {
  const refresh = vi.fn(async () => null);
  const view = render(
    <AgentChatFile
      file={file}
      open={async () => undefined}
      refresh={refresh}
    />,
  );
  fireEvent.error(screen.getByRole('img', { name: 'movie.mp4' }));
  await waitFor(() => expect(view.container.querySelector('video')).toBeNull());
  expect(view.container.textContent).toBe('');
});
it('presents any ordinary file without pretending it is an image', () => {
  render(
    <AgentChatFile
      file={{ ...file, mediaType: 'application/pdf', name: 'plan.pdf' }}
      open={async () => undefined}
      refresh={async () => file}
    />,
  );
  expect(
    screen.getByRole('button', { name: 'Open pdf: plan.pdf' }),
  ).toBeTruthy();
  expect(screen.queryByRole('img')).toBeNull();
});

it('opens and closes the shared video viewer, then offers the file when its codec fails', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
    () => undefined,
  );
  const open = vi.fn(async () => undefined);
  const view = render(
    <AgentChatFile file={file} open={open} refresh={async () => file} />,
  );
  expect(view.container.querySelector('video')).toBeNull();
  expect(
    screen.getByRole('img', { name: 'movie.mp4' }).getAttribute('src'),
  ).toBe('asset://movie-poster');
  fireEvent.click(
    screen.getByRole('button', { name: 'Open video: movie.mp4' }),
  );
  const dialog = screen.getByRole('dialog', { name: 'movie.mp4' });
  expect(dialog.querySelector('video')?.getAttribute('poster')).toBe(
    file.posterUrl,
  );
  expect(dialog.querySelector('video')?.autoplay).toBe(false);
  expect(dialog.querySelector('video')?.getAttribute('src')).toBe(
    'asset://movie',
  );
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close video preview' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  fireEvent.click(
    screen.getByRole('button', { name: 'Open video: movie.mp4' }),
  );
  fireEvent.error(screen.getByRole('dialog').querySelector('video')!);
  fireEvent.click(await screen.findByRole('button', { name: 'movie.mp4' }));
  expect(open).toHaveBeenCalledOnce();
});

it('keeps the video preview usable when only the poster cannot be generated', async () => {
  const refresh = vi.fn(async () => file);
  render(
    <AgentChatFile
      file={file}
      open={async () => undefined}
      refresh={refresh}
    />,
  );
  fireEvent.error(screen.getByRole('img', { name: 'movie.mp4' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(screen.queryByRole('img')).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Open video: movie.mp4' }),
  ).toBeTruthy();
  expect(document.querySelector('video')).toBeNull();
});

it('offers native opening only with a desktop handler and retires a failed handler', async () => {
  const open = vi.fn(async () => {
    throw new Error('Application removed');
  });
  const unsupported = {
    ...file,
    name: 'archive.unknown',
    mediaType: 'application/octet-stream',
    canOpenExternally: false,
  };
  const refresh = async () => file;
  const { rerender } = render(
    <AgentChatFile file={unsupported} open={open} refresh={refresh} />,
  );
  expect(screen.getByText('archive.unknown')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(open).not.toHaveBeenCalled();

  rerender(
    <AgentChatFile
      file={{ ...unsupported, canOpenExternally: undefined }}
      open={open}
      refresh={refresh}
    />,
  );
  expect(screen.getByText('archive.unknown')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(open).not.toHaveBeenCalled();

  rerender(
    <AgentChatFile
      file={{
        ...file,
        name: 'slides.ppt',
        mediaType: 'application/vnd.ms-powerpoint',
      }}
      open={open}
      refresh={refresh}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'slides.ppt' }));
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  expect(open).toHaveBeenCalledOnce();
});
