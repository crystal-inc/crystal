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

  it('cancels an active pointer drag on Escape and ignores the later pointerup', () => {
    const onDragEnd = vi.fn();
    const manager = new DragManager({ activationDistance: 0, onDragEnd });
    const element = document.createElement('div');
    document.body.append(element);
    const unregister = manager.register('source', element);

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
    window.dispatchEvent(new MouseEvent('pointerup'));

    expect(escape.defaultPrevented).toBe(true);
    expect(onDragEnd).toHaveBeenCalledOnce();
    expect(onDragEnd).toHaveBeenCalledWith({
      sourceId: 'source',
      groupIds: ['source'],
      canceled: true,
    });

    unregister();
    manager.destroy();
    element.remove();
  });
});
