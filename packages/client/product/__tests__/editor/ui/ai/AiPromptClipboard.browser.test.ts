import { createElement, useState } from 'react';
import { useStore } from 'zustand';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentChatImageInspection } from '@/features/editor/ui/agent-chat/AgentChatImageInspection';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page, userEvent } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { AiInlineAttachment } from '@/features/editor/ui/ai/AiInlineAttachment';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

it('cuts an attachment with its surrounding text and pastes it into another composer after the source unmounts', async () => {
  const file = new File(['image bytes'], 'photo.png', { type: 'image/png' });
  const photo: AiAttachmentRef = {
    id: 'photo',
    name: file.name,
    kind: 'image',
    file: {
      name: file.name,
      size: file.size,
      mediaType: file.type,
      toFile: async () => file,
    },
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const received = vi.fn<(files: readonly AiAttachmentRef[]) => void>();
  const drafts = createAgentComposerDrafts();
  const sourceDraft = drafts.get(
    'document',
    'source',
    'Use [[attachment:photo]] please',
  );
  sourceDraft.setAttachments([photo]);
  sourceDraft.loadPreview(photo);
  const targetDraft = drafts.get('document', 'target', 'Destination: ');
  function Composer({ source }: { source: boolean }) {
    const draft = source ? sourceDraft : targetDraft;
    const { text, attachments } = useStore(draft.store);
    return createElement(AiChatInput, {
      id: source ? 'source' : 'target',
      value: text,
      onValueChange: draft.setText,
      attachments,
      onAttachFiles: () => [],
      onDraftAttachmentsChange: (files) => {
        draft.setAttachments(files);
        for (const file of files) draft.loadPreview(file);
        if (!source) received(files);
      },
      onSubmit: () => {},
    });
  }
  const show = (source: boolean) =>
    flushSync(() =>
      root.render(
        createElement(Composer, { key: source ? 'source' : 'target', source }),
      ),
    );
  const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
  try {
    show(true);
    await expect
      .poll(() => sourceDraft.store.getState().attachments[0]?.previewUrl)
      .toMatch(/^blob:/);
    const oldPreview = sourceDraft.store.getState().attachments[0]!.previewUrl!;
    host.querySelector<HTMLElement>('[role=textbox]')!.focus();
    await userEvent.keyboard(`{${mod}>}a{/${mod}}`);
    await userEvent.keyboard(`{${mod}>}x{/${mod}}`);
    await expect
      .poll(() => host.querySelector('[role=textbox]')?.textContent)
      .toBe('');
    await expect(fetch(oldPreview)).rejects.toThrow();
    show(false);
    await page.getByRole('textbox', { name: 'Ask AI' }).click();
    await userEvent.keyboard('{End}');
    await userEvent.keyboard(`{${mod}>}v{/${mod}}`);
    await expect
      .poll(() => (received.mock.lastCall?.[0] ?? []).map((item) => item.name))
      .toEqual(['photo.png']);
    expect(await received.mock.lastCall![0][0]!.file!.toFile()).toBe(file);
    await expect
      .poll(() => targetDraft.store.getState().attachments[0]?.previewUrl)
      .toMatch(/^blob:/);
    const nextPreview =
      targetDraft.store.getState().attachments[0]!.previewUrl!;
    expect(nextPreview).not.toBe(oldPreview);
    expect(await (await fetch(nextPreview)).text()).toBe('image bytes');
    expect(host.querySelector('[role=textbox]')?.textContent).toContain(
      'Use #1 please',
    );
  } finally {
    flushSync(() => root.unmount());
    drafts.clear();
    host.remove();
  }
});

it('copies an attachment from a sent message without giving the canvas the copy event', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const file = new File(['sent image bytes'], 'sent.png', {
    type: 'image/png',
  });
  const source = URL.createObjectURL(file);
  const received = vi.fn<(files: readonly AiAttachmentRef[]) => void>();
  const canvasCopy = vi.fn();
  const resolvePreview = vi.fn(async () => ({
    kind: 'image' as const,
    src: source,
  }));
  window.addEventListener('copy', canvasCopy);
  function Target() {
    const [text, setText] = useState('');
    const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
      [],
    );
    return createElement(AiChatInput, {
      id: 'target',
      value: text,
      onValueChange: setText,
      attachments,
      onAttachFiles: () => [],
      onDraftAttachmentsChange: (files) => {
        setAttachments(files);
        received(files);
      },
      onSubmit: () => {},
    });
  }
  const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
  try {
    flushSync(() =>
      root.render(
        createElement(
          'p',
          null,
          'Sent ',
          createElement(AiInlineAttachment, {
            attachment: { id: 'uploaded', kind: 'image', name: 'sent.png' },
            number: 1,
            resolvePreview,
          }),
          ' message',
        ),
      ),
    );
    const range = document.createRange();
    range.selectNodeContents(host.querySelector('p')!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    await userEvent.keyboard(`{${mod}>}c{/${mod}}`);
    expect(canvasCopy).not.toHaveBeenCalled();
    flushSync(() => root.render(createElement(Target)));
    await page.getByRole('textbox', { name: 'Ask AI' }).click();
    await userEvent.keyboard(`{${mod}>}v{/${mod}}`);
    await expect
      .poll(() => received.mock.lastCall?.[0].map((item) => item.name))
      .toEqual(['sent.png']);
    expect(
      await (await received.mock.lastCall![0][0]!.file!.toFile()).text(),
    ).toBe('sent image bytes');
    expect(resolvePreview).toHaveBeenCalled();
    expect(host.querySelector('[role=textbox]')?.textContent).toBe(
      'Sent #1 message',
    );
  } finally {
    window.removeEventListener('copy', canvasCopy);
    flushSync(() => root.unmount());
    host.remove();
    URL.revokeObjectURL(source);
  }
});

