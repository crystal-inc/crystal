import {
  LocalAgentEditorRequestError,
  type ClientHost,
} from '@repo/product/platform';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type {
  captureNativeGeometryFonts,
  NativeGeometryFontCursor,
  NativeGeometryFontPacket,
} from '../render-core/nativeGeometryFonts';
import type {
  GeometryWorkerCommand,
  GeometryWorkerReply,
} from './geometryWorkerProtocol';

type Measure = NonNullable<ClientHost['measureAgentGeometry']>;
export interface GeometryWorkerPort {
  onmessage: ((event: MessageEvent<GeometryWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(command: GeometryWorkerCommand): void;
  terminate(): void;
}

export interface GeometryWorkerClient extends Measure {
  /**
   * Keep the worker, its WASM heap, font replica and retained scene while the caller
   * holds the lease (an agent turn or panel). With a provider, start the worker and
   * replay the canvas fonts now, so the first measurement does not pay for it.
   */
  retain(provider?: TextLayoutMetricsProvider | null): () => void;
}

/** How long an unleased worker outlives its last request. It covers the pauses between
 * one agent turn's tool calls when no owner declared the turn. */
export const UNLEASED_IDLE_MS = 5 * 60_000;

const NO_FONTS = { faces: [], missing: [] };

interface Replica {
  readonly port: GeometryWorkerPort;
  ready: boolean;
  cursor: NativeGeometryFontCursor | null;
  onReady?: () => void;
}

interface Job {
  readonly id: number;
  begin(target: Replica): void;
  deliver(reply: Exclude<GeometryWorkerReply, { type: 'ready' }>): void;
  /** The worker is gone; nothing more will arrive for this job. */
  lost(error: unknown): void;
}

/**
 * One worker serves every document; its retained scene and font replica each
 * rebuild when their source changes. Jobs run one at a time. Only a transport
 * failure or a worker reporting untrustworthy state retires it: a domain error
 * or an abandoned request leaves it warm.
 */
/** How long a new worker may take to load before it counts as failed. */
const STARTUP_TIMEOUT_MS = 5_000;
/** How long a cancelled job may keep the worker before it is retired. */
const ABANDON_GRACE_MS = 5_000;

export function createGeometryWorkerClient(
  start: () => GeometryWorkerPort,
  capture: typeof captureNativeGeometryFonts,
  idleMs = UNLEASED_IDLE_MS,
  /** Called once a worker is retired, with the font state it replayed. */
  onRetire?: () => void,
): GeometryWorkerClient {
  let replica: Replica | undefined;
  let active: Job | undefined;
  const queued = new Set<Job>();
  let leases = 0;
  let retireWhenIdle = false;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;

  function retire() {
    clearTimeout(idle);
    if (!replica) return;
    replica.port.terminate();
    replica = undefined;
    onRetire?.();
  }
  function post(target: Replica, command: GeometryWorkerCommand) {
    try {
      target.port.postMessage(command);
    } catch (error) {
      broken(target, error);
    }
  }
  function broken(target: Replica, error: unknown) {
    if (replica !== target) return;
    retire();
    active?.lost(error);
  }
  function connect(): Replica {
    const target: Replica = { port: start(), ready: false, cursor: null };
    // A worker whose module never loads may report nothing at all.
    const startup = setTimeout(() => {
      if (!target.ready)
        broken(target, new Error('Geometry worker did not start'));
    }, STARTUP_TIMEOUT_MS);
    target.port.onmessage = ({ data }) => {
      if (replica !== target) return;
      if (data.type === 'ready') {
        if (target.ready) return;
        target.ready = true;
        clearTimeout(startup);
        const onReady = target.onReady;
        target.onReady = undefined;
        onReady?.();
      } else if (data.id === active?.id) {
        if ('cursor' in data) target.cursor = data.cursor;
        active.deliver(data);
      }
    };
    target.port.onerror = (event) =>
      broken(
        target,
        new Error(event.message || 'Geometry worker failed to load'),
      );
    target.port.onmessageerror = () =>
      broken(target, new Error('Geometry worker message could not be decoded'));
    return target;
  }
  function run(job: Job) {
    clearTimeout(idle);
    active = job;
    try {
      const target = (replica ??= connect());
      if (target.ready) job.begin(target);
      else target.onReady = () => job.begin(target);
    } catch (error) {
      retire();
      job.lost(error);
    }
  }
  function schedule(job: Job) {
    if (active) queued.add(job);
    else run(job);
  }
  function finished(job: Job) {
    if (active !== job) return;
    active = undefined;
    const entry = queued.values().next();
    if (!entry.done) {
      queued.delete(entry.value);
      run(entry.value);
    } else if (leases === 0 && replica) {
      if (retireWhenIdle) retire();
      else idle = setTimeout(retire, idleMs);
    }
  }

  const measure: Measure = (request, provider, loadFonts, signal, observe) =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      retireWhenIdle = false;
      let settled = false;
      let target: Replica | undefined;
      const settle = (complete: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', abort);
        complete();
      };
      // Answer the caller now; the worker stays busy until it acknowledges.
      // One that never does would hold every later job behind it: past a
      // grace period it is retired and the queue moves on to a fresh one.
      const abandon = (complete: () => void) => {
        settle(complete);
        if (!target) return;
        const worker = target;
        post(worker, { type: 'cancel', id: job.id });
        setTimeout(() => {
          if (active === job)
            broken(
              worker,
              new Error('Geometry worker did not release a cancelled job'),
            );
        }, ABANDON_GRACE_MS);
      };
      const job: Job = {
        id: ++sequence,
        begin(worker) {
          target = worker;
          if (settled) {
            finished(job);
            return;
          }
          post(worker, {
            type: 'measure',
            request,
            id: job.id,
            observe: !!observe,
          });
        },
        async deliver(data) {
          switch (data.type) {
            case 'fonts-needed': {
              const answer = (packet: NativeGeometryFontPacket | null) => {
                if (target) post(target, { type: 'fonts', id: job.id, packet });
              };
              if (settled) {
                answer(null);
                return;
              }
              try {
                const fonts = await loadFonts(data.usages, signal);
                const packet = settled
                  ? null
                  : await capture(provider, data.usages, fonts, target!.cursor);
                // Without a replica of the canvas fonts the caller measures itself.
                if (!packet) settle(() => resolve(null));
                answer(packet);
              } catch (error) {
                settle(() => reject(error));
                answer(null);
              }
              return;
            }
            case 'observation':
              if (settled) return;
              try {
                observe?.(data.event);
              } catch {
                /* Telemetry cannot fail a request. */
              }
              return;
            case 'result':
              settle(() => resolve(data.result));
              finished(job);
              return;
            case 'error':
              if (data.fatal) retire();
              // A fatal error is the worker failing, not the request: the
              // caller can still measure on its own thread.
              settle(() =>
                reject(
                  data.fatal
                    ? new Error(`Geometry worker failed: ${data.detail}`)
                    : new LocalAgentEditorRequestError(data.code, data.detail),
                ),
              );
              finished(job);
              return;
          }
        },
        lost(error) {
          settle(() => reject(error));
          finished(job);
        },
      };
      function abort() {
        if (queued.delete(job)) settle(() => reject(signal.reason));
        else abandon(() => reject(signal.reason));
      }
      signal.addEventListener('abort', abort, { once: true });
      schedule(job);
    });

  function prime(provider: TextLayoutMetricsProvider) {
    const job: Job = {
      id: ++sequence,
      async begin(worker) {
        try {
          const packet = await capture(provider, [], NO_FONTS, worker.cursor);
          if (packet && replica === worker && active === job) {
            post(worker, { type: 'prime', id: job.id, packet });
            return;
          }
        } catch {
          /* A failed warm-up leaves the first measurement to replay fonts. */
        }
        finished(job);
      },
      deliver(data) {
        if (data.type === 'error' && data.fatal) retire();
        finished(job);
      },
      lost: () => finished(job),
    };
    schedule(job);
  }

  return Object.assign(measure, {
    retain(provider?: TextLayoutMetricsProvider | null) {
      leases++;
      retireWhenIdle = false;
      clearTimeout(idle);
      if (provider) prime(provider);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--leases > 0) return;
        if (active) retireWhenIdle = true;
        else retire();
      };
    },
  });
}
