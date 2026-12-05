import { createRef, useState } from 'react';
import { useStore } from 'zustand';
import { canvasReference } from '@repo/api-contracts';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { attachmentFromPickedFile } from '@/features/agent/domain/agentAttachments';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import { getClientHost, type PickedFile } from '@/platform';

const image: AiAttachmentRef = {
  id: 'photo',
  kind: 'image',
  name: 'photo.png',
  previewUrl: 'asset://photo',
};
const reference = '[[attachment:photo]]';
afterEach(cleanup);

it('clears only the live canvas reference and keeps it editable after adding the code draft', () => {
  const drafts = createAgentComposerDrafts();
  const pinned = { label: 'Pinned', nodeIds: ['pinned'] };
  const live = { label: 'Current selection', nodeIds: ['live'] };
  const original = `Keep ${canvasReference(pinned)}`;
  const draft = drafts.get('document', 'chat', original);
  const editorRef = createRef<AiPromptEditorHandle>();
  function Composer() {
    const { text } = useStore(draft.store);
    return (
      <AiChatInput
        id='composer'
        value={text}
        onValueChange={draft.setText}
        onSubmit={vi.fn()}
        editorRef={editorRef}
        canvasReferenceState={draft.canvasReferenceState}
      />
    );
  }
  render(<Composer />);
  try {
    act(() => editorRef.current?.updateCanvasReference(live, true));
    expect(draft.store.getState().text).toContain(canvasReference(live));
    act(() => editorRef.current?.updateCanvasReference(null));
    expect(draft.store.getState().text).toBe(original);

    const selectedInCode = { label: 'Ready for dev', nodeIds: ['ready'] };
    act(() => editorRef.current?.updateCanvasReference(selectedInCode, true));
    act(() =>
      draft.prependText('Implement the selected canvas elements in code.'),
    );
    expect(draft.store.getState().text).toContain(
      canvasReference(selectedInCode),
    );
    act(() => editorRef.current?.updateCanvasReference(null));
    expect(draft.store.getState().text).toBe(
      `Implement the selected canvas elements in code.\n${original}`,
    );
  } finally {
    drafts.clear();
  }
});

function stubClipboardFiles(read: () => Promise<readonly PickedFile[]>) {
  const host = getClientHost().files;
  Object.defineProperty(host, 'readClipboardFiles', {
    value: read,
    configurable: true,
  });
  return () => Reflect.deleteProperty(host, 'readClipboardFiles');
}

