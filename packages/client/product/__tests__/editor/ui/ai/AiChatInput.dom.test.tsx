import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiChatInput } from '@/features/editor/ui/ai';

const ATTACHMENTS: readonly AiAttachmentRef[] = [
  {
    id: 'attachment-image',
    path: '/Users/test/Desktop/hero.png',
    name: 'hero.png',
    kind: 'image',
    previewUrl: 'asset://hero',
  },
  {
    id: 'attachment-file',
    path: '/Users/test/Desktop/brief.md',
    name: 'brief.md',
    kind: 'file',
  },
];

function Harness({
  onSubmit,
  disabled = false,
  action = 'send',
  onStop,
  surface,
  attachments = [],
  actionLeading,
  onAddAttachments,
  onRemoveAttachment,
}: {
  onSubmit: (value: string) => void;
  disabled?: boolean;
  action?: 'send' | 'stop';
  onStop?: () => void;
  surface?: 'floating' | 'work-surface';
  attachments?: readonly AiAttachmentRef[];
  actionLeading?: ReactNode;
  onAddAttachments?: () => void;
  onRemoveAttachment?: (attachmentId: string) => void;
}) {
  const [value, setValue] = useState('');

  return (
    <AiChatInput
      id='test-ai-input'
      value={value}
      onValueChange={setValue}
      onSubmit={(content) => {
        onSubmit(content);
        setValue('');
      }}
      disabled={disabled}
      action={action}
      onStop={onStop}
      surface={surface}
      autoFocus
      attachments={attachments}
      actionLeading={actionLeading}
      onAddAttachments={onAddAttachments}
      onRemoveAttachment={onRemoveAttachment}
    />
  );
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('AiChatInput', () => {
  it.each([
    ['plain text', {}],
    ['rich text', { onAttachFiles: () => [] }],
  ] as const)(
    'puts the caret in the %s input when its empty area is pressed, and leaves controls alone',
    async (_input, editorProps) => {
      const user = userEvent.setup();
      render(
        <AiChatInput
          id='work-surface-input'
          surface='work-surface'
          value='Draft a hero'
          onValueChange={vi.fn()}
          onSubmit={vi.fn()}
          actionLeading={<button type='button'>Model</button>}
          {...editorProps}
        />,
      );
      const input = screen.getByRole('textbox', { name: 'Ask AI' });
      const focused = () => input.contains(document.activeElement);

      await user.click(screen.getByRole('region', { name: 'AI prompt' }));
      expect(focused()).toBe(true);
      if (input instanceof HTMLTextAreaElement)
        expect(input.selectionStart).toBe('Draft a hero'.length);

      await user.click(screen.getByRole('button', { name: 'Model' }));
      expect(focused()).toBe(false);
      await user.click(document.body);
      expect(focused()).toBe(false);
    },
  );

  it('keeps floating attachment previews usable, compact, and wired to their actions', async () => {
    const user = userEvent.setup();
    const onAddAttachments = vi.fn();
    const onRemoveAttachment = vi.fn();
    const longName = 'very-long-product-requirements-document.md';
    const attachments: readonly AiAttachmentRef[] = [
      ...ATTACHMENTS,
      {
        id: 'attachment-long-file',
        path: `/Users/test/Desktop/${longName}`,
        name: longName,
        kind: 'file',
      },
    ];
    const onSubmit = vi.fn();
    const { rerender } = render(
      <Harness
        onSubmit={onSubmit}
        attachments={attachments}
        onAddAttachments={onAddAttachments}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    const image = screen.getByRole<HTMLImageElement>('img', {
      name: 'hero.png',
    });
    expect(image.src).toBe('asset://hero');
    expect(image.classList.contains('size-[84px]')).toBe(true);
    const imageTile = Array.from(
      screen.getByLabelText('Attached files').children,
    ).find((tile) => tile.contains(image));
    expect(imageTile?.classList.contains('border')).toBe(true);
    expect(imageTile?.classList.contains('border-border/60')).toBe(true);
    expect(screen.getByText('brief.md')).toBeTruthy();
    const label = screen.getByText(longName);
    const tile = Array.from(
      screen.getByLabelText('Attached files').children,
    ).find((child) => child.contains(label));
    expect(tile?.classList.contains('size-[84px]')).toBe(true);
    expect(tile?.classList.contains('border')).toBe(true);
    expect(tile?.classList.contains('border-border/60')).toBe(true);
    expect(label.classList.contains('w-full')).toBe(true);
    expect(label.classList.contains('truncate')).toBe(true);
    expect(label.classList.contains('text-center')).toBe(true);
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(input.classList.contains('pl-10')).toBe(false);
    expect(input.classList.contains('pr-10')).toBe(false);
    expect(input.classList.contains('pb-10')).toBe(false);
    expect(
      screen.getByLabelText('Attached files').classList.contains('h-[84px]'),
    ).toBe(true);
    expect(
      screen
        .getByRole('region', { name: 'AI prompt' })
        .classList.contains('min-h-[192px]'),
    ).toBe(true);

    await user.click(
      screen.getByRole('button', { name: 'Open image: hero.png' }),
    );
    expect(
      within(screen.getByRole('dialog', { name: 'hero.png' }))
        .getByRole('img')
        .getAttribute('src'),
    ).toBe('asset://hero');
    await user.click(
      screen.getByRole('button', { name: 'Close image preview' }),
    );

    await user.click(screen.getByRole('button', { name: 'Remove hero.png' }));
    expect(onRemoveAttachment).toHaveBeenCalledWith('attachment-image');

    const addAttachments = screen.getByRole('button', {
      name: 'Add attachments',
    });
    expect(addAttachments.classList.contains('rounded-[12px]')).toBe(true);
    await user.click(addAttachments);
    expect(onAddAttachments).toHaveBeenCalledOnce();

    rerender(<Harness onSubmit={onSubmit} attachments={attachments} />);
    expect(
      screen.queryByRole('button', { name: 'Remove hero.png' }),
    ).toBeNull();

    fireEvent.error(screen.getByRole('img', { name: 'hero.png' }));
    expect(screen.queryByRole('img', { name: 'hero.png' })).toBeNull();
    expect(
      screen.getByRole('img', { name: 'Image file hero.png' }),
    ).toBeTruthy();
  });

  it('keeps the work-surface composer stable through hint and attachment changes', async () => {
    const user = userEvent.setup();
    const onAddAttachments = vi.fn();
    const onRemoveAttachment = vi.fn();
    const props = {
      id: 'work-surface-input',
      onValueChange: () => undefined,
      onSubmit: () => undefined,
      surface: 'work-surface' as const,
      placeholder: 'What do you want to create?',
      focusHint: '⌘E to focus',
      onAddAttachments,
      onRemoveAttachment,
    };
    const { rerender } = render(<AiChatInput {...props} value='' />);
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(input.getAttribute('placeholder')).toBe(props.placeholder);
    expect(screen.getByText(props.focusHint)).toBeTruthy();
    expect(screen.queryByLabelText('Attached files')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Add images or files' }),
    );
    expect(onAddAttachments).toHaveBeenCalledOnce();

    rerender(<AiChatInput {...props} value='Unsent draft' />);
    expect(screen.queryByText(props.focusHint)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBe(input);

    rerender(<AiChatInput {...props} value='' />);
    expect(screen.getByText(props.focusHint)).toBeTruthy();

    rerender(<AiChatInput {...props} value='' attachments={ATTACHMENTS} />);
    const chips = screen.getByRole('list', { name: 'Attached files' });
    // Each chip is a thumbnail marked #n, named by its attachment.
    expect(within(chips).getByText('#1')).toBeTruthy();
    expect(within(chips).getByText('#2')).toBeTruthy();
    expect(
      within(chips).getByRole('button', { name: 'Preview hero.png' }),
    ).toBeTruthy();
    expect(
      within(chips).getByRole('button', { name: 'Preview brief.md' }),
    ).toBeTruthy();
    await user.click(
      within(chips).getByRole('button', { name: 'Remove brief.md' }),
    );
    expect(onRemoveAttachment).toHaveBeenCalledWith('attachment-file');
  });

  it('orders composer actions, keeps composition in the draft and sends trimmed text', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness
        onSubmit={onSubmit}
        actionLeading={<span data-testid='leading-control'>Model</span>}
      />,
    );
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const actions = screen.getByRole('group', { name: 'Composer actions' });
    const leading = screen.getByTestId('leading-control');
    expect(Array.from(actions.children)).toEqual([leading, send]);
    expect(actions.parentElement?.classList.contains('justify-between')).toBe(
      true,
    );
    expect(actions.classList.contains('min-w-0')).toBe(true);

    const composer = screen.getByRole('region', { name: 'AI prompt' });
    expect(composer.classList.contains('focus-within:ring-1')).toBe(true);
    expect(composer.classList.contains('focus-within:ring-foreground/15')).toBe(
      true,
    );
    expect(composer.style.borderRadius).toBe('12px');
    expect(send.classList.contains('rounded-[12px]')).toBe(true);
    expect(input.classList.contains('text-title')).toBe(true);
    expect(input.classList.contains('text-label')).toBe(false);

    expect(send.disabled).toBe(true);
    expect(send.classList.contains('disabled:opacity-50')).toBe(false);
    expect(send.classList.contains('disabled:bg-[var(--panel-input-bg)]')).toBe(
      true,
    );
    expect(send.classList.contains('disabled:text-foreground/35')).toBe(true);
    expect(send.classList.contains('disabled:opacity-100')).toBe(true);
    const icon = send.querySelector('svg');
    expect(icon?.getAttribute('width')).toBe('16');
    expect(icon?.getAttribute('stroke-width')).toBe('1.5');
    expect(icon?.querySelector('path')?.getAttribute('d')).toBe(
      'M9 6L15 12L9 18',
    );

    await user.type(input, 'Line one');
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
    });
    fireEvent.compositionEnd(input);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe('Line one');

    await user.keyboard('{Shift>}{Enter}{/Shift}');
    await user.type(input, 'Line two');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe('Line one\nLine two');
    await user.clear(input);
    expect(input.value).toBe('');
    expect(send.disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(input, '   ');

    expect(send.disabled).toBe(true);
    await user.click(send);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(input, 'Polish spacing  ');
    expect(send.disabled).toBe(false);
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenNthCalledWith(1, 'Polish spacing');
    expect(input.value).toBe('');

    await user.type(input, '  Polish spacing  ');
    await user.click(send);
    expect(onSubmit).toHaveBeenNthCalledWith(2, 'Polish spacing');
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(input.value).toBe('');
  });

  it.each(['floating', 'work-surface'] as const)(
    'uses one action for stopping or sending a running %s draft',
    async (surface) => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      const onStop = vi.fn();
      render(
        <Harness
          onSubmit={onSubmit}
          action='stop'
          onStop={onStop}
          surface={surface}
        />,
      );
      const actions = screen.getByRole('group', { name: 'Composer actions' });
      const action = within(actions).getByRole('button', {
        name: 'Stop generation',
      });
      const input = screen.getByRole('textbox', { name: 'Ask AI' });
      expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
      expect(action).toHaveProperty('disabled', false);
      expect(action.classList.contains('rounded-[12px]')).toBe(true);
      expect(
        action.firstElementChild?.classList.contains('rounded-[2px]'),
      ).toBe(true);
      await user.click(input);
      await user.keyboard('{Enter}');
      expect(onSubmit).not.toHaveBeenCalled();
      expect(onStop).not.toHaveBeenCalled();

      await user.click(action);
      expect(onStop).toHaveBeenCalledOnce();
      await user.type(input, '   ');
      expect(within(actions).getAllByRole('button')).toEqual([action]);
      expect(action.getAttribute('aria-label')).toBe('Stop generation');
      await user.type(input, 'Follow-up');
      expect(within(actions).getAllByRole('button')).toEqual([action]);
      expect(action.getAttribute('aria-label')).toBe('Send');
      expect(
        screen.queryByRole('button', { name: 'Stop generation' }),
      ).toBeNull();
      await user.click(action);
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith('Follow-up');
      expect(onStop).toHaveBeenCalledOnce();
      expect(within(actions).getAllByRole('button')).toEqual([action]);
      expect(action.getAttribute('aria-label')).toBe('Stop generation');
      await user.type(input, 'Another draft');
      await user.clear(input);
      expect(within(actions).getAllByRole('button')).toEqual([action]);
      expect(action.getAttribute('aria-label')).toBe('Stop generation');
    },
  );

  it('sends an attachment-only draft both before and during a run', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    const { rerender } = render(
      <Harness onSubmit={onSubmit} attachments={ATTACHMENTS} />,
    );
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toHaveProperty('disabled', false);
    expect(send.classList.contains('bg-app-inverted')).toBe(true);
    await user.click(send);
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('');

    rerender(
      <Harness
        onSubmit={onSubmit}
        action='stop'
        onStop={onStop}
        attachments={ATTACHMENTS}
      />,
    );
    const actions = screen.getByRole('group', { name: 'Composer actions' });
    const runningSend = within(actions).getByRole('button', { name: 'Send' });
    expect(within(actions).getAllByRole('button')).toEqual([runningSend]);
    await user.click(runningSend);
    expect(onSubmit.mock.calls).toEqual([[''], ['']]);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('recalls the previous prompt with ArrowUp only from an empty composer', () => {
    const onValueChange = vi.fn();
    const view = render(
      <AiChatInput
        id='test-ai-input'
        value=''
        previousValue='Previous prompt'
        onValueChange={onValueChange}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Ask AI' });

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(onValueChange).toHaveBeenCalledWith('Previous prompt');

    onValueChange.mockClear();
    view.rerender(
      <AiChatInput
        id='test-ai-input'
        value='Current draft'
        previousValue='Previous prompt'
        onValueChange={onValueChange}
      />,
    );
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('cancels a running action only after two Escape presses', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    render(
      <AiChatInput
        id='test-ai-input'
        value=''
        onValueChange={vi.fn()}
        action='stop'
        onStop={onStop}
        cancelOnDoubleEscape
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Ask AI' });

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onStop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('sends the head of the queue now on Enter in an empty composer while a turn runs', () => {
    const onSendNow = vi.fn();
    const onSubmit = vi.fn();
    const props = {
      id: 'test-ai-input',
      onValueChange: vi.fn(),
      onSubmit,
      action: 'stop' as const,
      onStop: vi.fn(),
      onSendNow,
    };
    const { rerender } = render(<AiChatInput {...props} value='' canSendNow />);
    const input = () => screen.getByRole('textbox', { name: 'Ask AI' });

    fireEvent.keyDown(input(), { key: 'Enter', code: 'Enter' });
    expect(onSendNow).toHaveBeenCalledOnce();
    // A held key and IME composition never force a message.
    fireEvent.keyDown(input(), { key: 'Enter', code: 'Enter', repeat: true });
    fireEvent.keyDown(input(), {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
    });
    expect(onSendNow).toHaveBeenCalledOnce();

    // Nothing queued: an empty Enter does nothing.
    rerender(<AiChatInput {...props} value='' canSendNow={false} />);
    fireEvent.keyDown(input(), { key: 'Enter', code: 'Enter' });
    expect(onSendNow).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();

    // Text still queues on Enter; Cmd/Ctrl+Enter sends it now.
    rerender(<AiChatInput {...props} value='Make it blue' canSendNow />);
    fireEvent.keyDown(input(), { key: 'Enter', code: 'Enter' });
    expect(onSubmit).toHaveBeenLastCalledWith('Make it blue');
    fireEvent.keyDown(input(), { key: 'Enter', code: 'Enter', metaKey: true });
    expect(onSubmit).toHaveBeenLastCalledWith('Make it blue', 'now');
    fireEvent.keyDown(input(), { key: 'Enter', code: 'Enter', ctrlKey: true });
    expect(onSubmit).toHaveBeenLastCalledWith('Make it blue', 'now');
    expect(onSendNow).toHaveBeenCalledOnce();
  });

  it('disables both accessible submission controls and refuses programmatic submission', () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} disabled />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });

    expect(input.disabled).toBe(true);
    expect(send.disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'Another draft' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    fireEvent.click(send);

    expect(onSubmit).not.toHaveBeenCalled();
  });
});
