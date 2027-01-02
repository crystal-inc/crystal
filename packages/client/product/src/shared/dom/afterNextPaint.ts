/**
 * Run `callback` once the browser has painted what the current turn changed.
 * An animation frame runs before its paint, so the callback waits for the task after it.
 * A hidden page paints nothing and gets no frames: there it runs in the next task.
 */
export function afterNextPaint(callback: () => void): void {
  const runAsTask = () => setTimeout(callback, 0);
  if (document.hidden) runAsTask();
  else requestAnimationFrame(runAsTask);
}
