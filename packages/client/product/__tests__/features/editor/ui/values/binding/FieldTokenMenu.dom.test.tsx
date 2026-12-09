import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { FieldTokenMenu } from '@/features/editor/ui/values/binding/FieldTokenMenu';
import { renderWithDoc } from '../../../../../_test-utils';

afterEach(cleanup);

describe('<FieldTokenMenu>', () => {
  it('offers Bind token…, Create token from value and Copy value on right-click', async () => {
    const onBind = vi.fn();
    const onCreate = vi.fn();
    const { user } = await renderWithDoc(
      <FieldTokenMenu onBind={onBind} onCreate={onCreate} copyText='257'>
        <input aria-label='Width' />
      </FieldTokenMenu>,
    );
    const field = screen.getByLabelText('Width');

    await user.pointer({ keys: '[MouseRight]', target: field });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Bind token…' }),
    );
    expect(onBind).toHaveBeenCalledOnce();

    await user.pointer({ keys: '[MouseRight]', target: field });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Create token from value' }),
    );
    expect(onCreate).toHaveBeenCalledOnce();

    await user.pointer({ keys: '[MouseRight]', target: field });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Copy value' }),
    );
    await expect(navigator.clipboard.readText()).resolves.toBe('257');
  });

  it('disables what the field cannot offer', async () => {
    const { user } = await renderWithDoc(
      <FieldTokenMenu onBind={null} onCreate={null} copyText={null}>
        <input aria-label='Width' />
      </FieldTokenMenu>,
    );
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByLabelText('Width'),
    });
    for (const name of [
      'Bind token…',
      'Create token from value',
      'Copy value',
    ]) {
      const item = (await screen.findByRole('menuitem', {
        name,
      })) as HTMLButtonElement;
      expect(item.disabled).toBe(true);
    }
  });
});
