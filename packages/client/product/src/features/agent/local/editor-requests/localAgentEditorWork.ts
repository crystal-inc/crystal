import type {
  LocalAgentEditorWorkObserver,
  LocalAgentEditorWorkStage,
} from '@repo/api-contracts/local-ai/helper';

import { startDevWorkTiming } from '@repo/shared';

let workSequence = 0;

type Event = Parameters<LocalAgentEditorWorkObserver>[0];
/** One active stage and constant-size timing state; no payloads or resource identifiers. */
export function localAgentEditorWork(
  observer?: LocalAgentEditorWorkObserver,
  signal?: AbortSignal,
) {
  const workId = ++workSequence;
  let active: LocalAgentEditorWorkStage | undefined;
  let startedAt = 0;
  let finishTiming: ReturnType<typeof startDevWorkTiming> | undefined;
  let execution: 'sync' | 'async' = 'sync';
  const emit = (event: Event) => {
    try {
      observer?.(event);
    } catch {
      /* Diagnostics cannot fail work. */
    }
  };
  const end = (
    state: Event['state'] = 'completed',
    metrics: Partial<Event> = {},
  ) => {
    if (!active) return;
    finishTiming?.(state === 'failed' ? 'threw' : 'completed');
    finishTiming = undefined;
    emit({
      stage: active,
      state,
      elapsedMs: performance.now() - startedAt,
      execution,
      ...metrics,
    });
    active = undefined;
  };
  return {
    start(
      stage: LocalAgentEditorWorkStage,
      mode: 'sync' | 'async',
      metrics: Partial<Event> = {},
    ) {
      end();
      active = stage;
      execution = mode;
      startedAt = performance.now();
      finishTiming = startDevWorkTiming(`agent.editor.${stage}`, () => ({
        workId,
        execution: mode,
        items: metrics.itemCount ?? null,
        bytes: metrics.byteCount ?? null,
      }));
      emit({ stage, state: 'started', elapsedMs: 0, execution, ...metrics });
    },
    end,
    fail() {
      end(signal?.aborted ? 'cancelled' : 'failed');
    },
  };
}
