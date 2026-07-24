import { describe, expect, it, vi } from 'vitest';
import { KeyboardEmitter } from '../../src/core/KeyboardEmitter';

describe('KeyboardEmitter reset gate', () => {
  it('does not emit keyboard input while its shared input gate is closed', () => {
    let enabled = true;
    const emitter = new KeyboardEmitter(() => enabled);
    const keydown = vi.fn();
    const keyup = vi.fn();
    emitter.onKeydown(keydown);
    emitter.onKeyup(keyup);
    emitter.start();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    enabled = false;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Backspace' }));

    expect(keydown).toHaveBeenCalledTimes(1);
    expect(keyup).not.toHaveBeenCalled();
    emitter.destroy();
  });
});
