import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { AiAttachmentTrigger } from '@/features/editor/ui/ai/AiAttachmentTrigger';
import { AiAttachmentChip } from '@/features/editor/ui/ai/AiAttachmentChip';

afterEach(cleanup);
it('keeps only the file icon in the tray and floats a larger preview on hover', async () => {
  render(
    <ul>
      <AiAttachmentChip
        attachment={{
          id: 'image',
          kind: 'image',
          name: 'photo.png',
          previewUrl: 'asset://photo',
        }}
      />
    </ul>,
  );
  expect(screen.queryByRole('img')).toBeNull();
  const trigger = screen.getByRole('button', { name: 'Preview photo.png' });
  fireEvent.mouseEnter(trigger);
  const preview = await screen.findByRole('img', { name: 'photo.png' });
  expect(preview.getAttribute('src')).toBe('asset://photo');
  expect(trigger.closest('ul')?.contains(preview)).toBe(false);
  fireEvent.mouseLeave(trigger);
  await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
});

it('opens a desktop-only fallback from an inline file reference without creating a preview modal', async () => {
  const open = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{ id: 'legacy', kind: 'file', name: 'slides.ppt' }}
      mode='inline'
      resolvePreview={async () => ({ kind: 'external', open })}
    >
      1
    </AiAttachmentTrigger>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Preview slides.ppt' }));
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Open in default app: slides.ppt',
    }),
  );
  expect(open).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('retries a supported preview even when a desktop fallback is available', async () => {
  const open = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{ id: 'bad', kind: 'image', name: 'bad.png' }}
      mode='inline'
      resolvePreview={async () => ({
        kind: 'image',
        src: 'asset://bad',
        openExternal: open,
      })}
    >
      1
    </AiAttachmentTrigger>,
  );
  const trigger = screen.getByRole('button', { name: 'Preview bad.png' });
  fireEvent.click(trigger);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Open image: bad.png' }),
  );
  fireEvent.error(screen.getByRole('dialog').querySelector('img')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(trigger);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Open image: bad.png' }),
  );
  expect(open).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('allows another attempt from an inline reference after a transient viewer error', async () => {
  const resolvePreview = vi.fn(async () => ({
    kind: 'image' as const,
    src: 'asset://retry',
  }));
  render(
    <AiAttachmentTrigger
      attachment={{ id: 'retry', kind: 'image', name: 'retry.png' }}
      mode='inline'
      resolvePreview={resolvePreview}
    >
      1
    </AiAttachmentTrigger>,
  );
  const trigger = screen.getByRole('button', { name: 'Preview retry.png' });
  fireEvent.click(trigger);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Open image: retry.png' }),
  );
  fireEvent.error(screen.getByRole('dialog').querySelector('img')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(trigger);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Open image: retry.png' }),
  );
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(resolvePreview).toHaveBeenCalledTimes(2);
});

it.each(['direct', 'during hover'] as const)(
  'resolves a video clicked %s before opening its original and first-frame poster',
  async (click) => {
    const user = userEvent.setup({ skipHover: true });
    let resolve!: (source: {
      kind: 'video';
      src: string;
      posterUrl: string;
    }) => void;
    const resolvePreview = vi.fn(
      () =>
        new Promise<{ kind: 'video'; src: string; posterUrl: string }>(
          (done) => {
            resolve = done;
          },
        ),
    );
    render(
      <AiAttachmentTrigger
        attachment={{
          id: 'clip',
          kind: 'file',
          name: 'clip.mp4',
          path: '/clip.mp4',
          previewUrl: 'asset://unresolved-clip',
        }}
        resolvePreview={resolvePreview}
      >
        clip.mp4
      </AiAttachmentTrigger>,
    );
    const trigger = screen.getByRole('button', { name: 'Preview clip.mp4' });
    if (click === 'during hover') await user.hover(trigger);
    await user.click(trigger);
    expect(resolvePreview).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    resolve({
      kind: 'video',
      src: 'crystal-file://clip',
      posterUrl: 'crystal-file://clip/poster',
    });
    const dialog = await screen.findByRole('dialog', { name: 'clip.mp4' });
    const video = dialog.querySelector('video')!;
    expect(video.getAttribute('src')).toBe('crystal-file://clip');
    expect(video.getAttribute('poster')).toBe('crystal-file://clip/poster');
  },
);

