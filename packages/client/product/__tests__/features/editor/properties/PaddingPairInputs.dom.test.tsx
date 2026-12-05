import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { PaddingPairInputs } from '@/features/editor/ui/properties/inputs/PaddingPairInputs';
import { MIXED } from '@/features/editor/core/utils/mixed';

afterEach(() => cleanup());

describe('PaddingPairInputs', () => {
  it('commits equal pairs independently and leaves unequal pairs intact on focus', async () => {
    const onCommit = vi.fn();
    const { user, rerender } = await renderWithDoc(
      <PaddingPairInputs
        layout={{
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 12,
          paddingBottom: 12,
        }}
        onCommit={onCommit}
      />,
    );

    const horizontal = screen.getByRole('textbox', {
      name: 'Padding left and right',
    }) as HTMLInputElement;
    const vertical = screen.getByRole('textbox', {
      name: 'Padding top and bottom',
    }) as HTMLInputElement;
    expect(horizontal.value).toBe('8');
    expect(vertical.value).toBe('12');

    await user.hover(horizontal);
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toBe('padding left/right');
    await user.unhover(horizontal);
    await user.hover(vertical);
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toBe('padding top/bottom');

    await user.click(horizontal);
    const horizontalEdit = screen.getByRole('textbox', {
      name: 'Padding left and right',
    });
    await user.clear(horizontalEdit);
    await user.type(horizontalEdit, '24{Enter}');
    expect(onCommit).toHaveBeenCalledWith({ left: 24, right: 24 });
    expect(onCommit).toHaveBeenCalledTimes(1);

    await user.click(vertical);
    const verticalEdit = screen.getByRole('textbox', {
      name: 'Padding top and bottom',
    });
    await user.clear(verticalEdit);
    await user.type(verticalEdit, '32{Enter}');
    expect(onCommit).toHaveBeenLastCalledWith({ top: 32, bottom: 32 });
    expect(onCommit).toHaveBeenCalledTimes(2);

    onCommit.mockClear();
    rerender(
      <PaddingPairInputs
        key='unequal'
        layout={{
          paddingLeft: 8,
          paddingRight: 16,
          paddingTop: 12,
          paddingBottom: 20,
        }}
        onCommit={onCommit}
      />,
    );

    const unequalHorizontal = screen.getByRole('textbox', {
      name: 'Padding left and right',
    }) as HTMLInputElement;
    const unequalVertical = screen.getByRole('textbox', {
      name: 'Padding top and bottom',
    }) as HTMLInputElement;
    expect(unequalHorizontal.value).toBe('8, 16');
    expect(unequalVertical.value).toBe('12, 20');

    await user.click(unequalHorizontal);
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Padding left and right',
        }) as HTMLInputElement
      ).value,
    ).toBe('8');
    await user.tab();
    expect(onCommit).not.toHaveBeenCalled();
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Padding left and right',
        }) as HTMLInputElement
      ).value,
    ).toBe('8, 16');

    await user.click(unequalHorizontal);
    await user.clear(
      screen.getByRole('textbox', { name: 'Padding left and right' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Padding left and right' }),
      '20{Enter}',
    );
    expect(onCommit).toHaveBeenCalledExactlyOnceWith({ left: 20, right: 20 });
  });

  it('rounds imported fractional padding and displays both pairs as Mixed after selection changes', async () => {
    // Imported web pages carry float noise such as 56.0001 / 56.0002 and a
    // bottom of 3/8192; the pair must read like every other field.
    const { rerender } = await renderWithDoc(
      <PaddingPairInputs
        layout={{
          paddingLeft: 56.00012923339844,
          paddingRight: 56.000244140625,
          paddingTop: 14,
          paddingBottom: 0.0003662109375,
        }}
        onCommit={vi.fn()}
      />,
    );
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Padding left and right',
        }) as HTMLInputElement
      ).value,
    ).toBe('56');
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Padding top and bottom',
        }) as HTMLInputElement
      ).value,
    ).toBe('14, 0');

    const onCommit = vi.fn();
    rerender(
      <PaddingPairInputs
        layout={{
          paddingLeft: MIXED,
          paddingRight: 8,
          paddingTop: 12,
          paddingBottom: MIXED,
        }}
        onCommit={onCommit}
      />,
    );
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Padding left and right',
        }) as HTMLInputElement
      ).placeholder,
    ).toBe('Mixed');
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Padding top and bottom',
        }) as HTMLInputElement
      ).placeholder,
    ).toBe('Mixed');
  });
});
