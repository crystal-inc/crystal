/** Test support: drive a Set's status control the way a user does. */
import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

export type SetStatusLabel = 'Enabled' | 'Reference only' | 'Disabled';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function setStatusButton(
  setName: string,
  scope: HTMLElement = document.body,
): HTMLElement {
  return within(scope).getByRole('button', {
    name: new RegExp(`^Status of ${escapeRegExp(setName)}: `),
  });
}

export async function chooseSetStatus(
  user: UserEvent,
  setName: string,
  status: SetStatusLabel,
  scope?: HTMLElement,
): Promise<void> {
  await user.click(setStatusButton(setName, scope));
  await user.click(await screen.findByRole('menuitem', { name: status }));
}
