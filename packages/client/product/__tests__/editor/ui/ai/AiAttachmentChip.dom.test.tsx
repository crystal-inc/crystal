import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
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
