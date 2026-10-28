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
it('opens an available file when its codec cannot be previewed', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
    () => undefined,
  );
  const open = vi.fn(async () => undefined);
  render(<AgentChatFile file={file} open={open} refresh={async () => file} />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Open video: movie.mp4' }),
  );
  fireEvent.error(screen.getByRole('dialog').querySelector('video')!);
  const button = await screen.findByRole('button', { name: 'movie.mp4' });
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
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

it('opens a video in the shared zoomable viewer without WebKit control overlays', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
    () => undefined,
  );
  const view = render(
    <AgentChatFile
      file={file}
      open={async () => undefined}
      refresh={async () => file}
    />,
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

it.each([false, undefined])(
  'does not offer native opening for an unsupported file without an OS handler (%s)',
  (canOpenExternally) => {
    const open = vi.fn(async () => undefined);
    render(
      <AgentChatFile
        file={{
          ...file,
          name: 'archive.unknown',
          mediaType: 'application/octet-stream',
          canOpenExternally,
        }}
        open={open}
        refresh={async () => file}
      />,
    );
    expect(screen.getByText('archive.unknown')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  },
);
it('opens unsupported files only through an available desktop handler and retires a failed handler', async () => {
  const open = vi.fn(async () => {
    throw new Error('Application removed');
  });
  render(
    <AgentChatFile
      file={{
        ...file,
        name: 'slides.ppt',
        mediaType: 'application/vnd.ms-powerpoint',
      }}
      open={open}
      refresh={async () => file}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'slides.ppt' }));
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  expect(open).toHaveBeenCalledOnce();
});
