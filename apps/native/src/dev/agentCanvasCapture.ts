import { invoke } from '../host/invokeCommand';
import { createDevWorkTimingRecorder } from '@repo/shared';
import { FRAME_METRICS_BYTES } from '@repo/renderer';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';
import { NATIVE_GPU_METRICS_BYTES } from '../host/render-core/nativeGpuMetrics';
import {
  parseNativePresentMetrics,
  readDisplayHistory,
} from '../host/render-core/nativePresentMetrics';

function isToolStage(stage: string) {
  return (
    stage.startsWith('workspace.canonical.') ||
    stage.startsWith('agent.editor.') ||
    stage.startsWith('agent.fonts.') ||
    stage.startsWith('agent.look.') ||
    stage.startsWith('agent.scene.') ||
    stage.startsWith('agent.animation.effect-')
  );
}

// Opt-in interactive dev recording. Batch numeric observations outside measured spans.
export function startAgentCanvasCapture() {
  const hot = import.meta.hot;
  if (!hot) return;
  const recorder = createDevWorkTimingRecorder(
    (span) =>
      span.durationMs >= 4 ||
      span.stage.startsWith('agent.') ||
      isToolStage(span.stage),
  );
  const session = crypto.randomUUID();
  const removers: (() => void)[] = [];
  let stopDocument: (() => void) | undefined;
  let closed = false;
  let reading = false;
  let queueConnected = false;
  let errors = 0;
  let sequence = 0;
  let lastDisplayed: number | undefined;
  let lastFlush = performance.now();
  let clockSampleAt = -Infinity;
  type Row = readonly (string | number | boolean | null)[];
  let events: Row[] = [];
  let lostEvents = 0;
  const event = (...row: Row) => {
    if (events.length < 512) events.push(row);
    else lostEvents++;
  };
  const counts = () => ({
    wheel: 0,
    pointermove: 0,
    pointerdown: 0,
    inputDelayMaxMs: 0,
    cameraChanges: 0,
    panDistance: 0,
    zoomChanges: 0,
    raf: 0,
    rafMaxMs: 0,
    offers: 0,
    replaced: 0,
    replacedCameras: 0,
    depthMax: 0,
    queueWaitMaxMs: 0,
    serviceMaxMs: 0,
  });
  let batch = counts();
  for (const name of ['wheel', 'pointermove', 'pointerdown'] as const) {
    const listener = (e: Event) => {
      const now = performance.now();
      const delay = now - e.timeStamp;
      batch[name]++;
      batch.inputDelayMaxMs = Math.max(batch.inputDelayMaxMs, delay);
      if (delay >= 16 || name === 'pointerdown')
        event('input', name, e.timeStamp, now);
    };
    window.addEventListener(name, listener, { capture: true, passive: true });
    removers.push(() => window.removeEventListener(name, listener, true));
  }
  removers.push(
    useViewportStore.subscribe((next, previous) => {
      if (
        next.x === previous.x &&
        next.y === previous.y &&
        next.scale === previous.scale
      )
        return;
      batch.cameraChanges++;
      batch.panDistance += Math.hypot(next.x - previous.x, next.y - previous.y);
      if (next.scale !== previous.scale) batch.zoomChanges++;
      event(
        'camera',
        performance.now(),
        next.x - previous.x,
        next.y - previous.y,
        next.scale,
      );
    }),
  );
  function bindDocument() {
    stopDocument?.();
    const doc = mainCanvasSession.read()?.session.document;
    lastDisplayed = undefined;
    stopDocument =
      doc &&
      subscribeWorkspaceCanonicalActivity(
        doc,
        (e) => {
          event(
            'document',
            performance.now(),
            e.phase,
            e.author?.kind ?? null,
            e.serverSequence,
            e.nodeIds.length,
          );
        },
        'after-presentation',
      );
  }
  bindDocument();
  removers.push(mainCanvasSession.subscribe(bindDocument));
  let lastRaf = performance.now();
  let raf: number;
  const tick = () => {
    const now = performance.now();
    const gap = now - lastRaf;
    batch.raf++;
    batch.rafMaxMs = Math.max(batch.rafMaxMs, gap);
    if (gap >= 24) event('raf-gap', lastRaf, now);
    lastRaf = now;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  const sampleMetal = async () => {
    if (reading || !mainCanvasSession.read()) return;
    reading = true;
    const owner = mainCanvasSession.read();
    try {
      const clock =
        getOptionalClientHost()?.performanceDiagnostics?.sampleDisplayClock;
      if (clock && performance.now() - clockSampleAt > 5000) {
        clockSampleAt = performance.now();
        const nativeMs = await clock();
        event('clock', clockSampleAt, nativeMs, performance.now());
      }
      const start = performance.now();
      const data = await invoke<ArrayBuffer>('read_frame_metrics', {
        outputId: 'main-canvas',
      });
      if (closed || owner !== mainCanvasSession.read()) return;
      const offset = FRAME_METRICS_BYTES + NATIVE_GPU_METRICS_BYTES;
      const summary = parseNativePresentMetrics(data, offset);
      if (summary)
        event(
          'metal',
          start,
          performance.now(),
          summary.presentedFrames,
          summary.missedDrawables,
          summary.renderMs,
          summary.nextDrawableMs,
          summary.presentMs,
          summary.betweenFramesMs,
        );
      const history = readDisplayHistory(data, offset);
      if (history) {
        const first = history.total - history.times.length;
        const previous =
          lastDisplayed !== undefined && lastDisplayed <= history.total
            ? lastDisplayed
            : first;
        event(
          'metal-displays',
          performance.now(),
          history.total,
          Math.max(0, first - previous),
          ...history.times.slice(Math.max(0, previous - first)),
        );
        lastDisplayed = history.total;
      }
    } catch {
      errors++;
    } finally {
      reading = false;
    }
  };
  function flush() {
    const host = getOptionalClientHost()?.performanceDiagnostics;
    if (!queueConnected && host?.subscribeNativeQueueAdmission) {
      queueConnected = true;
      removers.push(
        host.subscribeNativeQueueAdmission((s) => {
          if (s.command !== 'frame_commit') return;
          batch.offers++;
          batch.depthMax = Math.max(batch.depthMax, s.depth);
          if (s.replaced) batch.replaced++;
          if (s.replacedCamera) batch.replacedCameras++;
        }),
        host.subscribeNativeInvokeTiming((s) => {
          if (
            s.outputId !== 'main-canvas' ||
            s.command !== 'frame_commit' ||
            s.phase !== 'fulfilled'
          )
            return;
          batch.queueWaitMaxMs = Math.max(
            batch.queueWaitMaxMs,
            s.survivorWaitMs,
          );
          batch.serviceMaxMs = Math.max(batch.serviceMaxMs, s.serviceMs ?? 0);
          if (s.totalMs >= 16)
            event(
              'frame-reply',
              performance.now(),
              s.survivorWaitMs,
              s.serviceMs ?? null,
              s.totalMs,
            );
        }),
      );
    }
    const now = performance.now();
    const { spans, dropped } = recorder.drain();
    const summary = new Map<
      string,
      { count: number; inclusiveMs: number; maxMs: number }
    >();
    const slow = [];
    for (const s of spans) {
      const value = summary.get(s.stage) ?? {
        count: 0,
        inclusiveMs: 0,
        maxMs: 0,
      };
      value.count++;
      value.inclusiveMs += s.durationMs;
      value.maxMs = Math.max(value.maxMs, s.durationMs);
      summary.set(s.stage, value);
      if (s.durationMs >= 4 || isToolStage(s.stage)) {
        // Other profiler spans can carry design IDs. Export only numeric/boolean metadata and the stage execution mode.
        const details = Object.fromEntries(
          Object.entries(s.details).filter(
            ([k, v]) =>
              typeof v === 'number' ||
              typeof v === 'boolean' ||
              (k === 'execution' && (v === 'sync' || v === 'async')),
          ),
        );
        slow.push({ ...s, details });
      }
    }
    hot!.send('crystal:agent-canvas-capture', {
      version: 1,
      session,
      seq: sequence++,
      originMs: performance.timeOrigin,
      utcMs: Date.now(),
      firstMs: lastFlush,
      lastMs: now,
      visible: document.visibilityState,
      documentOpen: !!mainCanvasSession.read(),
      queueConnected,
      ...batch,
      lostEvents,
      droppedSpans: dropped,
      omittedSpans: Math.max(0, slow.length - 200),
      errors,
      events,
      stages: Object.fromEntries(summary),
      spans: slow.slice(0, 200),
    });
    events = [];
    lostEvents = 0;
    batch = counts();
    lastFlush = now;
    void sampleMetal();
  }
  const timer = setInterval(flush, 500);
  flush();
  hot.dispose(() => {
    closed = true;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    stopDocument?.();
    removers.forEach((remove) => remove());
    recorder.dispose();
  });
}
