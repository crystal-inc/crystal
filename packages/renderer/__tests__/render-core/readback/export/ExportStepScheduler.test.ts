import { describe, expect, it, vi } from 'vitest';
import {
  ExportStepScheduler,
  type ExportStepHandle,
  type ExportStepSchedulerPlatform,
} from '../../../../src/render-core/readback/export/web/ExportStepScheduler';

function platform(initiallyHidden = false) {
  let hidden = initiallyHidden;
  let visibilityListener: (() => void) | null = null;
  let nextId = 1;
  const frames = new Map<ExportStepHandle, () => void>();
  const tasks = new Map<ExportStepHandle, () => void>();
  const api: ExportStepSchedulerPlatform = {
    isHidden: () => hidden,
    requestFrame: (callback) => {
      const id = nextId++;
      frames.set(id, callback);
      return id;
    },
    cancelFrame: (id) => frames.delete(id),
    setTask: (callback) => {
      const id = nextId++;
      tasks.set(id, callback);
      return id;
    },
    clearTask: (id) => tasks.delete(id),
    subscribeVisibilityChange: (listener) => {
      visibilityListener = listener;
      return () => {
        visibilityListener = null;
      };
    },
  };
  return {
    api,
    frames,
    tasks,
    setHidden(next: boolean) {
      hidden = next;
      visibilityListener?.();
    },
    runFrame() {
      const [id, callback] = [...frames.entries()][0] ?? [];
      if (id === undefined || !callback) throw new Error('no frame scheduled');
      frames.delete(id);
      callback();
    },
    runTask() {
      const [id, callback] = [...tasks.entries()][0] ?? [];
      if (id === undefined || !callback) throw new Error('no task scheduled');
      tasks.delete(id);
      callback();
    },
  };
}

describe('ExportStepScheduler', () => {
  it('uses a frame while visible and coalesces duplicate scheduling', () => {
    const host = platform(false);
    const scheduler = new ExportStepScheduler(host.api);
    const step = vi.fn();

    scheduler.schedule(step);
    scheduler.schedule(step);

    expect(host.frames.size).toBe(1);
    expect(host.tasks.size).toBe(0);
    host.runFrame();
    expect(step).toHaveBeenCalledOnce();
  });

  it('uses a macrotask while hidden', () => {
    const host = platform(true);
    const scheduler = new ExportStepScheduler(host.api);
    const step = vi.fn();

    scheduler.schedule(step);

    expect(host.tasks.size).toBe(1);
    host.runTask();
    expect(step).toHaveBeenCalledOnce();
  });

  it('replaces the pending mechanism on visibility transition without duplicating work', () => {
    const host = platform(false);
    const scheduler = new ExportStepScheduler(host.api);
    const step = vi.fn();

    scheduler.schedule(step);
    host.setHidden(true);

    expect(host.frames.size).toBe(0);
    expect(host.tasks.size).toBe(1);
    host.runTask();
    expect(step).toHaveBeenCalledOnce();
  });

  it('cancels pending work on disposal and ignores later schedules', () => {
    const host = platform(false);
    const scheduler = new ExportStepScheduler(host.api);
    const step = vi.fn();

    scheduler.schedule(step);
    scheduler.dispose();
    scheduler.schedule(step);

    expect(host.frames.size).toBe(0);
    expect(host.tasks.size).toBe(0);
    expect(step).not.toHaveBeenCalled();
  });
});
