import { describe, expect, it, vi } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { CursorManager } from '../../src/systems/CursorManager';
import {
  DUPLICATE_CURSOR,
  MAIN_CURSOR,
  resizeCursorValue,
} from '../../src/interactions/cursors';

function setup() {
  const canvas = document.createElement('canvas');
  let tool = { activeTool: 'move', activeSubTool: 'move' };
  const keydownListeners = new Set<(event: KeyboardEvent) => void>();
  const keyupListeners = new Set<(event: KeyboardEvent) => void>();
  const setCursor = vi.fn();
  const manager = new CursorManager();
  manager.init({
    canvas,
    state: {
      getActiveTool: () => tool,
      setCursor,
    },
    keyboard: {
      onKeydown: (listener: (event: KeyboardEvent) => void) => {
        keydownListeners.add(listener);
        return () => keydownListeners.delete(listener);
      },
      onKeyup: (listener: (event: KeyboardEvent) => void) => {
        keyupListeners.add(listener);
        return () => keyupListeners.delete(listener);
      },
    },
  } as unknown as SharedEngineContext);
  return {
    canvas,
    manager,
    setCursor,
    optionKey(down: boolean) {
      const event = new KeyboardEvent(down ? 'keydown' : 'keyup', {
        key: 'Alt',
        altKey: down,
      });
      for (const listener of down ? keydownListeners : keyupListeners) {
        listener(event);
      }
    },
    selectTool(activeTool: string, activeSubTool: string) {
      tool = { activeTool, activeSubTool };
      manager.update();
    },
  };
}

