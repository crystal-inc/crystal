import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  attachments = [],
  onAddAttachments,
  onRemoveAttachment,
}: {
  onSubmit: (value: string) => void;
  disabled?: boolean;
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
      autoFocus
      attachments={attachments}
      onAddAttachments={onAddAttachments}
      onRemoveAttachment={onRemoveAttachment}
    />
  );
}

afterEach(() => cleanup());

describe('AiChatInput', () => {
  it('shows a focus ring around the prompt composer', () => {
    render(<Harness onSubmit={vi.fn()} />);

    const prompt = screen.getByRole('region', { name: 'AI prompt' });
    expect(prompt.classList.contains('focus-within:ring-2')).toBe(true);
    expect(prompt.classList.contains('focus-within:ring-primary/30')).toBe(
      true,
    );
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
    expect(image.parentElement?.classList.contains('border')).toBe(true);
    expect(
      image.parentElement?.classList.contains('border-border/60'),
    ).toBe(true);
    expect(screen.getByText('brief.md')).toBeTruthy();
    expect(
      screen
        .getByLabelText('Attached files')
        .classList.contains('h-[84px]'),
    ).toBe(true);
    expect(
      screen
        .getByRole('region', { name: 'AI prompt' })
        .classList.contains('h-[192px]'),
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Remove hero.png' }));
    expect(onRemoveAttachment).toHaveBeenCalledWith('attachment-image');

    await user.click(screen.getByRole('button', { name: 'Add attachments' }));
    expect(onAddAttachments).toHaveBeenCalledOnce();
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
    const tile = label.parentElement;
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
    expect(send.classList.contains('disabled:opacity-50')).toBe(true);
    expect(send.classList.contains('disabled:bg-app-control-hover')).toBe(
      false,
    );
    expect(send.classList.contains('disabled:opacity-100')).toBe(false);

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
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Stop generation',
      }).disabled,
    ).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Stop generation' }));
    expect(onStop).toHaveBeenCalledOnce();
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
