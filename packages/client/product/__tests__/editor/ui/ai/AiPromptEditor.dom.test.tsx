import { createRef, useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';

const image: AiAttachmentRef = {
  id: 'photo',
  kind: 'image',
  name: 'photo.png',
  previewUrl: 'asset://photo',
};
const reference = '[[attachment:photo]]';
afterEach(cleanup);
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
  expect(ref.textContent).toBe('1');
  expect(ref.classList.contains('text-app-label-faint')).toBe(true);
  fireEvent.keyDown(textbox, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith(`Use ${reference} please`);
});
it('renders inline references from the controlled draft rather than inventing positions', () => {
  render(<Harness initial='Please use the file' />);
  expect(within(screen.getByRole('textbox')).queryByRole('button')).toBeNull();
  expect(screen.getByText('photo.png')).toBeTruthy();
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
