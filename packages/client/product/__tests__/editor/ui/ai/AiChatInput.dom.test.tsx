import { useState } from 'react';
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
  onAddAttachments,
  onRemoveAttachment,
}: {
  onSubmit: (value: string) => void;
  disabled?: boolean;
  action?: 'send' | 'stop';
  onStop?: () => void;
  surface?: 'floating' | 'work-surface';
  attachments?: readonly AiAttachmentRef[];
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
  it('shows a focus ring around the prompt composer', () => {
    render(<Harness onSubmit={vi.fn()} />);

    const prompt = screen.getByRole('region', { name: 'AI prompt' });
    expect(prompt.classList.contains('focus-within:ring-1')).toBe(true);
    expect(prompt.classList.contains('focus-within:ring-foreground/15')).toBe(
      true,
    );
    expect(prompt.style.borderRadius).toBe('12px');
    expect(
      screen
        .getByRole('button', { name: 'Send' })
        .classList.contains('rounded-[12px]'),
    ).toBe(true);
  });

  it('shows the focus shortcut only while the prompt is empty', () => {
    const props = {
      id: 'test-ai-input',
      surface: 'work-surface' as const,
      focusHint: '⌘E to focus',
      onValueChange: vi.fn(),
    };
    const view = render(<AiChatInput {...props} value='' />);
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(screen.queryByText(props.focusHint)).not.toBeNull();

    view.rerender(<AiChatInput {...props} value='Unsent draft' />);
    expect(screen.queryByText(props.focusHint)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBe(input);

    view.rerender(<AiChatInput {...props} value='' />);
    expect(screen.queryByText(props.focusHint)).not.toBeNull();
  });

  it('uses the shared 14px title size for prompt text and its placeholder', () => {
    render(<Harness onSubmit={vi.fn()} />);

    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(input.classList.contains('text-title')).toBe(true);
    expect(input.classList.contains('text-label')).toBe(false);
  });

  it('shows attachment previews and forwards their composer actions', async () => {
    const user = userEvent.setup();
    const onAddAttachments = vi.fn();
    const onRemoveAttachment = vi.fn();
    render(
      <Harness
        onSubmit={vi.fn()}
        attachments={ATTACHMENTS}
        onAddAttachments={onAddAttachments}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    const image = screen.getByRole<HTMLImageElement>('img', {
      name: 'hero.png',
    });
    expect(image.src).toBe('asset://hero');
    expect(image.classList.contains('size-[84px]')).toBe(true);
    // The tile is the box around the tooltip trigger that holds the picture.
    const imageTile = image.closest('[data-tooltip-trigger]')?.parentElement;
    expect(imageTile?.classList.contains('border')).toBe(true);
    expect(imageTile?.classList.contains('border-border/60')).toBe(true);
    expect(screen.getByText('brief.md')).toBeTruthy();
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
  });

  it('lays the work-surface composer out with its own placeholder, chips and labelled add control', async () => {
    const user = userEvent.setup();
    const onAddAttachments = vi.fn();
    const onRemoveAttachment = vi.fn();
    const view = render(
      <AiChatInput
        id='work-surface-input'
        value=''
        onValueChange={() => undefined}
        onSubmit={() => undefined}
        surface='work-surface'
        placeholder='What do you want to create?'
        attachments={[]}
        onAddAttachments={onAddAttachments}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );
    expect(
      screen
        .getByRole('textbox', { name: 'Ask AI' })
        .getAttribute('placeholder'),
    ).toBe('What do you want to create?');
    expect(screen.queryByLabelText('Attached files')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Add images or files' }),
    );
    expect(onAddAttachments).toHaveBeenCalledOnce();

    view.rerender(
      <AiChatInput
        id='work-surface-input'
        value=''
        onValueChange={() => undefined}
        onSubmit={() => undefined}
        surface='work-surface'
        attachments={ATTACHMENTS}
        onAddAttachments={onAddAttachments}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );
    const chips = screen.getByRole('list', { name: 'Attached files' });
    // Each chip is a thumbnail marked #n, named by its attachment.
    expect(within(chips).getByText('#1')).toBeTruthy();
    expect(within(chips).getByText('#2')).toBeTruthy();
    expect(
      within(chips).getByRole('button', { name: 'Remove hero.png' }),
    ).toBeTruthy();
    await user.click(
      within(chips).getByRole('button', { name: 'Remove brief.md' }),
    );
    expect(onRemoveAttachment).toHaveBeenCalledWith('attachment-file');
  });

  it('renders a long file name as a square, single-line attachment tile', () => {
    const longName = 'very-long-product-requirements-document.md';
    render(
      <Harness
        onSubmit={vi.fn()}
        attachments={[
          {
            id: 'attachment-long-file',
            path: `/Users/test/Desktop/${longName}`,
            name: longName,
            kind: 'file',
          },
        ]}
      />,
    );

    const label = screen.getByText(longName);
    const tile = label.parentElement?.parentElement;
    expect(tile?.classList.contains('size-[84px]')).toBe(true);
    expect(tile?.classList.contains('border')).toBe(true);
    expect(tile?.classList.contains('border-border/60')).toBe(true);
    expect(label.classList.contains('w-full')).toBe(true);
    expect(label.classList.contains('truncate')).toBe(true);
    expect(label.classList.contains('text-center')).toBe(true);
  });

  it('enables the primary Send action when attachments are the only content', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} attachments={ATTACHMENTS} />);

    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });
    expect(send.disabled).toBe(false);
    expect(send.classList.contains('bg-app-inverted')).toBe(true);

    await user.click(send);
    expect(onSubmit).toHaveBeenCalledWith('');
  });

  it('does not render inactive attachment removal controls without a removal handler', () => {
    render(<Harness onSubmit={vi.fn()} attachments={ATTACHMENTS} />);

    expect(
      screen.queryByRole('button', { name: 'Remove hero.png' }),
    ).toBeNull();
  });

  it('falls back to an image-file indicator when a preview cannot load', () => {
    render(<Harness onSubmit={vi.fn()} attachments={ATTACHMENTS} />);

    fireEvent.error(screen.getByRole('img', { name: 'hero.png' }));

    expect(screen.queryByRole('img', { name: 'hero.png' })).toBeNull();
    expect(
      screen.getByRole('img', { name: 'Image file hero.png' }),
    ).toBeTruthy();
  });

  it('keeps the textarea padding-free when the attachment picker is available', () => {
    render(<Harness onSubmit={vi.fn()} onAddAttachments={vi.fn()} />);

    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(input.classList.contains('pl-10')).toBe(false);
    expect(input.classList.contains('pr-10')).toBe(false);
    expect(input.classList.contains('pb-10')).toBe(false);
  });

  it('submits a trimmed prompt with Enter and lets the owner clear it', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, '  Polish spacing  {Enter}');

    expect(onSubmit).toHaveBeenCalledWith('Polish spacing');
    expect(input.value).toBe('');
  });

  it('keeps Shift+Enter as a textarea newline', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, 'Line one');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    await user.type(input, 'Line two');

    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe('Line one\nLine two');
  });

  it('does not submit Enter while an IME composition is active', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, 'Polish spacing');
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
    });
    fireEvent.compositionEnd(input);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe('Polish spacing');
  });

  it('trims a prompt sent by button and lets the owner clear it', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, '  Polish spacing  ');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmit).toHaveBeenCalledWith('Polish spacing');
    expect(input.value).toBe('');
  });

  it('disables Send for blank and whitespace-only prompts without attachments', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });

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

    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), '   ');

    expect(send.disabled).toBe(true);
    await user.click(send);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('enables Send after the prompt contains text', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      '  Polish spacing',
    );

    expect(send.disabled).toBe(false);
  });

  it('renders Stop as the primary action without submitting from Enter', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    render(
      <AiChatInput
        id='test-ai-input'
        value=''
        onValueChange={vi.fn()}
        onSubmit={onSubmit}
        action='stop'
        onStop={onStop}
      />,
    );

    await user.click(screen.getByRole('textbox', { name: 'Ask AI' }));
    await user.keyboard('{Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    const stop = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Stop generation',
    });
    expect(stop.disabled).toBe(false);
    expect(stop.classList.contains('rounded-[12px]')).toBe(true);
    expect(stop.firstElementChild?.classList.contains('rounded-[2px]')).toBe(
      true,
    );

    await user.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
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

  it('uses only Send while running with attachments and no text', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    render(
      <Harness
        onSubmit={onSubmit}
        action='stop'
        onStop={onStop}
        attachments={ATTACHMENTS}
      />,
    );
    const actions = screen.getByRole('group', { name: 'Composer actions' });
    const send = within(actions).getByRole('button', { name: 'Send' });
    expect(within(actions).getAllByRole('button')).toEqual([send]);
    await user.click(send);
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('');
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

  it('places a leading control immediately before the primary action', () => {
    render(
      <AiChatInput
        id='test-ai-input'
        value=''
        onValueChange={vi.fn()}
        actionLeading={<span data-testid='leading-control'>Model</span>}
      />,
    );
    const actions = screen.getByRole('group', { name: 'Composer actions' });
    const leading = screen.getByTestId('leading-control');
    const send = screen.getByRole('button', { name: 'Send' });

    expect(Array.from(actions.children)).toEqual([leading, send]);
    expect(actions.parentElement?.classList.contains('justify-between')).toBe(
      true,
    );
    expect(actions.classList.contains('min-w-0')).toBe(true);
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
