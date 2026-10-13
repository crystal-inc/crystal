import { browser } from '@wdio/globals';
import type { Keyboard } from './keyboard.ts';

export const KEYBOARD_FOCUS_TARGET_QUESTION = 'keyboard-focus-target';

/** A text field can receive focus through native Tab navigation. */
export async function canFocusControlWithKeyboard(
  element: WebdriverIO.Element,
): Promise<boolean> {
  const eligible: unknown = await element.execute(
    (control, _question: string) =>
      (control instanceof HTMLTextAreaElement ||
        (control instanceof HTMLInputElement &&
          [
            'text',
            'search',
            'number',
            'email',
            'url',
            'tel',
            'password',
          ].includes(control.type))) &&
      control.tabIndex >= 0 &&
      !control.matches(':disabled')
        ? true
        : false,
    KEYBOARD_FOCUS_TARGET_QUESTION,
  );
  if (typeof eligible !== 'boolean')
    throw new Error('Keyboard focus eligibility must be boolean');
  return eligible;
}

/** Observe the tab order, then use real keys until the requested field owns focus. */
export async function focusControlWithKeyboard(
  element: WebdriverIO.Element,
  keyboard: Pick<Keyboard, 'press'>,
  navigation: Readonly<{ next: string; previous: string }>,
): Promise<void> {
  const observe = () =>
    browser.execute((target: HTMLElement) => {
      if (!target.isConnected)
        throw new Error('Keyboard focus target disappeared');
      const focusable = Array.from(
        document.querySelectorAll<HTMLElement>(
          'input,textarea,select,button,a[href],[tabindex]',
        ),
      ).filter(
        (control) =>
          control.tabIndex >= 0 &&
          !control.matches(':disabled') &&
          !control.closest('[inert]') &&
          control.getClientRects().length > 0 &&
          !['hidden', 'collapse'].includes(
            getComputedStyle(control).visibility,
          ),
      );
      focusable.sort((a, b) => {
        const rank = (control: HTMLElement) =>
          control.tabIndex > 0 ? control.tabIndex : Infinity;
        return rank(a) === rank(b) ? 0 : rank(a) - rank(b);
      });
      const targetIndex = focusable.indexOf(target);
      if (targetIndex < 0)
        throw new Error('Control is not in the keyboard tab order');
      return {
        focused: document.activeElement === target,
        count: focusable.length,
        targetIndex,
        activeIndex: focusable.findIndex(
          (control) => control === document.activeElement,
        ),
      };
    }, element);
  const initial = await observe();
  if (initial.focused) return;
  const { count, targetIndex, activeIndex } = initial;
  const forward =
    activeIndex < 0
      ? targetIndex + 1
      : (targetIndex - activeIndex + count) % count;
  const backward =
    activeIndex < 0
      ? count - targetIndex
      : (activeIndex - targetIndex + count) % count;
  const chord = forward <= backward ? navigation.next : navigation.previous;
  // A single cycle covers the observed candidates. Check actual focus after
  // each key because radio groups and focus-triggered editing can change stops.
  for (let step = 0; step < count + 1; step++) {
    await keyboard.press(chord);
    if ((await observe()).focused) return;
  }
  throw new Error(
    'Keyboard navigation did not focus control after one tab cycle',
  );
}