describe('CursorManager creation cursor', () => {
  it('shows a plus for each creation tool despite stale hover cursors', () => {
    const { canvas, manager, selectTool } = setup();
    try {
      for (const [tool, subTool] of [
        ['frame', 'frame'],
        ['frame', 'section'],
        ['shapes', 'rect'],
        ['shapes', 'ellipse'],
        ['shapes', 'line'],
        ['pen', 'pen'],
        ['pen', 'pencil'],
        ['text', 'text'],
      ] as const) {
        const name = `${tool}/${subTool}`;
        manager.setTemporary('nwse-resize');
        expect(canvas.style.cursor, name).toBe('nwse-resize');
        selectTool(tool, subTool);
        expect(canvas.style.cursor, name).toMatch(/^image-set\(/);
        expect(canvas.style.cursor, name).toMatch(/, crosshair$/);
        const creationCursor = canvas.style.cursor;
        for (const hoverCursor of ['ew-resize', 'alias', 'default']) {
          manager.setTemporary(hoverCursor);
          expect(canvas.style.cursor, name).toBe(creationCursor);
          manager.update();
          expect(canvas.style.cursor, name).toBe(creationCursor);
        }
        // Returning to selection cannot resurrect a stale handle cursor.
        selectTool('move', 'move');
        expect(canvas.style.cursor, name).toBe(MAIN_CURSOR);
        manager.setTemporary('ew-resize');
        expect(canvas.style.cursor, name).toBe('ew-resize');
      }
    } finally {
      manager.destroy();
    }
  });

  it('temporarily shows the navigation hand and restores the plus afterwards', () => {
    const { canvas, manager, selectTool } = setup();
    selectTool('shapes', 'rect');
    const creationCursor = canvas.style.cursor;
    manager.setTemporary('grab');
    expect(canvas.style.cursor).toBe('grab');
    manager.setTemporary('grabbing');
    manager.update();
    expect(canvas.style.cursor).toBe('grabbing');
    manager.resetTemporary();
    expect(canvas.style.cursor).toBe(creationCursor);
  });
});

describe('CursorManager main canvas cursor', () => {
  it('uses a custom arrow on the canvas without changing the surrounding UI', () => {
    const { canvas, manager } = setup();
    const bodyCursor = document.body.style.cursor;

    manager.update();
    expect(canvas.style.cursor).toMatch(/^image-set\(.+\) 3 3, default$/);
    expect(document.body.style.cursor).toBe(bodyCursor);

    manager.setTemporary('default');
    expect(canvas.style.cursor).toMatch(/^image-set\(.+\) 3 3, default$/);
  });

  it('shows duplicate immediately when Option is held on the canvas, without moving the pointer', () => {
    const { canvas, manager, optionKey, selectTool } = setup();
    manager.update();

    optionKey(true);
    expect(canvas.style.cursor).toBe(DUPLICATE_CURSOR);

    const resize = resizeCursorValue(0);
    manager.setTemporary(resize);
    expect(canvas.style.cursor).toBe(resize);
    manager.resetTemporary();
    expect(canvas.style.cursor).toBe(DUPLICATE_CURSOR);

    selectTool('shapes', 'rect');
    expect(canvas.style.cursor).toMatch(/, crosshair$/);
    selectTool('move', 'hand');
    expect(canvas.style.cursor).toBe('grab');
    selectTool('move', 'move');
    expect(canvas.style.cursor).toBe(DUPLICATE_CURSOR);

    optionKey(false);
    expect(canvas.style.cursor).toBe(MAIN_CURSOR);

    optionKey(true);
    window.dispatchEvent(new Event('blur'));
    expect(canvas.style.cursor).toBe(MAIN_CURSOR);
    manager.destroy();
  });
});

describe('CursorManager stationary pointer refresh', () => {
  it('reasserts the latest cursor after the pointer stops without waiting for another move', () => {
    vi.useFakeTimers();
    try {
      const { canvas, manager, selectTool, setCursor } = setup();
      vi.spyOn(canvas, 'matches').mockReturnValue(true);

      selectTool('shapes', 'rect');
      selectTool('move', 'move');
      expect(canvas.style.cursor).toBe(MAIN_CURSOR);
      expect(setCursor).not.toHaveBeenCalled();

      vi.advanceTimersByTime(16);
      expect(setCursor).toHaveBeenCalledOnce();
      expect(setCursor).toHaveBeenCalledWith(MAIN_CURSOR);

      selectTool('shapes', 'rect');
      canvas.dispatchEvent(new PointerEvent('pointermove'));
      vi.advanceTimersByTime(16);
      expect(setCursor).toHaveBeenCalledTimes(1);

      manager.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CursorManager image readiness', () => {
  it('decodes the high-density resize image before applying its image-set cursor', async () => {
    const images: Array<{ src: string; complete: () => void }> = [];
    class PendingImage {
      src = '';
      decode(): Promise<void> {
        return new Promise<void>((resolve) => {
          images.push({ src: this.src, complete: resolve });
        });
      }
    }
    vi.stubGlobal('Image', PendingImage);
    try {
      const { canvas, manager } = setup();
      manager.setTemporary(resizeCursorValue(0));
      await Promise.resolve();
      expect(canvas.style.cursor).toBe('ew-resize');

      const image = images.find(({ src }) => src.includes('width%3D%2244%22'));
      expect(image).toBeDefined();
      image!.complete();
      await vi.waitFor(() =>
        expect(canvas.style.cursor).toBe(resizeCursorValue(0)),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('waits for a custom image to decode before assigning it to the canvas', async () => {
    const complete: Array<() => void> = [];
    class PendingImage {
      src = '';
      decode(): Promise<void> {
        return new Promise<void>((resolve) => complete.push(resolve));
      }
    }
    vi.stubGlobal('Image', PendingImage);
    try {
      const { canvas, manager } = setup();
      manager.update();
      await Promise.resolve();
      expect(complete.length).toBeGreaterThan(0);
      expect(canvas.style.cursor).toBe('default');

      complete[0]!();
      await vi.waitFor(() => expect(canvas.style.cursor).toBe(MAIN_CURSOR));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not restore an old cursor when its image finishes loading later', async () => {
    const complete: Array<() => void> = [];
    class PendingImage {
      src = '';
      decode(): Promise<void> {
        return new Promise<void>((resolve) => complete.push(resolve));
      }
    }
    vi.stubGlobal('Image', PendingImage);
    try {
      const { canvas, manager, selectTool } = setup();
      manager.update();
      selectTool('frame', 'frame');
      await Promise.resolve();
      expect(canvas.style.cursor).toBe('crosshair');

      complete[0]!();
      await Promise.resolve();
      expect(canvas.style.cursor).toBe('crosshair');

      complete[1]!();
      await vi.waitFor(() =>
        expect(canvas.style.cursor).toMatch(/^image-set\(/),
      );
      expect(canvas.style.cursor).toMatch(/, crosshair$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('CursorManager hover transitions', () => {
  it('flushes a pending hover on press and cancels it on destruction', () => {
    vi.useFakeTimers();
    const { canvas, manager } = setup();
    try {
      manager.update();
      const horizontal = resizeCursorValue(0);
      manager.setHoverCursor(horizontal);
      canvas.dispatchEvent(new PointerEvent('pointerdown'));
      expect(canvas.style.cursor).toBe(horizontal);
      manager.setHoverCursor(resizeCursorValue(Math.PI / 4));
      manager.destroy();
      vi.advanceTimersByTime(100);
      expect(canvas.style.cursor).toBe(horizontal);
    } finally {
      manager.destroy();
      vi.useRealTimers();
    }
  });

  it('ignores brief visits to another handle and settles a stable hover after 20ms', () => {
    vi.useFakeTimers();
    const { canvas, manager } = setup();
    try {
      manager.update();
      const horizontal = resizeCursorValue(0);
      const diagonal = resizeCursorValue(Math.PI / 4);
      manager.setHoverCursor(horizontal);
      vi.advanceTimersByTime(19);
      expect(canvas.style.cursor).toBe(MAIN_CURSOR);
      vi.advanceTimersByTime(1);
      expect(canvas.style.cursor).toBe(horizontal);

      manager.setHoverCursor(diagonal);
      vi.advanceTimersByTime(10);
      expect(canvas.style.cursor).toBe(horizontal);
      manager.setHoverCursor(horizontal);
      vi.advanceTimersByTime(20);
      expect(canvas.style.cursor).toBe(horizontal);

      manager.setHoverCursor(diagonal);
      vi.advanceTimersByTime(10);
      manager.setHoverCursor(diagonal);
      vi.advanceTimersByTime(10);
      expect(canvas.style.cursor).toBe(diagonal);
    } finally {
      manager.destroy();
      vi.useRealTimers();
    }
  });

  it('applies a gesture cursor immediately and cancels a pending hover', () => {
    vi.useFakeTimers();
    const { canvas, manager } = setup();
    try {
      manager.update();
      manager.setHoverCursor(resizeCursorValue(Math.PI / 4));
      const horizontal = resizeCursorValue(0);
      manager.setTemporary(horizontal);
      expect(canvas.style.cursor).toBe(horizontal);
      vi.advanceTimersByTime(100);
      expect(canvas.style.cursor).toBe(horizontal);
    } finally {
      manager.destroy();
      vi.useRealTimers();
    }
  });

  it('cancels pending hover when changing tools or leaving the canvas', () => {
    vi.useFakeTimers();
    const { canvas, manager, selectTool } = setup();
    try {
      manager.update();
      manager.setHoverCursor(resizeCursorValue(0));
      selectTool('move', 'hand');
      vi.advanceTimersByTime(100);
      expect(canvas.style.cursor).toBe('grab');
      selectTool('move', 'move');
      manager.setHoverCursor(resizeCursorValue(0));
      canvas.dispatchEvent(new PointerEvent('pointerleave'));
      vi.advanceTimersByTime(100);
      expect(canvas.style.cursor).toBe(MAIN_CURSOR);
    } finally {
      manager.destroy();
      vi.useRealTimers();
    }
  });
});
