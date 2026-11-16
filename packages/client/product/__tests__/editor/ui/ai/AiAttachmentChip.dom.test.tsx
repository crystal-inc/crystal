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
import { AiAttachmentPreview } from '@/features/editor/ui/ai/AiAttachmentPreview';

afterEach(cleanup);

it('switches from the attachment path to the remove tooltip when hovering the remove button', async () => {
  const user = userEvent.setup();
  render(
    <AiAttachmentPreview
      attachment={{
        id: 'report',
        kind: 'file',
        name: 'report.pdf',
        path: '/reports/report.pdf',
      }}
      removable
    />,
  );

  await user.hover(screen.getByText('report.pdf'));
  const pathTooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(pathTooltip.textContent).toBe('/reports/report.pdf');

  await user.hover(screen.getByRole('button', { name: 'Remove report.pdf' }));
  const removeTooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(removeTooltip.textContent).toBe('Remove report.pdf');
});

it('opens tray previews only on click or keyboard activation, like inline references', async () => {
  const user = userEvent.setup();
  render(
    <>
      <ul>
        <AiAttachmentChip
          number={1}
          attachment={{
            id: 'image',
            kind: 'image',
            name: 'photo.png',
            previewUrl: 'asset://photo',
          }}
        />
      </ul>
      <button type='button'>Outside preview</button>
    </>,
  );
  const trigger = screen.getByRole('button', { name: 'Preview photo.png' });
  await user.hover(trigger);
  expect(screen.queryByRole('img')).toBeNull();
  await user.tab();
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('img')).toBeNull();
  await user.keyboard('{Enter}');
  const preview = await screen.findByRole('img', { name: 'photo.png' });
  expect(preview.getAttribute('src')).toBe('asset://photo');
  expect(trigger.closest('ul')?.contains(preview)).toBe(false);
  await user.unhover(trigger);
  expect(screen.getByRole('img', { name: 'photo.png' })).toBe(preview);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
  await user.click(trigger);
  await screen.findByRole('img', { name: 'photo.png' });
  await user.click(screen.getByRole('button', { name: 'Outside preview' }));
  await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
  await user.click(trigger);
  await screen.findByRole('img', { name: 'photo.png' });
  await user.click(trigger);
  await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
});

it('opens a desktop-only fallback from an inline file reference without creating a preview modal', async () => {
  const open = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{ id: 'legacy', kind: 'file', name: 'slides.ppt' }}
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
    if (click === 'during hover') {
      await user.hover(trigger);
      expect(resolvePreview).not.toHaveBeenCalled();
    }
    await user.click(trigger);
    expect(resolvePreview).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'clip.mp4' })).toBeNull();
    await user.click(
      await screen.findByRole('button', { name: 'Open document: clip.mp4' }),
    );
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
  expect(screen.queryByRole('dialog', { name: 'retry-direct.png' })).toBeNull();
  await user.click(
    await screen.findByRole('button', { name: 'Open image: retry-direct.png' }),
  );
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
  await user.click(
    await screen.findByRole('button', {
      name: 'Open image: retry-renderer.png',
    }),
  );
  const dialog = await screen.findByRole('dialog', {
    name: 'retry-renderer.png',
  });
  fireEvent.error(dialog.querySelector('img')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(trigger);
  await user.click(
    await screen.findByRole('button', {
      name: 'Open image: retry-renderer.png',
    }),
  );
  expect(openExternal).not.toHaveBeenCalled();
  expect(
    await screen.findByRole('dialog', { name: 'retry-renderer.png' }),
  ).toBeTruthy();
});

it('honors the external action displayed by a clicked tray preview', async () => {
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
  await user.click(screen.getByRole('button', { name: 'Preview legacy.ppt' }));
  await user.click(
    await screen.findByRole('button', {
      name: 'Open in default app: legacy.ppt',
    }),
  );
  expect(open).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('does not reopen a preview on focus after a viewer failure', async () => {
  const user = userEvent.setup();
  const openExternal = vi.fn(async () => undefined);
  render(
    <AiAttachmentTrigger
      attachment={{ id: 'focus-retry', kind: 'image', name: 'focus-retry.png' }}
      resolvePreview={async () => ({
        kind: 'image',
        src: 'crystal-file://focus-retry',
        openExternal,
      })}
    >
      focus-retry.png
    </AiAttachmentTrigger>,
  );
  const trigger = screen.getByRole('button', {
    name: 'Preview focus-retry.png',
  });
  await user.click(trigger);
  await user.click(
    await screen.findByRole('button', { name: 'Open image: focus-retry.png' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'focus-retry.png' });
  fireEvent.error(dialog.querySelector('img')!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  trigger.focus();
  expect(document.querySelector('[data-attachment-preview]')).toBeNull();
  await user.click(trigger);
  await user.click(
    await screen.findByRole('button', { name: 'Open image: focus-retry.png' }),
  );
  expect(
    await screen.findByRole('dialog', { name: 'focus-retry.png' }),
  ).toBeTruthy();
  expect(openExternal).not.toHaveBeenCalled();
});

it('shows a directory reference without a preview action or file resolution', async () => {
  const resolvePreview = vi.fn(async () => null);
  render(
    <ul>
      <AiAttachmentChip
        number={1}
        attachment={{
          id: 'directory',
          kind: 'folder',
          name: 'Source',
          path: '/projects/source',
        }}
        resolvePreview={resolvePreview}
      />
    </ul>,
  );
  fireEvent.click(screen.getByText('#1'));
  expect(resolvePreview).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Preview/ })).toBeNull();
  const source = screen.getByText('#1');
  await userEvent.setup().hover(source);
  const tooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(tooltip.textContent).toBe('/projects/source');
});