function Harness({
  initial = '',
  onSubmit = vi.fn(),
  attachments = [image],
}: {
  initial?: string;
  onSubmit?: (text: string) => void;
  attachments?: readonly AiAttachmentRef[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <AiChatInput
      id='composer'
      surface='work-surface'
      value={value}
      onValueChange={setValue}
      onSubmit={onSubmit}
      attachments={attachments}
      onAttachFiles={() => [image]}
    />
  );
}
it('renders C as one icon and number with the tray color, and submits on Enter', async () => {
  const onSubmit = vi.fn();
  render(<Harness initial={`Use ${reference} please`} onSubmit={onSubmit} />);
  const textbox = screen.getByRole('textbox', { name: 'Ask AI' });
  const ref = await within(textbox).findByRole('button', {
    name: 'Preview photo.png',
  });
  expect(ref.textContent).toBe('#1');
  expect(ref.classList.contains('text-app-label-faint')).toBe(true);
  fireEvent.keyDown(textbox, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(`Use ${reference} please`);
});
it('renders inline references from the controlled draft rather than inventing positions', () => {
  render(<Harness initial='Please use the file' />);
  expect(within(screen.getByRole('textbox')).queryByRole('button')).toBeNull();
  // The tray still lists it: its tile is named for the file.
  expect(
    screen.getByRole('button', { name: 'Preview photo.png' }),
  ).toBeTruthy();
});

it('adds a video copied from Finder through the same attachment path as a picked file', async () => {
  const video: PickedFile = {
    name: 'Clip.mov',
    localReference: {
      path: '/tmp/Clip.mov',
      name: 'Clip.mov',
      previewUrl: 'asset:///tmp/Clip.mov',
    },
    toFile: vi.fn(),
  };
  const restore = stubClipboardFiles(async () => [video]);
  try {
    const onValueChange = vi.fn();
    const onSubmit = vi.fn();
    const attach = vi.fn((files: readonly PickedFile[]) =>
      files.map(attachmentFromPickedFile),
    );
    render(
      <AiChatInput
        id='composer'
        value=''
        onValueChange={onValueChange}
        onSubmit={onSubmit}
        onAttachFiles={attach}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    fireEvent.paste(input, { clipboardData: { files: [], getData: () => '' } });
    await waitFor(() => expect(attach).toHaveBeenCalledWith([video]));
    expect(
      within(input).getByRole('button', { name: 'Preview Clip.mov' }),
    ).toBeTruthy();
    expect(onValueChange).toHaveBeenCalledWith(
      expect.stringMatching(/^\[\[attachment:/),
    );
    expect(video.toFile).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

it.each(['browser', 'native'] as const)(
  'shows pasted text as a regular TXT attachment in the %s composer',
  async (host) => {
    const restore = host === 'native' ? stubClipboardFiles(async () => []) : undefined;
    const attach = vi.fn((files: readonly PickedFile[]) => files.map(attachmentFromPickedFile));
    const text = ' 💪'.repeat(5_000) + 'ą';
    const onSubmit = vi.fn();
    function Composer() {
      const [value, setValue] = useState('');
      const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>([]);
      return (
        <AiChatInput
          id='composer'
          value={value}
          onValueChange={setValue}
          onSubmit={onSubmit}
          attachments={attachments}
          onDraftAttachmentsChange={setAttachments}
          onAttachFiles={attach}
        />
      );
    }
    try {
      render(<Composer />);
      const input = screen.getByRole('textbox', { name: 'Ask AI' });
      fireEvent.paste(input, {
        clipboardData: {
          files: [],
          getData: (type: string) => (type === 'text/plain' ? text : ''),
        },
      });
      const fileButton = await within(input).findByRole('button', {
        name: 'Preview Pasted text.txt',
      });
      expect(fileButton.textContent).toBe('TXT #1');
      const file = await attach.mock.calls[0]![0][0]!.toFile();
      const contents = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file);
      });
      expect(contents).toBe(text);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\[\[attachment:/));
    } finally {
      restore?.();
    }
  },
);

it('keeps a 10,000-code-point clipboard paste in the text field', async () => {
  const text = '💪'.repeat(10_000);
  const attach = vi.fn(() => []);
  const onValueChange = vi.fn();
  render(<AiChatInput id='composer' value='' onValueChange={onValueChange} onAttachFiles={attach} />);
  fireEvent.paste(screen.getByRole('textbox', { name: 'Ask AI' }), {
    clipboardData: {
      files: [],
      getData: (type: string) => (type === 'text/plain' ? text : ''),
    },
  });
  await waitFor(() => expect(onValueChange).toHaveBeenCalledWith(text));
  expect(attach).not.toHaveBeenCalled();
});

it('stops typing at a million Unicode characters and still accepts file attachments', async () => {
  const almostFull = '💪'.repeat(999_999);
  const full = `${almostFull}ą`;
  const onSubmit = vi.fn();
  render(<Harness initial={almostFull} onSubmit={onSubmit} attachments={[]} />);
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  // Simulate the native text mutation observed by the contenteditable editor.
  async function type(text: string) {
    await act(async () => {
      const paragraph = input.querySelector('p')!;
      paragraph.firstChild!.textContent += text;
      fireEvent.input(input, { inputType: 'insertText', data: text });
    });
  }

  await type('ą');
  expect(input.textContent?.length).toBe(full.length);
  await type('b');
  expect(input.textContent?.length).toBe(full.length);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(full);

  fireEvent.paste(input, {
    clipboardData: {
      files: [],
      getData: (type: string) => (type === 'text/plain' ? 'x'.repeat(10_001) : ''),
    },
  });
  expect(within(input).getByRole('button', { name: 'Preview photo.png' })).toBeTruthy();
});

it('enforces the same invisible limit in the plain prompt field', () => {
  const full = '💪'.repeat(1_000_000);
  const onValueChange = vi.fn();
  const inputProps = { id: 'composer', onValueChange };
  const { rerender } = render(<AiChatInput {...inputProps} value='' />);
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  fireEvent.change(input, { target: { value: full } });
  expect(onValueChange).toHaveBeenCalledExactlyOnceWith(full);
  rerender(<AiChatInput {...inputProps} value={full} />);
  fireEvent.change(input, { target: { value: `${full}x` } });
  expect(onValueChange).toHaveBeenCalledTimes(1);
  expect(input).toHaveProperty('value', full);
});

it('lets a restored rich-text draft shrink while still over the limit', async () => {
  const oversized = '💪'.repeat(1_000_002);
  render(<Harness initial={oversized} attachments={[]} />);
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  const shorter = oversized.slice(2);
  const editText = async (text: string) => {
    await act(async () => {
      input.querySelector('p')!.firstChild!.textContent = text;
      fireEvent.input(input);
    });
  };

  await editText(shorter);
  expect(input.textContent?.length).toBe(shorter.length);
  expect(input.textContent === shorter).toBe(true);
  await editText(shorter.slice(2) + 'ab');
  expect(input.textContent === shorter).toBe(true);
});

it('allows shortening a restored oversized plain draft one character at a time', () => {
  const text = 'x'.repeat(1_000_002);
  const onValueChange = vi.fn();
  render(<AiChatInput id='composer' value={text} onValueChange={onValueChange} />);
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  fireEvent.change(input, { target: { value: text + 'x' } });
  expect(onValueChange).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: text.slice(1) } });
  expect(onValueChange).toHaveBeenCalledExactlyOnceWith(text.slice(1));
});

it('keeps ordinary text pastes in order when the native clipboard reads finish out of order', async () => {
  let finishFirst!: (files: readonly PickedFile[]) => void;
  const first = new Promise<readonly PickedFile[]>((resolve) => {
    finishFirst = resolve;
  });
  const restore = stubClipboardFiles(
    vi
      .fn()
      .mockReturnValueOnce(first)
      .mockRejectedValueOnce(new Error('Clipboard unavailable')),
  );
  try {
    render(<Harness attachments={[]} />);
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    fireEvent.paste(input, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === 'text/plain' ? 'first ' : ''),
      },
    });
    await act(async () => {
      fireEvent.paste(input, {
        clipboardData: {
          files: [],
          getData: (type: string) => (type === 'text/plain' ? 'second' : ''),
        },
      });
    });
    await act(async () => finishFirst([]));
    expect(input.textContent).toBe('first second');
  } finally {
    restore();
  }
});

