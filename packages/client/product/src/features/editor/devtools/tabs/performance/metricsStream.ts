/**
 * DEV-only live metrics stream. Forwards each frame's profiler snapshot to a
 * local HTTP collector (a sink an external observer tails) so the per-frame
 * profiler data can be WATCHED LIVE without driving the browser frame-by-frame.
 *
 * Opt-in via the `?stream` URL param (value = collector port, default 8787):
 *   /bench/mixed-1k?stream=8787
 * Throttled to `hz` frames/sec (the latest frame each tick, so a stall is
 * visible as a gap rather than a backlog). Also exposed as
 * `window.__profilerStream.{start,stop}` for manual control from the console.
 *
 * Pairs with the tiny collector in `scripts/profiler-collector` (or any HTTP
 * sink that accepts `POST /ingest` with a JSON body + permissive CORS).
 */
import { subscribeFrameMetrics, setPhantomCheckOverlay } from './frameMetricsBus';
import type { ProfilerFrame } from './profilerReducers';

let stop: (() => void) | null = null;

/** Start forwarding frames to `url` at `hz` frames/sec. Returns a stop fn. */
export function startMetricsStream(url: string, hz = 8): () => void {
  stopMetricsStream();
  let latest: ProfilerFrame | null = null;
  const unsub = subscribeFrameMetrics((f) => {
    latest = f;
  });
  const interval = window.setInterval(() => {
    const f = latest;
    if (!f) return;
    latest = null;
    void fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tMs: Math.round(f.timestampMs), deltaMs: f.deltaMs, ...f.snapshot }),
      keepalive: true,
    }).catch(() => {
      /* collector down — drop the frame silently, keep rendering */
    });
  }, Math.max(16, Math.round(1000 / hz)));
  stop = () => {
    window.clearInterval(interval);
    unsub();
  };
  return stop;
}

/** Stop the active stream (no-op if none). */
export function stopMetricsStream(): void {
  stop?.();
  stop = null;
}

/** Auto-start from the `?stream[=port]` URL param (DEV only). Idempotent. */
export function maybeStartMetricsStream(): void {
  if (!import.meta.env.DEV) return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('stream')) return;
  const port = params.get('stream') || '8787';
  startMetricsStream(`http://localhost:${port}/ingest`);
  (window as unknown as { __profilerStream?: unknown }).__profilerStream = {
    start: startMetricsStream,
    stop: stopMetricsStream,
  };
  // DEV console hook: toggle the render-core phantom-pixel probe without opening
  // the Performance tab. Mirrors `__profilerStream`.
  // `window.__setPhantomCheck(true)`.
  (window as unknown as { __setPhantomCheck?: (on: boolean) => void }).__setPhantomCheck =
    setPhantomCheckOverlay;
}
