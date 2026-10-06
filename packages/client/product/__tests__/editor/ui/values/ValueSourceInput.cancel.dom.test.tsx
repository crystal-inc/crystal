import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { ValueSourceInput } from '@/features/editor/ui/values/ValueSourceInput';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'brand.primary': {
        name: 'brand.primary',
        type: 'color',
        value: { type: 'color', source: '#3b5bfdff' },
      },
    },
  });
}

function Field(props: {
  onCommit: (text: string) => void;
  onCancel?: () => void;
}) {
  const [text, setText] = useState('16');
  return (
    <ValueSourceInput
      text={text}
      onTextChange={setText}
      onCommit={props.onCommit}
      {...(props.onCancel ? { onCancel: props.onCancel } : {})}
      ariaLabel='Value'
    />
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

afterEach(cleanup);

describe('ValueSourceInput — Escape', () => {
  it('calls onCancel instead of blurring, and never commits after it', async () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const { user } = await renderWithDoc(
      <Field onCommit={onCommit} onCancel={onCancel} />,
      { setup: seed },
    );
    const input = screen.getByRole('textbox', { name: 'Value' });
    await user.click(input);
    await user.clear(input);
    await user.type(input, '{{');
    expect(
      await screen.findByRole('button', { name: /brand\.primary/ }),
    ).toBeTruthy();

    // First Escape: only the suggestions go.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: /brand\.primary/ })).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(onCancel).not.toHaveBeenCalled();

    // Second Escape: the host cancels; nothing is committed afterwards.
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await settle();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('keeps blur-and-commit on Escape for hosts without onCancel', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(<Field onCommit={onCommit} />, {
      setup: seed,
    });
    const input = screen.getByRole('textbox', { name: 'Value' });
    await user.click(input);
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(input);
    await settle();
    expect(onCommit).toHaveBeenCalledWith('16');
  });
});
