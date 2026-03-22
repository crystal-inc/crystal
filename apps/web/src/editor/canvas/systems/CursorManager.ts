import { useToolStore } from '../../../store/tools';

const CREATION_TOOLS = new Set(['frame', 'shapes', 'pen', 'text']);

function isHandTool(): boolean {
  const { activeTool, activeSubTools } = useToolStore.getState();
  return activeTool === 'move' && activeSubTools.move === 'hand';
}

export class CursorManager {
  canvas: HTMLCanvasElement;
  temporaryCursor: string | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  update(): void {
    if (this.temporaryCursor) {
      this.canvas.style.cursor = this.temporaryCursor;
      return;
    }

    const tool = useToolStore.getState().activeTool;
    if (isHandTool()) {
      this.canvas.style.cursor = 'grab';
    } else if (tool === 'move') {
      this.canvas.style.cursor = 'default';
    } else if (CREATION_TOOLS.has(tool)) {
      this.canvas.style.cursor = 'crosshair';
    } else {
      this.canvas.style.cursor = 'default';
    }
  }

  setTemporary(cursor: string): void {
    this.temporaryCursor = cursor;
    this.canvas.style.cursor = cursor;
  }

  resetTemporary(): void {
    this.temporaryCursor = null;
    this.update();
  }
}
