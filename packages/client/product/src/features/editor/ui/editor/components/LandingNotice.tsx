import { useMountEffect } from '@repo/shared/react';
import {
  notify,
  subscribeCanvasToasters,
  type ToastHandle,
} from '@repo/ui-kit/feedback/notify';
import { PASTE_LANDING_LABEL, type LandingProgress } from '@repo/renderer';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { INSERT_FROM_BROWSER_LABEL } from '@/features/editor/core/operations/insertCapturedLayers';

/** What the user waits for after their own action, by the landing's label. */
const MESSAGES: Readonly<Record<string, string>> = {
  [PASTE_LANDING_LABEL]: 'Pasting…',
  [INSERT_FROM_BROWSER_LABEL]: 'Inserting page…',
};
/** A landing that finishes sooner shows nothing. */
const SHOW_AFTER_MS = 250;
const TERMINAL = new Set(['revealed', 'cancelled', 'superseded']);

/** Tells the user a large paste or insert is on its way to the canvas. */
export function LandingNotice() {
  useMountEffect(() => {
    const pending = new Map<
      number,
      {
        timer: ReturnType<typeof setTimeout>;
        message: string;
        toast: ToastHandle | null;
      }
    >();
    const show = (id: number, message: string) =>
      notify(message, {
        id: `landing:${id}`,
        placement: 'canvas',
        busy: true,
        durationMs: 0,
      });
    const settle = (id: number) => {
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      entry.toast?.dismiss();
      pending.delete(id);
    };
    const onProgress = (progress: LandingProgress) => {
      const message = progress.label ? MESSAGES[progress.label] : undefined;
      if (!message) return;
      if (TERMINAL.has(progress.phase)) return settle(progress.id);
      if (pending.has(progress.id)) return;
      const entry = {
        message,
        toast: null as ToastHandle | null,
        timer: setTimeout(() => {
          entry.toast = show(progress.id, message);
        }, SHOW_AFTER_MS),
      };
      pending.set(progress.id, entry);
    };
    let stopLandings: (() => void) | undefined;
    const follow = () => {
      stopLandings?.();
      for (const id of [...pending.keys()]) settle(id);
      stopLandings = getCurrentCanvasEngine()?.landings?.subscribe(onProgress);
    };
    follow();
    const stopEngine = subscribeCurrentCanvasEngine(follow);
    // A lasting toast moves when the canvas comes or goes.
    const stopCanvas = subscribeCanvasToasters(() => {
      for (const [id, entry] of pending) {
        if (!entry.toast) continue;
        entry.toast.dismiss();
        entry.toast = show(id, entry.message);
      }
    });
    return () => {
      stopEngine();
      stopCanvas();
      stopLandings?.();
      for (const id of [...pending.keys()]) settle(id);
    };
  });
  return null;
}
