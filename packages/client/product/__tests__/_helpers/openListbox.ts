import { expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/**
 * Open the focused Select by keyboard and wait until focus is inside its list.
 * The list renders before focus moves into it, so a key sent in between reaches
 * the trigger and is lost.
 */
export async function openListboxByKeyboard(
  user: UserEvent,
): Promise<HTMLElement> {
  await user.keyboard('{Enter}');
  const listbox = await screen.findByRole('listbox');
  await waitFor(() =>
    expect(listbox.contains(document.activeElement)).toBe(true),
  );
  return listbox;
}
