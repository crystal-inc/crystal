import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  DEV_TRACE_CHANNELS,
  getDevTraceStore,
  type DevTraceChannel,
} from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import {
  setEditorTraceEnabled,
  subscribeEditorTrace,
} from '../../installEditorDevtools';
import {
  createTraceRecorder,
  filterBackgroundSnapshot,
  type BackgroundTraceSnapshot,
  type TraceRecorder,
  type TraceRecorderLifecycleSnapshot,
  type TraceRecording,
} from './traceRecorder';

const ACTIVE_COUNT_REFRESH_MS = 100;
const COPY_CONFIRMATION_MS = 2_000;
const UNAVAILABLE_LIFECYCLE: TraceRecorderLifecycleSnapshot = Object.freeze({
  isRecording: false,
  recordings: Object.freeze([]),
});
const noopUnsubscribe = (): void => {};

export type LogsCopyState =
  | { readonly status: 'idle' }
  | { readonly status: 'success' }
  | { readonly status: 'error'; readonly message: string };

export interface LogsTabState {
  /** Is the trace store installed — i.e. is anything being collected at all? */
  readonly available: boolean;
  /** Flip collection on or off for this tab. Off is the default every session. */
  readonly setTraceEnabled: (enabled: boolean) => void;
  readonly selectedChannels: readonly DevTraceChannel[];
  readonly isRecording: boolean;
  readonly activeCount: number;
  readonly recordings: readonly TraceRecording[];
  readonly historyOpen: boolean;
  readonly backgroundSnapshot: BackgroundTraceSnapshot | null;
  readonly copyState: LogsCopyState;
  readonly setChannelSelected: (
    channel: DevTraceChannel,
    selected: boolean,
  ) => void;
  readonly selectAllChannels: () => void;
  readonly selectNoChannels: () => void;
  readonly startRecording: () => void;
  readonly stopRecording: () => void;
  readonly openHistory: () => void;
  readonly refreshHistory: () => void;
  readonly closeHistory: () => void;
  readonly copyHistory: () => void;
  readonly copyRecording: (recording: TraceRecording) => void;
  readonly deleteRecording: (id: string) => void;
  readonly clearRecordings: () => void;
  readonly dismissCopyError: () => void;
  readonly refreshActiveCount: () => void;
}

function copyErrorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'Unable to copy trace JSON';
}

/** Build a recorder over the installed store, or `null` while the trace is off. */
function recorderForInstalledStore(): TraceRecorder | null {
  const store = getDevTraceStore();
  return store ? createTraceRecorder(store) : null;
}