it('retries direct source resolution after a failure without opening the fallback URL', async () => {
  const user = userEvent.setup({ skipHover: true });
  const resolvePreview = vi
    .fn()
    .mockRejectedValueOnce(new Error('Temporarily unavailable'))
    .mockResolvedValueOnce({ kind: 'image', src: 'crystal-file://ready' });
  render(
    <AiAttachmentTrigger
      attachment={{
        id: 'retry-direct',
        kind: 'image',
        name: 'retry-direct.png',
        previewUrl: 'asset://fallback',
      }}
      resolvePreview={resolvePreview}
    >
      retry-direct.png
    </AiAttachmentTrigger>,
  );
  const trigger = screen.getByRole('button', {
    name: 'Preview retry-direct.png',
  });
  await user.click(trigger);
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(trigger);
  const dialog = await screen.findByRole('dialog', {
    name: 'retry-direct.png',
  });
  expect(dialog.querySelector('img')?.getAttribute('src')).toBe(
    'crystal-file://ready',
  );
  expect(resolvePreview).toHaveBeenCalledTimes(2);
});

it('retries a direct preview after a renderer failure when an external fallback exists', async () => {
  const user = userEvent.setup({ skipHover: true });
  const openExternal = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{
        id: 'retry-renderer',
        kind: 'image',
        name: 'retry-renderer.png',
      }}
      resolvePreview={async () => ({
        kind: 'image',
        src: 'crystal-file://retry-renderer',
        openExternal,
      })}
    >
      retry-renderer.png
    </AiAttachmentTrigger>,
  );
  const trigger = screen.getByRole('button', {
    name: 'Preview retry-renderer.png',
  });
  await user.click(trigger);
  const dialog = await screen.findByRole('dialog', {
    name: 'retry-renderer.png',
  });
  fireEvent.error(dialog.querySelector('img')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(trigger);
  expect(openExternal).not.toHaveBeenCalled();
  expect(
    await screen.findByRole('dialog', { name: 'retry-renderer.png' }),
  ).toBeTruthy();
});

it('honors the external action displayed by a tray hover card', async () => {
  const user = userEvent.setup({ skipHover: true });
  const open = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{ id: 'external-hover', kind: 'file', name: 'legacy.ppt' }}
      resolvePreview={async () => ({ kind: 'external', open })}
    >
      legacy.ppt
    </AiAttachmentTrigger>,
  );
  await user.hover(screen.getByRole('button', { name: 'Preview legacy.ppt' }));
  await user.click(
    await screen.findByRole('button', {
      name: 'Open in default app: legacy.ppt',
    }),
  );
  expect(open).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('honors the displayed external fallback after a renderer fails with a preview requested', async () => {
  const user = userEvent.setup({ skipHover: true });
  const openExternal = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{
        id: 'fallback-action',
        kind: 'image',
        name: 'fallback-action.png',
      }}
      resolvePreview={async () => ({
        kind: 'image',
        src: 'crystal-file://fallback-action',
        openExternal,
      })}
    >
      fallback-action.png
    </AiAttachmentTrigger>,
  );
  const trigger = screen.getByRole('button', {
    name: 'Preview fallback-action.png',
  });
  await user.click(trigger);
  const dialog = await screen.findByRole('dialog', {
    name: 'fallback-action.png',
  });
  // A focus notification can request the floating card before the media error closes the viewer.
  fireEvent.focus(trigger);
  fireEvent.error(dialog.querySelector('img')!);
  const externalAction = await screen.findByRole('button', {
    name: 'Open in default app: fallback-action.png',
  });
  await user.click(externalAction);
  expect(openExternal).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});
