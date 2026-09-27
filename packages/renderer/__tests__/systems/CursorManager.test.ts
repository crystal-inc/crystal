import { describe, expect, it } from 'vitest';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { CursorManager } from '../../src/systems/CursorManager';

function setup() {
  const canvas = document.createElement('canvas');
  let tool = { activeTool: 'move', activeSubTool: 'move' };
  const manager = new CursorManager();
  manager.init({
    canvas,
    state: { getActiveTool: () => tool },
  } as unknown as SharedEngineContext);
  return {
    canvas,
    manager,
    selectTool(activeTool: string, activeSubTool: string) {
      tool = { activeTool, activeSubTool };
      manager.update();
    },
  };
}

describe('CursorManager creation cursor', () => {
  it.each([
    ['frame', 'frame'],
    ['frame', 'section'],
    ['shapes', 'rect'],
    ['shapes', 'ellipse'],
    ['shapes', 'line'],
    ['pen', 'pen'],
    ['pen', 'pencil'],
    ['text', 'text'],
  ])('shows a plus for %s/%s despite an existing resize cursor', (tool, subTool) => {
    const { canvas, manager, selectTool } = setup();
    manager.setTemporary('nwse-resize');
    selectTool(tool, subTool);
    expect(canvas.style.cursor).toMatch(/^url\(/);
    expect(canvas.style.cursor).toMatch(/, crosshair$/);
    const creationCursor = canvas.style.cursor;
    for (const hoverCursor of ['ew-resize', 'alias', 'default']) {
      manager.setTemporary(hoverCursor);
      expect(canvas.style.cursor).toBe(creationCursor);
      manager.update();
      expect(canvas.style.cursor).toBe(creationCursor);
    }
    // Returning to selection cannot resurrect a stale handle cursor.
    selectTool('move', 'move');
    expect(canvas.style.cursor).toBe('default');
    manager.setTemporary('ew-resize');
    expect(canvas.style.cursor).toBe('ew-resize');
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