it('replaces the original selection and preserves text inserted at its edge during the native read', async () => {
  let finish!: (files: readonly PickedFile[]) => void;
  const restore = stubClipboardFiles(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const onValueChange = vi.fn();
  const composer = (value: string) => (
    <AiChatInput
      id='composer'
      value={value}
      onValueChange={onValueChange}
      onAttachFiles={() => []}
    />
  );
  try {
    const { rerender } = render(composer('abc'));
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    input.focus();
    const text = input.querySelector('p')!.firstChild!;
    document.getSelection()!.setBaseAndExtent(text, 1, text, 2);
    await act(async () => document.dispatchEvent(new Event('selectionchange')));
    fireEvent.paste(input, {
      clipboardData: { files: [], getData: () => 'P' },
    });
    input.blur();
    rerender(composer('abXc'));
    expect(input.textContent).toBe('abXc');
    await act(async () => finish([]));
    expect(onValueChange).toHaveBeenLastCalledWith('aPXc');
  } finally {
    restore();
  }
});
it('appends files when the input is unfocused and clears references with the draft', async () => {
  const editorRef = createRef<AiPromptEditorHandle>();
  const onChange = vi.fn();
  const view = render(
    <AiChatInput
      id='composer'
      surface='work-surface'
      value='Hello '
      onValueChange={onChange}
      attachments={[image]}
      onAttachFiles={() => [image]}
      editorRef={editorRef}
    />,
  );
  act(() => editorRef.current?.insertAttachments([image]));
  expect(onChange).toHaveBeenCalledWith(`Hello ${reference}`);
  expect(
    await within(screen.getByRole('textbox')).findByRole('button', {
      name: 'Preview photo.png',
    }),
  ).toBeTruthy();
  view.rerender(
    <AiChatInput
      id='composer'
      surface='work-surface'
      value=''
      onValueChange={onChange}
      attachments={[]}
      onAttachFiles={() => []}
      editorRef={editorRef}
    />,
  );
  expect(screen.getByRole('textbox').textContent).toBe('');
});
it('inserts files at the caret the user left, even after the input lost focus', async () => {
  const editorRef = createRef<AiPromptEditorHandle>();
  const onChange = vi.fn();
  render(
    <AiChatInput
      id='composer'
      value='abcd'
      onValueChange={onChange}
      attachments={[image]}
      onAttachFiles={() => [image]}
      editorRef={editorRef}
    />,
  );
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  input.focus();
  const text = input.querySelector('p')!.firstChild!;
  document.getSelection()!.setBaseAndExtent(text, 2, text, 2);
  await act(async () => document.dispatchEvent(new Event('selectionchange')));
  input.blur();
  act(() => editorRef.current?.insertAttachments([image]));
  expect(onChange).toHaveBeenLastCalledWith(`ab${reference}cd`);
});
it('inserts files after selected text instead of replacing it', async () => {
  const editorRef = createRef<AiPromptEditorHandle>();
  const onChange = vi.fn();
  render(
    <AiChatInput
      id='composer'
      value='abcd'
      onValueChange={onChange}
      attachments={[image]}
      onAttachFiles={() => [image]}
      editorRef={editorRef}
    />,
  );
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  input.focus();
  const text = input.querySelector('p')!.firstChild!;
  document.getSelection()!.setBaseAndExtent(text, 1, text, 3);
  await act(async () => document.dispatchEvent(new Event('selectionchange')));
  input.blur();
  act(() => editorRef.current?.insertAttachments([image]));
  expect(onChange).toHaveBeenLastCalledWith(`abc${reference}d`);
});
it('appends files to a draft that replaced the one holding the caret', async () => {
  const editorRef = createRef<AiPromptEditorHandle>();
  const onChange = vi.fn();
  const props = {
    id: 'composer',
    onValueChange: onChange,
    attachments: [image],
    onAttachFiles: () => [image],
    editorRef,
  };
  const view = render(<AiChatInput {...props} value='abcd' />);
  const input = screen.getByRole('textbox', { name: 'Ask AI' });
  input.focus();
  const text = input.querySelector('p')!.firstChild!;
  document.getSelection()!.setBaseAndExtent(text, 2, text, 2);
  await act(async () => document.dispatchEvent(new Event('selectionchange')));
  input.blur();
  // Another session's draft replaces this one.
  view.rerender(<AiChatInput {...props} value='abcd and more' />);
  act(() => editorRef.current?.insertAttachments([image]));
  expect(onChange).toHaveBeenLastCalledWith(`abcd and more${reference}`);
});
it('does not send an Enter used to confirm IME composition', () => {
  const onSubmit = vi.fn();
  render(<Harness initial='tekst' onSubmit={onSubmit} />);
  fireEvent.keyDown(screen.getByRole('textbox'), {
    key: 'Enter',
    isComposing: true,
  });
  expect(onSubmit).not.toHaveBeenCalled();
});

it('hides the empty prompt placeholder while a file is attached and restores it after removal', () => {
  const props = {
    id: 'placeholder',
    value: '',
    onValueChange: vi.fn(),
    onAttachFiles: () => [],
    placeholder: 'Write a prompt',
  };
  const view = render(<AiChatInput {...props} attachments={[]} />);
  expect(screen.getByRole('textbox').getAttribute('data-placeholder')).toBe(
    'Write a prompt',
  );
  view.rerender(<AiChatInput {...props} attachments={[image]} />);
  expect(screen.getByRole('textbox').getAttribute('data-placeholder')).toBe('');
  view.rerender(<AiChatInput {...props} attachments={[]} />);
  expect(screen.getByRole('textbox').getAttribute('data-placeholder')).toBe(
    'Write a prompt',
  );
});
