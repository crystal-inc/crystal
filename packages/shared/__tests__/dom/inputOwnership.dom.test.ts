// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { isInputTarget, isInputOwnedEvent } from '../../src/dom/inputOwnership';

it('gives all native form controls and rich editor descendants their own input scope', () => {
  for (const type of [
    'text',
    'number',
    'email',
    'date',
    'checkbox',
    'radio',
    'range',
    'color',
    'file',
    'button',
  ]) {
    const input = document.createElement('input');
    input.type = type;
    expect(isInputTarget(input), type).toBe(true);
  }
  expect(isInputTarget(document.createElement('textarea'))).toBe(true);
  expect(isInputTarget(document.createElement('select'))).toBe(true);
  for (const mode of ['', 'true', 'plaintext-only']) {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', mode);
    const child = editor.appendChild(document.createElement('span'));
    expect(isInputTarget(child), mode).toBe(true);
  }
  const plain = document.createElement('div');
  plain.setAttribute('contenteditable', 'false');
  expect(isInputTarget(plain)).toBe(false);
  expect(isInputTarget(document.createElement('button'))).toBe(false);
});

it.each(['keydown', 'copy', 'cut', 'paste'])(
  'keeps a focused input as the owner of %s retargeted to document or window',
  (type) => {
    const input = document.createElement('input');
    document.body.append(input);
    try {
      input.focus();
      for (const target of [window, document]) {
        let owned = false;
        target.addEventListener(
          type,
          (event) => {
            owned = isInputOwnedEvent(event);
          },
          { once: true },
        );
        target.dispatchEvent(new Event(type, { cancelable: true }));
        expect(owned).toBe(true);
      }
      input.blur();
      expect(isInputOwnedEvent(new Event(type))).toBe(false);
    } finally {
      input.remove();
    }
  },
);
