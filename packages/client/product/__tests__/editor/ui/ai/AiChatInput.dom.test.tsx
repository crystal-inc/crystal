import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AiChatInput } from '@/features/editor/ui/ai';

function Harness({ onSubmit }: { onSubmit: (value: string) => void }) {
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
      autoFocus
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

  it('ignores an empty prompt', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);

    await user.keyboard('   {Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
  });
});
