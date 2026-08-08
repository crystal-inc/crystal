/**
 * Padding shorthand commit path:
 *   - Valid input ("16 8") → onCommit called with expanded sides; draft cleared.
 *   - Invalid input ("abc") → onCommit NOT called; draft preserved; the input
 *     marks itself invalid (`aria-invalid`) + tooltip carries the parse error
 *     so the user can correct the typo instead of losing their input.
 *   - Re-typing after an error clears the invalid state (revalidated on next commit).
 *   - Escape discards draft + clears error without committing.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import type { LayoutConfig } from '@repo/engine/layout';
import { renderWithDoc } from '../../../_test-utils';
import { PaddingShorthandInput } from '@/features/editor/ui/properties/inputs/PaddingShorthandInput';

const BASE: LayoutConfig = {
  mode: 'horizontal',
  gap: 0,
  paddingTop: 16,
  paddingRight: 16,
  paddingBottom: 16,
  paddingLeft: 16,
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  itemReverseZIndex: false,
  widthSizing: 'fixed',
  heightSizing: 'fixed',
};

describe('PaddingShorthandInput — commit / error UX', () => {
  afterEach(() => cleanup());

  it('valid "16 8" commits expanded sides and clears the draft', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(
      <PaddingShorthandInput layout={BASE} onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Padding shorthand') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('16 8');
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledWith({
      paddingTop: 16,
      paddingRight: 8,
      paddingBottom: 16,
      paddingLeft: 8,
    });
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });

  it('invalid "abc" preserves the draft and marks the input invalid', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(
      <PaddingShorthandInput layout={BASE} onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Padding shorthand') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('abc');
    await user.keyboard('{Enter}');

    // Critical bug guard: onCommit must NOT fire on parse error,
    // and the typed value must remain so the user can fix it.
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe('abc');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    // The tooltip carries the parse error message verbatim.
    expect(input.getAttribute('title')).toMatch(/Invalid number|values must be|Expected/i);
  });

  it('typing after an error clears the invalid state (revalidates on next commit)', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(
      <PaddingShorthandInput layout={BASE} onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Padding shorthand') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('abc');
    await user.keyboard('{Enter}');
    expect(input.getAttribute('aria-invalid')).toBe('true');

    // Replace with valid input — error indicator should clear on the next keystroke.
    await user.click(input);
    await user.clear(input);
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await user.keyboard('12');
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledWith({
      paddingTop: 12,
      paddingRight: 12,
      paddingBottom: 12,
      paddingLeft: 12,
    });
  });

  it('Escape discards the draft and reverts to layout value without committing', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(
      <PaddingShorthandInput layout={BASE} onCommit={onCommit} />,
    );

    const input = screen.getByLabelText('Padding shorthand') as HTMLInputElement;
    await user.click(input);
    await user.clear(input);
    await user.keyboard('99');
    await user.keyboard('{Escape}');

    expect(onCommit).not.toHaveBeenCalled();
    // After cancel, the field reverts to the layout's serialized value (16 = uniform).
    expect(input.value).toBe('16');
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });
});