export function useLogsTab(isVisible: () => boolean): LogsTabState {
  // The trace store can be installed and disposed at runtime, and a recorder is
  // bound to ONE store instance — a recorder over a disposed store subscribes to
  // a publisher nothing writes to any more. So the recorder is state that is
  // swapped (and re-attached) whenever collection is turned on or off.
  const [recorder, setRecorder] = useState<TraceRecorder | null>(
    recorderForInstalledStore,
  );
  const detachRef = useRef<(() => void) | null>(null);
  const [selectedChannels, setSelectedChannels] = useState<
    readonly DevTraceChannel[]
  >(() => [...DEV_TRACE_CHANNELS]);
  const [activeCount, setActiveCount] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fullBackgroundSnapshot, setFullBackgroundSnapshot] =
    useState<BackgroundTraceSnapshot | null>(null);
  const [copyState, setCopyState] = useState<LogsCopyState>({ status: 'idle' });
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyAttemptRef = useRef(0);

  const subscribeLifecycle = useCallback(
    (listener: () => void) =>
      recorder?.subscribeLifecycle(listener) ?? noopUnsubscribe,
    [recorder],
  );
  const getLifecycleSnapshot = useCallback(
    () => recorder?.getLifecycleSnapshot() ?? UNAVAILABLE_LIFECYCLE,
    [recorder],
  );
  const lifecycle = useSyncExternalStore(
    subscribeLifecycle,
    getLifecycleSnapshot,
    getLifecycleSnapshot,
  );

  const refreshActiveCount = useCallback(() => {
    setActiveCount(recorder?.getActiveCount() ?? 0);
  }, [recorder]);

  // Attach the current recorder, and re-attach whenever collection is toggled —
  // by this tab or by anything else holding the switch.
  useMountEffect(() => {
    let currentRecorder: TraceRecorder | null = null;
    const bind = (next: TraceRecorder | null): void => {
      detachRef.current?.();
      detachRef.current = next?.attach() ?? null;
      currentRecorder = next;
    };
    bind(recorder);
    const unsubscribe = subscribeEditorTrace(() => {
      const next = recorderForInstalledStore();
      bind(next);
      setRecorder(next);
    });
    const interval = setInterval(() => {
      if (currentRecorder?.getLifecycleSnapshot().isRecording && isVisible()) {
        setActiveCount(currentRecorder.getActiveCount());
      }
    }, ACTIVE_COUNT_REFRESH_MS);
    return () => {
      clearInterval(interval);
      unsubscribe();
      detachRef.current?.();
      detachRef.current = null;
    };
  });

  useMountEffect(() => () => {
    copyAttemptRef.current += 1;
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
  });

  const setChannelSelected = useCallback(
    (channel: DevTraceChannel, selected: boolean) => {
      if (recorder?.getLifecycleSnapshot().isRecording) return;
      setSelectedChannels((current) =>
        selected
          ? DEV_TRACE_CHANNELS.filter(
              (candidate) =>
                candidate === channel || current.includes(candidate),
            )
          : current.filter((candidate) => candidate !== channel),
      );
    },
    [recorder],
  );

  const selectAllChannels = useCallback(() => {
    if (recorder?.getLifecycleSnapshot().isRecording) return;
    setSelectedChannels([...DEV_TRACE_CHANNELS]);
  }, [recorder]);

  const selectNoChannels = useCallback(() => {
    if (recorder?.getLifecycleSnapshot().isRecording) return;
    setSelectedChannels([]);
  }, [recorder]);

  const startRecording = useCallback(() => {
    if (!recorder) return;
    recorder.start(selectedChannels);
    setActiveCount(recorder.getActiveCount());
  }, [recorder, selectedChannels]);

  const stopRecording = useCallback(() => {
    if (!recorder) return;
    recorder.stop();
    setActiveCount(recorder.getActiveCount());
  }, [recorder]);

  const openHistory = useCallback(() => {
    if (!recorder) return;
    if (!fullBackgroundSnapshot) {
      setFullBackgroundSnapshot(recorder.snapshotBackground());
    }
    setHistoryOpen(true);
  }, [fullBackgroundSnapshot, recorder]);

  const refreshHistory = useCallback(() => {
    if (!recorder) return;
    setFullBackgroundSnapshot(recorder.snapshotBackground());
  }, [recorder]);

  const closeHistory = useCallback(() => setHistoryOpen(false), []);

  const copyJson = useCallback((payload: unknown) => {
    const attempt = ++copyAttemptRef.current;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyState({ status: 'idle' });

    let write: Promise<void>;
    try {
      const serialized = JSON.stringify(payload, null, 2);
      if (serialized === undefined) {
        throw new Error('Unable to serialize trace JSON');
      }
      const clipboard = navigator.clipboard;
      if (!clipboard) throw new Error('Clipboard is unavailable');
      write = Promise.resolve(clipboard.writeText(serialized));
    } catch (error: unknown) {
      if (copyAttemptRef.current === attempt) {
        setCopyState({ status: 'error', message: copyErrorMessage(error) });
      }
      return;
    }

    void write.then(
      () => {
        if (copyAttemptRef.current !== attempt) return;
        setCopyState({ status: 'success' });
        copyTimerRef.current = setTimeout(() => {
          if (copyAttemptRef.current !== attempt) return;
          copyTimerRef.current = null;
          setCopyState({ status: 'idle' });
        }, COPY_CONFIRMATION_MS);
      },
      (error: unknown) => {
        if (copyAttemptRef.current !== attempt) return;
        setCopyState({ status: 'error', message: copyErrorMessage(error) });
      },
    );
  }, []);

  const filteredBackgroundSnapshot = useMemo(
    () =>
      fullBackgroundSnapshot
        ? filterBackgroundSnapshot(fullBackgroundSnapshot, selectedChannels)
        : null,
    [fullBackgroundSnapshot, selectedChannels],
  );

  const copyHistory = useCallback(() => {
    if (!filteredBackgroundSnapshot) return;
    copyJson({
      version: 1,
      kind: 'crystal-dev-trace-history',
      capturedAt: filteredBackgroundSnapshot.capturedAt,
      channels: selectedChannels,
      sourceDroppedEntries: filteredBackgroundSnapshot.sourceDroppedEntries,
      firstSequence: filteredBackgroundSnapshot.firstSequence,
      lastSequence: filteredBackgroundSnapshot.lastSequence,
      entryCount: filteredBackgroundSnapshot.entries.length,
      entries: filteredBackgroundSnapshot.entries,
    });
  }, [copyJson, filteredBackgroundSnapshot, selectedChannels]);

  const copyRecording = useCallback(
    (recording: TraceRecording) => {
      copyJson({
        version: 1,
        kind: 'crystal-dev-trace-recording',
        id: recording.id,
        startedAt: recording.startedAt,
        endedAt: recording.endedAt,
        durationMs: recording.durationMs,
        channels: recording.channels,
        droppedEvents: recording.droppedEvents,
        entryCount: recording.entries.length,
        entries: recording.entries,
      });
    },
    [copyJson],
  );

  const deleteRecording = useCallback(
    (id: string) => {
      recorder?.deleteRecording(id);
    },
    [recorder],
  );

  const clearRecordings = useCallback(() => {
    recorder?.clearRecordings();
  }, [recorder]);

  const dismissCopyError = useCallback(() => {
    if (copyState.status === 'error') setCopyState({ status: 'idle' });
  }, [copyState.status]);

  return {
    available: recorder !== null,
    setTraceEnabled: setEditorTraceEnabled,
    selectedChannels,
    isRecording: lifecycle.isRecording,
    activeCount,
    recordings: lifecycle.recordings,
    historyOpen,
    backgroundSnapshot: filteredBackgroundSnapshot,
    copyState,
    setChannelSelected,
    selectAllChannels,
    selectNoChannels,
    startRecording,
    stopRecording,
    openHistory,
    refreshHistory,
    closeHistory,
    copyHistory,
    copyRecording,
    deleteRecording,
    clearRecordings,
    dismissCopyError,
    refreshActiveCount,
  };
}
