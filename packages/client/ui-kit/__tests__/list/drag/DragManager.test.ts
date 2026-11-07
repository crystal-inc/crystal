import { describe, expect, it, vi } from 'vitest';
import { DragManager } from '../../../src/list/drag/core/DragManager';

describe('DragManager', () => {
  it('uses refreshed callbacks for a drag that starts after options update', () => {
    const initialStart = vi.fn();
    const refreshedStart = vi.fn();
    const manager = new DragManager({
      activationDistance: 0,
      onDragStart: initialStart,
    });
    const element = document.createElement('div');
    document.body.append(element);
    const unregister = manager.register('source', element);

    manager.updateOptions({
      activationDistance: 0,
      onDragStart: refreshedStart,
    });
    element.dispatchEvent(
      new MouseEvent('pointerdown', { button: 0, clientX: 0, clientY: 0 }),
    );
    window.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
    );

    expect(initialStart).not.toHaveBeenCalled();
    expect(refreshedStart).toHaveBeenCalledOnce();

    unregister();
    manager.destroy();
    element.remove();
  });

  it('cancels an active pointer drag on Escape and consumes its release click', () => {
    const onDragEnd = vi.fn();
    const manager = new DragManager({ activationDistance: 0, onDragEnd });
    const element = document.createElement('div');
    document.body.append(element);
    const unregister = manager.register('source', element);
    const onClick = vi.fn();
    element.addEventListener('click', onClick);
    const click = (detail: number) =>
      element.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, detail }),
      );

    element.dispatchEvent(
      new MouseEvent('pointerdown', { button: 0, clientX: 0, clientY: 0 }),
    );
    window.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
    );
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(escape);
    // Keyboard activation can still happen before the pointer is released.
    click(0);
    expect(onClick).toHaveBeenCalledOnce();
    window.dispatchEvent(new MouseEvent('pointerup'));
    click(1);
    expect(onClick).toHaveBeenCalledOnce();

    expect(escape.defaultPrevented).toBe(true);
    expect(onDragEnd).toHaveBeenCalledOnce();
    expect(onDragEnd).toHaveBeenCalledWith({
      sourceId: 'source',
      groupIds: ['source'],
      canceled: true,
    });
    element.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
    window.dispatchEvent(new MouseEvent('pointerup'));
    click(1);
    expect(onClick).toHaveBeenCalledTimes(2);

    unregister();
    manager.destroy();
    element.remove();
  });
});
