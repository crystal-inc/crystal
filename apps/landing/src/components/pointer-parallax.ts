/** Ref subscription: pointer position drives decorative layers without React renders. */
export function connectPointerParallax(root: HTMLElement | null) {
  if (!root) return;
  const surface = root.closest<HTMLElement>('[data-parallax-surface]') ?? root;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let x = 0;
  let y = 0;
  const paint = () => {
    frame = 0;
    root.style.setProperty('--pointer-x', String(x));
    root.style.setProperty('--pointer-y', String(y));
  };
  const schedule = () => {
    if (!frame) frame = window.requestAnimationFrame(paint);
  };
  const reset = () => {
    x = 0;
    y = 0;
    schedule();
  };
  const move = (event: PointerEvent) => {
    if (motion.matches || event.pointerType !== 'mouse') return;
    const box = surface.getBoundingClientRect();
    if (!box.width || !box.height) return;
    x = Math.max(
      -1,
      Math.min(1, ((event.clientX - box.left) / box.width) * 2 - 1),
    );
    y = Math.max(
      -1,
      Math.min(1, ((event.clientY - box.top) / box.height) * 2 - 1),
    );
    schedule();
  };
  surface.addEventListener('pointermove', move);
  surface.addEventListener('pointerleave', reset);
  motion.addEventListener('change', reset);
  return () => {
    window.cancelAnimationFrame(frame);
    surface.removeEventListener('pointermove', move);
    surface.removeEventListener('pointerleave', reset);
    motion.removeEventListener('change', reset);
    root.style.removeProperty('--pointer-x');
    root.style.removeProperty('--pointer-y');
  };
}
