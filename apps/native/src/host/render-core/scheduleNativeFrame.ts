// Give WebKit one 60 Hz frame to align the shell update with its own UI.
// The Metal render loop has its own display pacing and can receive the
// atomic scene/viewport/chrome commit even when WebKit stops issuing frames.
const WEBKIT_FRAME_DEADLINE_MS = 20;

export function scheduleNativeFrame(
  callback: () => void,
  canvasIsVisible: () => boolean,
): () => void {
  const isVisible = () =>
    canvasIsVisible() && document.visibilityState === 'visible';
  let pending = true;
  const finish = () => {
    if (!pending) return;
    cancel();
    callback();
  };
  const frame = requestAnimationFrame(finish);
  const timer = isVisible()
    ? setTimeout(() => {
        if (!isVisible()) return;
        finish();
      }, WEBKIT_FRAME_DEADLINE_MS)
    : undefined;
  const cancel = () => {
    pending = false;
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
  return cancel;
}
