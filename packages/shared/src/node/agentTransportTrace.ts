import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDevTraceStore, installDevTrace } from '../utils/devTrace';
import {
  agentTransportLabels,
  isAgentTransportStage,
} from '../utils/agentTransportTrace';

let activeDispose: (() => void) | undefined;
const MAX_QUEUED = 512;
const MAX_RECORDS = 10_000;

/** Explicit local diagnostics only. Never print provider traffic to its stdio transport. */
export function installAgentTransportFileTrace(): () => void {
  if (process.env.CRYSTAL_AGENT_TRACE !== '1' || activeDispose) return () => {};
  try {
    const owned = !getDevTraceStore();
    const store = getDevTraceStore() ?? installDevTrace();
    const path = join(
      tmpdir(),
      `crystal-agent-transport-${process.pid}.ndjson`,
    );
    let queue: string[] = [],
      admitted = 0,
      dropped = 0,
      stopped = false,
      firstWrite = true;
    const flush = () => {
      if (!queue.length) return;
      const batch = queue;
      queue = [];
      try {
        appendFileSync(path, batch.join(''), {
          encoding: 'utf8',
          mode: 0o600,
          flag: firstWrite ? 'w' : 'a',
        });
        firstWrite = false;
      } catch {
        dropped += batch.length;
      }
    };
    const unsubscribe = store.subscribe((entry) => {
      if (stopped || entry.event !== 'design-agent.transport') return;
      try {
        if (!isAgentTransportStage(entry.details.stage)) return;
        if (queue.length >= MAX_QUEUED || admitted >= MAX_RECORDS - 1) {
          dropped++;
          return;
        }
        // Re-project the event: even another publisher using this event name cannot write content.
        const record: Record<string, string | number | boolean> = {
          stage: entry.details.stage,
        };
        for (const key of [
          'utcMs',
          'monotonicMs',
          'sequence',
          'bytes',
          'imageCount',
          'queueDepth',
        ] as const) {
          const value = entry.details[key];
          if (
            typeof value === 'number' &&
            Number.isFinite(value) &&
            value >= 0 &&
            (key === 'monotonicMs' || Number.isSafeInteger(value))
          )
            record[key] = value;
        }
        for (const key of [
          'assignmentKey',
          'operationKey',
          'callKey',
          'turnKey',
          'clockId',
        ] as const) {
          const value = entry.details[key];
          if (
            typeof value === 'string' &&
            (key === 'clockId' ? /^[a-f0-9]{16}$/ : /^[a-f0-9]{64}$/).test(
              value,
            )
          )
            record[key] = value;
        }
        Object.assign(record, agentTransportLabels(entry.details));
        if (
          entry.details.visibilityState === 'visible' ||
          entry.details.visibilityState === 'hidden'
        )
          record.visibilityState = entry.details.visibilityState;
        if (typeof entry.details.hasFocus === 'boolean')
          record.hasFocus = entry.details.hasFocus;
        queue.push(`${JSON.stringify(record)}\n`);
        admitted++;
      } catch {
        dropped++;
      }
    });
    const timer = setInterval(flush, 500);
    timer.unref();
    const dispose = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      unsubscribe();
      process.removeListener('exit', dispose);
      flush();
      if (dropped) {
        try {
          appendFileSync(
            path,
            `${JSON.stringify({ kind: 'dropped', droppedRecords: dropped, utcMs: Date.now() })}\n`,
            { encoding: 'utf8', mode: 0o600, flag: firstWrite ? 'w' : 'a' },
          );
        } catch {
          /* Diagnostics remain best-effort even during process teardown. */
        }
      }
      if (owned) store.dispose();
      if (activeDispose === dispose) activeDispose = undefined;
    };
    process.once('exit', dispose);
    activeDispose = dispose;
    return dispose;
  } catch {
    return () => {};
  }
}
