// Embedded macOS tests only. A fully occluded WKWebView stops delivering
// animation frames even with background throttling disabled. Keep the native
// handles so locking and unlocking in the middle of a frame can't lose work.
(() => {
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  const pending = new Map();
  let timer;

  function updateTimer() {
    if (!document.hidden || !pending.size) {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    } else if (timer === undefined) {
      timer = setTimeout(flushHiddenFrame, 1000 / 60);
    }
  }

  function flushHiddenFrame() {
    timer = undefined;
    if (!document.hidden) return;
    const now = performance.now();
    for (const [id, callback] of [...pending]) {
      if (!pending.delete(id)) continue;
      cancel(id);
      try {
        callback.call(window, now);
      } catch (error) {
        reportError(error);
      }
    }
    updateTimer();
  }

  window.requestAnimationFrame = (callback) => {
    const id = request((time) => {
      if (!pending.delete(id)) return;
      updateTimer();
      callback.call(window, time);
    });
    pending.set(id, callback);
    updateTimer();
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    pending.delete(id);
    cancel(id);
    updateTimer();
  };
  document.addEventListener('visibilitychange', updateTimer);
})();
