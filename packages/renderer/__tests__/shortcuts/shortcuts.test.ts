import { describe, expect, it } from 'vitest';
import { KEYBOARD_SHORTCUTS } from '../../src/shortcuts/shortcuts';

describe('canvas keyboard shortcuts', () => {
  it('prevents the browser default when Delete or Backspace removes the selection', () => {
    const deletion = KEYBOARD_SHORTCUTS.find(
      ({ key }) =>
        Array.isArray(key) &&
        key.includes('delete') &&
        key.includes('backspace'),
    );

    expect(deletion).toBeDefined();
    expect(deletion?.preventDefault).not.toBe(false);
  });
});
