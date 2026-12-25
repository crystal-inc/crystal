import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Picks one option of a select the way a person does: opens it, then presses the option. */
export async function chooseOption(
  user: UserEvent,
  select: HTMLElement,
  name: string,
): Promise<void> {
  await user.click(select);
  const listbox = await screen.findByRole('listbox');
  await user.click(within(listbox).getByRole('option', { name }));
}