it('copies mixed attachment kinds within a composer, supports undo/redo and keeps a plain-text fallback', async () => {
  const host = document.createElement('div');
  const external = document.createElement('textarea');
  document.body.append(host, external);
  const root = createRoot(host);
  const image: AiAttachmentRef = {
    id: 'image',
    kind: 'image',
    name: 'photo.png',
    file: {
      name: 'photo.png',
      size: 5,
      toFile: async () => new File(['image'], 'photo.png'),
    },
  };
  const pdf: AiAttachmentRef = {
    id: 'document',
    kind: 'file',
    name: 'brief.pdf',
    file: {
      name: 'brief.pdf',
      size: 3,
      toFile: async () => new File(['pdf'], 'brief.pdf'),
    },
  };
  const received = vi.fn<(files: readonly AiAttachmentRef[]) => void>();
  function Composer() {
    const [text, setText] = useState(
      'Photo [[attachment:image]] and document [[attachment:document]]',
    );
    const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>([
      image,
      pdf,
    ]);
    return createElement(AiChatInput, {
      id: 'mixed',
      value: text,
      onValueChange: setText,
      attachments,
      onAttachFiles: () => [],
      onDraftAttachmentsChange: (files) => {
        setAttachments(files);
        received(files);
      },
      onSubmit: () => {},
    });
  }
  const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
  try {
    flushSync(() => root.render(createElement(Composer)));
    host.querySelector<HTMLElement>('[role=textbox]')!.focus();
    await userEvent.keyboard(`{${mod}>}a{/${mod}}`);
    await userEvent.keyboard(`{${mod}>}c{/${mod}}`);
    external.focus();
    await userEvent.keyboard(`{${mod}>}v{/${mod}}`);
    expect(external.value).toBe(
      'Photo [1: photo.png] and document [2: brief.pdf]',
    );
    await page.getByRole('textbox', { name: 'Ask AI' }).click();
    const paragraph = host.querySelector('.ProseMirror p')!;
    const range = window.document.createRange();
    range.selectNodeContents(paragraph);
    range.collapse(false);
    window.document.getSelection()!.removeAllRanges();
    window.document.getSelection()!.addRange(range);
    window.document.dispatchEvent(new Event('selectionchange'));
    await new Promise(requestAnimationFrame);
    await userEvent.keyboard(`{${mod}>}v{/${mod}}`);
    await expect
      .poll(() => received.mock.lastCall?.[0].map((item) => item.kind))
      .toEqual(['image', 'file', 'image', 'file']);
    const ids = received.mock.lastCall![0].map((item) => item.id);
    expect(new Set(ids).size).toBe(4);
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await expect
      .poll(() => received.mock.lastCall?.[0].map((item) => item.name))
      .toEqual(['photo.png', 'brief.pdf']);
    await userEvent.keyboard(`{${mod}>}{Shift>}z{/Shift}{/${mod}}`);
    await expect.poll(() => received.mock.lastCall?.[0].length).toBe(4);
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    external.remove();
  }
});

it('copies multiple rendered chat images as distinct resources after their source unmounts', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const received = vi.fn<(files: readonly AiAttachmentRef[]) => void>();
  function Target() {
    const [value, setValue] = useState('');
    const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
      [],
    );
    return createElement(AiChatInput, {
      id: 'media-target',
      value,
      onValueChange: setValue,
      attachments,
      onAttachFiles: () => [],
      onDraftAttachmentsChange: (files) => {
        setAttachments(files);
        received(files);
      },
      onSubmit: () => {},
    });
  }
  const inspection: Parameters<typeof AgentChatImageInspection>[0] = {
    scope: 'inspection',
    sources: [
      { kind: 'image', assetRef: 'red' },
      { kind: 'image', assetRef: 'blue' },
    ],
    read: async (source) =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="${source.kind === 'image' ? source.assetRef : ''}"/></svg>`)}`,
    children: (preview) => preview,
  };
  try {
    flushSync(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(AgentChatImageInspection, inspection),
        ),
      ),
    );
    await expect.poll(() => host.querySelectorAll('img').length).toBe(2);
    const range = document.createRange();
    range.selectNodeContents(host);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
    await userEvent.keyboard(`{${mod}>}c{/${mod}}`);
    flushSync(() => root.render(createElement(Target)));
    host.querySelector<HTMLElement>('[role=textbox]')!.focus();
    await userEvent.keyboard(`{${mod}>}v{/${mod}}`);
    await expect.poll(() => received.mock.lastCall?.[0].length).toBe(2);
    const files = received.mock.lastCall![0];
    expect(files[0]!.id).not.toBe(files[1]!.id);
    const contents = await Promise.all(
      files.map(async (file) => (await file.file!.toFile()).text()),
    );
    expect(contents[0]).toContain('fill="red"');
    expect(contents[1]).toContain('fill="blue"');
  } finally {
    flushSync(() => root.unmount());
    client.clear();
    host.remove();
  }
});
