// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOwnedKeyDown } from '../../src/react/useOwnedKeyDown';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function Editor({
  enabled = true,
  onAction,
}: {
  enabled?: boolean;
  onAction(event: KeyboardEvent): void;
}) {
  useOwnedKeyDown(
    (event) => (event.key === 'Backspace' ? () => onAction(event) : null),
    enabled,
  );
  return null;
}

it('claims the key before an earlier window shortcut and before executing the action', () => {
  const canvasShortcut = vi.fn();
  window.addEventListener('keydown', canvasShortcut);
  try {
    const onAction = vi.fn((event) =>
      expect(event.defaultPrevented).toBe(true),
    );
    render(createElement(Editor, { onAction }));
    const event = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    expect(onAction).toHaveBeenCalledOnce();
    expect(canvasShortcut).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('keydown', canvasShortcut);
  }
});

it('preserves native input ownership, including events retargeted to window', () => {
  const onAction = vi.fn();
  render(createElement(Editor, { onAction }));
  const input = document.createElement('input');
  document.body.append(input);
  input.focus();
  for (const target of [input, window]) {
    const event = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(onAction).not.toHaveBeenCalled();
});

it('leaves composition, consumed events and unmatched keys alone', () => {
  const onAction = vi.fn();
  render(createElement(Editor, { onAction }));
  for (const event of [
    new KeyboardEvent('keydown', {
      key: 'Backspace',
      isComposing: true,
      cancelable: true,
    }),
    new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }),
  ]) {
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  const consumed = new KeyboardEvent('keydown', {
    key: 'Backspace',
    cancelable: true,
  });
  consumed.preventDefault();
  window.dispatchEvent(consumed);
  expect(onAction).not.toHaveBeenCalled();
});

it('uses the current action and releases ownership when disabled or unmounted', () => {
  const initial = vi.fn();
  const current = vi.fn();
  const mounted = render(createElement(Editor, { onAction: initial }));
  mounted.rerender(createElement(Editor, { onAction: current }));
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }),
  );
  expect(initial).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledOnce();
  mounted.rerender(
    createElement(Editor, { onAction: current, enabled: false }),
  );
  const disabled = new KeyboardEvent('keydown', {
    key: 'Backspace',
    cancelable: true,
  });
  window.dispatchEvent(disabled);
  expect(disabled.defaultPrevented).toBe(false);
  mounted.unmount();
  const unmounted = new KeyboardEvent('keydown', {
    key: 'Backspace',
    cancelable: true,
  });
  window.dispatchEvent(unmounted);
  expect(unmounted.defaultPrevented).toBe(false);
  expect(current).toHaveBeenCalledOnce();
});
