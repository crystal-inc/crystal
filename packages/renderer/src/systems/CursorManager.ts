// packages/renderer/src/systems/CursorManager.ts
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';

const CREATION_TOOLS = new Set(['frame', 'shapes', 'pen', 'text']);

export class CursorManager implements EngineSystem {
  readonly name = 'cursorManager';
  private context!: SharedEngineContext;
  private temporaryCursor: string | null = null;

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  update(): void {
    if (this.temporaryCursor) {
      this.context.canvas.style.cursor = this.temporaryCursor;
      return;
    }
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    this.context.canvas.style.cursor = this.getCursorForTool(activeTool, activeSubTool);
  }

  setTemporary(cursor: string): void {
    this.temporaryCursor = cursor;
    this.context.canvas.style.cursor = cursor;
  }

  resetTemporary(): void {
    this.temporaryCursor = null;
    this.update();
  }

  private getCursorForTool(tool: string, subTool: string): string {
    if (tool === 'move' && subTool === 'hand') {
      return 'grab';
    } else if (tool === 'move') {
      return 'default';
    } else if (CREATION_TOOLS.has(tool)) {
      return 'crosshair';
    } else {
      return 'default';
    }
  }

  destroy(): void {}
}
