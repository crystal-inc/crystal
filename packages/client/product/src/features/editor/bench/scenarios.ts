const PAN_RADIUS = 2000; // world px — sweeps across many grid tiles

export function panPosition(tMs: number): { x: number; y: number } {
  const phase = (tMs / 10_000) * 2 * Math.PI;
  return { x: Math.cos(phase) * PAN_RADIUS, y: Math.sin(phase) * PAN_RADIUS };
}

export function zoomScale(tMs: number): number {
  const half = 5_000;
  const t = tMs <= half ? tMs / half : (10_000 - tMs) / half; // 0→1→0
  return 0.1 * Math.pow(4 / 0.1, t); // exponential 0.1 → 4 → 0.1
}

/** Client-space anchor a synthetic drag oscillates around. */
export interface DragOrigin {
  clientX: number;
  clientY: number;
}

/**
 * Drag: synthetic PointerEvents on the canvas element (goes through the real
 * input path). `origin` is the client-space grab point; defaults to the canvas
 * center for standalone use. A real pointerup carries `buttons: 0` — only the
 * down/move frames hold the primary button.
 */
export function dispatchDragFrame(
  canvas: HTMLCanvasElement,
  tMs: number,
  durationMs: number,
  origin?: DragOrigin,
): void {
  const rect = canvas.getBoundingClientRect();
  const cx = origin?.clientX ?? rect.left + rect.width / 2;
  const cy = origin?.clientY ?? rect.top + rect.height / 2;
  const dx = Math.sin((tMs / durationMs) * Math.PI * 4) * 200;
  const type =
    tMs === 0 ? 'pointerdown' : tMs >= durationMs ? 'pointerup' : 'pointermove';
  canvas.dispatchEvent(
    new PointerEvent(type, {
      clientX: cx + dx,
      clientY: cy,
      pointerId: 1,
      isPrimary: true,
      bubbles: true,
      buttons: type === 'pointerup' ? 0 : 1,
    }),
  );
}
