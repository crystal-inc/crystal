import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { TokenValue } from '@repo/engine/tokens';
import { ValueInputSwitch } from '@/features/tokens/shared/components/ValueInputSwitch';
import { renderWithDoc } from '../../../_test-utils';
import { chooseOption } from '../../../_helpers/chooseOption';

afterEach(cleanup);

function Typography() {
  const [value, setValue] = useState<TokenValue>({
    type: 'typography',
    parts: {
      fontFamily: 'Inter',
      fontSize: '16',
      fontWeight: '400',
      lineHeight: '24',
      letterSpacing: '0',
      textCase: '{case.upper}',
    },
  });
  return (
    <>
      <ValueInputSwitch type='typography' value={value} onChange={setValue} />
      <output aria-label='Authored typography'>{JSON.stringify(value)}</output>
    </>
  );
}

it('displays a referenced enum part and lets the user replace it with a literal option', async () => {
  const { user } = await renderWithDoc(<Typography />);
  expect(screen.queryByRole('combobox', { name: 'Text case' })).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Show advanced typography options' }),
  );
  const input = screen.getByRole('combobox', { name: 'Text case' });
  expect(input.textContent).toBe('{case.upper}');
  await chooseOption(user, input, 'lower');
  expect(input.textContent).toBe('lower');
  expect(
    screen.getByRole('status', { name: 'Authored typography' }).textContent,
  ).toContain('"textCase":"lower"');
});
