import { describe, expect, it, vi } from 'vitest';
import { DragManager } from '../../../src/list/drag/core/DragManager';

describe('DragManager', () => {
  it('cancels a stranded drag when the next press is an ordinary button and preserves its click', () => {
    const onDragEnd = vi.fn();
    const onClick = vi.fn();
    const manager = new DragManager({ activationDistance: 4, onDragEnd });
    const source = document.createElement('button');
    const ordinary = document.createElement('button');
    ordinary.addEventListener('click', onClick);
    document.body.append(source, ordinary);
    const unregister = manager.register('source', source);
    try {
      source.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
      );
      ordinary.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, bubbles: true }),
      );
      window.dispatchEvent(new MouseEvent('pointerup'));
      ordinary.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
      );
      expect(onDragEnd).toHaveBeenCalledExactlyOnceWith({
        sourceId: 'source',
        groupIds: ['source'],
        canceled: true,
      });
      expect(onClick).toHaveBeenCalledOnce();
    } finally {
      unregister();
      manager.destroy();
      source.remove();
      ordinary.remove();
    }
  });

  it('cancels a stranded drag before starting a new press without retaining old listeners', () => {
    const onDragEnd = vi.fn();
    const onDragMove = vi.fn();
    const manager = new DragManager({
      activationDistance: 4,
      onDragEnd,
      onDragMove,
    });
    const first = document.createElement('button');
    const second = document.createElement('button');
    document.body.append(first, second);
    const unregister = [
      manager.register('first', first),
      manager.register('second', second),
    ];
    try {
      first.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
      );
      // A release outside the window may not reach this document.
      second.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, bubbles: true }),
      );
      expect(onDragEnd).toHaveBeenCalledExactlyOnceWith({
        sourceId: 'first',
        groupIds: ['first'],
        canceled: true,
      });
      window.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
      );
      window.dispatchEvent(new MouseEvent('pointerup'));
      expect(onDragMove).toHaveBeenCalledTimes(2);
      expect(onDragEnd).toHaveBeenCalledTimes(2);
      expect(onDragEnd).toHaveBeenLastCalledWith({
        sourceId: 'second',
        groupIds: ['second'],
        canceled: false,
      });
    } finally {
      unregister.forEach((release) => release());
      manager.destroy();
      first.remove();
      second.remove();
    }
  });

  it('ends a gesture only once when completing it unmounts its owner', () => {
    let completions = 0;
    const manager = new DragManager({
      activationDistance: 4,
      onDragEnd() {
        if (++completions === 1) manager.destroy();
      },
    });
    const element = document.createElement('button');
    document.body.append(element);
    const unregister = manager.register('source', element);
    try {
      element.dispatchEvent(
        new MouseEvent('pointerdown', { button: 0, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
      );
      window.dispatchEvent(new MouseEvent('pointerup'));
      expect(completions).toBe(1);
    } finally {
      unregister();
      manager.destroy();
      element.remove();
    }
  });

  it.each([0, 20])(
    'ignores a completed drag release click after %s ms, but allows the next press',
    async (delay) => {
      const manager = new DragManager({ activationDistance: 4 });
      const element = document.createElement('button');
      document.body.append(element);
      const unregister = manager.register('source', element);
      const onClick = vi.fn();
      element.addEventListener('click', onClick);
      const click = (detail: number) =>
        element.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, detail }),
        );
      try {
        element.dispatchEvent(
          new MouseEvent('pointerdown', { button: 0, bubbles: true }),
        );
        window.dispatchEvent(
          new MouseEvent('pointermove', { clientX: 10, clientY: 10 }),
        );
        window.dispatchEvent(new MouseEvent('pointerup'));
        await new Promise((resolve) => setTimeout(resolve, delay));
        click(0);
        expect(onClick).toHaveBeenCalledOnce();
        click(1);
        expect(onClick).toHaveBeenCalledOnce();
        element.dispatchEvent(
          new MouseEvent('pointerdown', { button: 0, bubbles: true }),
        );
        window.dispatchEvent(new MouseEvent('pointerup'));
        click(1);
        expect(onClick).toHaveBeenCalledTimes(2);
      } finally {
        unregister();
        manager.destroy();
        element.remove();
      }
    },
  );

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
