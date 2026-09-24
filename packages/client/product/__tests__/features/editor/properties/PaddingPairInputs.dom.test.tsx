import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { PaddingPairInputs } from '@/features/editor/ui/properties/inputs/PaddingPairInputs';
import { MIXED } from '@/features/editor/core/utils/mixed';

afterEach(() => cleanup());

describe('PaddingPairInputs', () => {
  it('shows two values when opposite sides match and commits each pair independently', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(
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
  });

  it('marks only the unequal or mixed pair as Mixed and can unify it', async () => {
    const onCommit = vi.fn();
    const { user } = await renderWithDoc(
      <PaddingPairInputs
        layout={{
          paddingLeft: 8,
          paddingRight: 16,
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
    expect(horizontal.placeholder).toBe('Mixed');
    expect(vertical.value).toBe('12');

    await user.type(horizontal, '20{Enter}');
    expect(onCommit).toHaveBeenCalledExactlyOnceWith({ left: 20, right: 20 });
  });

  it('marks both pairs Mixed when selected nodes differ by each pair', async () => {
    const onCommit = vi.fn();
    await renderWithDoc(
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
