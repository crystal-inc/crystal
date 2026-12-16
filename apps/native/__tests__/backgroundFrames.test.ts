import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

const script = readFileSync(
  new URL(
    '../src-tauri/plugins/tauri-plugin-crystal-e2e-runtime/src/background-frames.js',
    import.meta.url,
  ),
  'utf8',
);

function webview() {
  let seq = 0;
  const native = new Map<number, FrameRequestCallback>();
  const window = {
    requestAnimationFrame(callback: FrameRequestCallback) {
      native.set(++seq, callback);
      return seq;
    },
    cancelAnimationFrame(id: number) {
      native.delete(id);
    },
  };
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const timers = new Map<number, () => void>();
  const reportError = vi.fn();
  runInNewContext(script, {
    window,
    document: doc,
    performance: { now: () => 42 },
    reportError,
    setTimeout(callback: () => void) {
      timers.set(++seq, callback);
      return seq;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  });
  return {
    window,
    native,
    timers,
    reportError,
    hide(hidden: boolean) {
      doc.hidden = hidden;
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    tick() {
      const [id, callback] = [...timers][0]!;
      timers.delete(id);
      callback();
    },
  };
}

it('keeps visible frames native and resumes a pending frame if unlocked before the fallback', () => {
  const { window, native, timers, hide } = webview();
  const draw = vi.fn();
  const id = window.requestAnimationFrame(draw);
  expect(timers.size).toBe(0);
  hide(true);
  expect(timers.size).toBe(1);
  hide(false);
  expect(timers.size).toBe(0);
  native.get(id)!(25);
  expect(draw).toHaveBeenCalledWith(25);
  hide(true);
  expect(timers.size).toBe(0);
});

it('flushes each hidden frame once, respects cancellation and defers nested requests', () => {
  const { window, native, timers, reportError, hide, tick } = webview();
  const draw = vi.fn();
  const cancelled = vi.fn();
  const first = window.requestAnimationFrame(() => {
    window.cancelAnimationFrame(second);
    window.requestAnimationFrame(draw);
    throw new Error('bad callback');
  });
  const queued = native.get(first)!;
  const second = window.requestAnimationFrame(cancelled);
  const peer = vi.fn();
  window.requestAnimationFrame(peer);
  hide(true);
  tick();
  expect(peer).toHaveBeenCalledWith(42);
  expect(draw).not.toHaveBeenCalled();
  expect(cancelled).not.toHaveBeenCalled();
  expect(native.size).toBe(1);
  queued(43);
  expect(reportError).toHaveBeenCalledTimes(1);
  tick();
  expect(draw).toHaveBeenCalledTimes(1);
  expect(timers.size).toBe(0);
  expect(native.size).toBe(0);
  window.cancelAnimationFrame(window.requestAnimationFrame(draw));
  expect(timers.size).toBe(0);
});
