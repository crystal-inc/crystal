/**
 * Where a mouse pointer stands over an element, for a scene in depth to
 * lean towards it: `--pointer-x` and `--pointer-y` on the element, each from
 * -1 (left, top) to 1 (right, bottom), 0 at its centre. Gone when the
 * pointer leaves, so the scene eases back to rest (the CSS's transition).
 * Touch and pen leave it at rest. Returns the disconnect.
 */
export function connectPointerDepth(area: HTMLElement): () => void {
  const reset = () => {
    area.style.removeProperty('--pointer-x');
    area.style.removeProperty('--pointer-y');
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    const box = area.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const x = ((event.clientX - box.left) / box.width) * 2 - 1;
    const y = ((event.clientY - box.top) / box.height) * 2 - 1;
    area.style.setProperty('--pointer-x', clamp(x).toFixed(3));
    area.style.setProperty('--pointer-y', clamp(y).toFixed(3));
  };
  area.addEventListener('pointermove', move);
  area.addEventListener('pointerleave', reset);
  return () => {
    area.removeEventListener('pointermove', move);
    area.removeEventListener('pointerleave', reset);
    reset();
  };
}

const clamp = (value: number) => Math.min(1, Math.max(-1, value));
