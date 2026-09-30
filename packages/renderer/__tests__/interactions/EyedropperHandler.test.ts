import { describe, expect, it } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { EyedropperHandler } from '../../src/interactions/EyedropperHandler';
import { CursorManager } from '../../src/systems/CursorManager';
import { MAIN_CURSOR } from '../../src/interactions/cursors';

describe('EyedropperHandler cursor', () => {
  it('uses the canvas cursor manager while picking and restores the tool cursor on cancel', () => {
    const canvas = document.createElement('canvas');
    const cursorManager = new CursorManager();
    const context = {
      canvas,
      state: {
        getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
      },
      keyboard: {
        onKeydown: () => () => {},
        onKeyup: () => () => {},
      },
      getPlugin: (name: string) =>
        name === 'cursorManager' ? cursorManager : undefined,
    } as unknown as SharedEngineContext;
    cursorManager.init(context);
    const eyedropper = new EyedropperHandler(() => null);
    eyedropper.init(context);
    eyedropper.activate(
      () => {},
      () => {},
    );

    eyedropper.onPointerMove(new PointerEvent('pointermove'), canvas);
    expect(canvas.style.cursor).toBe('crosshair');
    eyedropper.cancel();
    expect(canvas.style.cursor).toBe(MAIN_CURSOR);
    cursorManager.destroy();
  });
});
