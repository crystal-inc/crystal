import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page } from '@vitest/browser/context';
import { expect, it } from 'vitest';
import { AgentUserMessageText } from '@/features/editor/ui/agent-chat/AgentUserMessageText';

it('limits newlines and wrapped text to sixteen visual lines and supports expanding, collapsing and resizing', async () => {
  await page.viewport(900, 800);
  const host = document.createElement('div');
  host.style.cssText = 'width:340px;font-size:16px;line-height:24px';
  document.body.append(host);
  const style = document.createElement('style');
  style.textContent =
    '.whitespace-pre-wrap{white-space:pre-wrap}.break-words{overflow-wrap:break-word}p{margin:0}.overflow-hidden{overflow:hidden}';
  document.head.append(style);
  const root = createRoot(host);
  const draw = (text: string) =>
    flushSync(() =>
      root.render(createElement(AgentUserMessageText, { key: text, text })),
    );
  try {
    draw(Array.from({ length: 16 }, (_, n) => `Line ${n}`).join('\n'));
    await expect.poll(() => host.querySelector('button')).toBeNull();
    draw(Array.from({ length: 30 }, (_, n) => `Line ${n}`).join('\n'));
    const paragraph = host.querySelector('p')!;
    await expect
      .poll(() => host.querySelector('button')?.textContent)
      .toBe('Show more');
    expect(paragraph.getBoundingClientRect().height).toBe(16 * 24);
    expect(getComputedStyle(paragraph).overflowY).toBe('hidden');
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    expect(paragraph.getBoundingClientRect().height).toBe(30 * 24);
    await page.getByRole('button', { name: 'Show less', exact: true }).click();
    expect(paragraph.getBoundingClientRect().height).toBe(16 * 24);
    draw('A wrapped paragraph with no manual newlines. '.repeat(30));
    await expect
      .poll(() => host.querySelector('button')?.textContent)
      .toBe('Show more');
    expect(host.querySelector('p')!.getBoundingClientRect().height).toBe(
      16 * 24,
    );
    host.style.width = '5000px';
    await expect.poll(() => host.querySelector('button')).toBeNull();
    host.style.width = '340px';
    await expect
      .poll(() => host.querySelector('button')?.textContent)
      .toBe('Show more');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    style.remove();
  }
});

it('keeps file references inline in the sent message without a second thumbnail', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const { AiInlineAttachment } =
    await import('@/features/editor/ui/ai/AiInlineAttachment');
  const src =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>',
    );
  try {
    flushSync(() =>
      root.render(
        createElement(AgentUserMessageText, {
          text: 'Use [F2], then [F1], and [F2].',
          mentions: [
            {
              id: 'F1',
              name: 'brief.txt',
              kind: 'file',
              source: { kind: 'local-file', path: '/tmp/brief.txt' },
            },
            {
              id: 'F2',
              name: 'photo.png',
              kind: 'image',
              source: { kind: 'local-file', path: '/tmp/photo.png' },
            },
          ],
          renderMention: (mention) =>
            createElement(AiInlineAttachment, {
              attachment: {
                id: mention.id,
                name: mention.name,
                kind: mention.kind,
                previewUrl: mention.id === 'F2' ? src : undefined,
              },
              number: Number(mention.id.slice(1)),
            }),
        }),
      ),
    );
    // A .txt reference reads TXT #n (9602c094e).
    expect(host.querySelector('p')?.textContent).toBe(
      'Use #2, then TXT #1, and #2.',
    );
    expect(host.querySelectorAll('img')).toHaveLength(0);
    expect(
      host.querySelectorAll('button[aria-label="Preview photo.png"]'),
    ).toHaveLength(2);
    await page
      .getByRole('button', { name: 'Preview photo.png' })
      .first()
      .click();
    await expect
      .element(page.getByRole('img', { name: 'photo.png' }))
      .toBeVisible();
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});
