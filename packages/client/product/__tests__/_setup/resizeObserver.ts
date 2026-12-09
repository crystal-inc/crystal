/**
 * jsdom does not implement `ResizeObserver`, but the editor shell measures real
 * geometry with it (the canvas root and visible work-surface frame), so any DOM
 * test rendering those throws during the mount effect.
 *
 * A no-op, not a polyfill: jsdom has no layout engine, so it could never report a
 * meaningful size. Tests that care about measured geometry drive the store
 * directly.
 */
class NoopResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

for (const target of [
  globalThis,
  typeof window !== 'undefined' ? window : undefined,
]) {
  if (!target) continue;
  Object.defineProperty(target, 'ResizeObserver', {
    value: NoopResizeObserver,
    configurable: true,
    writable: true,
  });
}
