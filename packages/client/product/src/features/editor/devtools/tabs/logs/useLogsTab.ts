import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  DEV_TRACE_CHANNELS,
  getDevTraceStore,
  type DevTraceChannel,
} from "@repo/shared";
import { useMountEffect } from "@repo/shared/react";
import {
  createTraceRecorder,
  filterBackgroundSnapshot,
  type BackgroundTraceSnapshot,
  type TraceRecorderLifecycleSnapshot,
  type TraceRecording,
} from "./traceRecorder";

const ACTIVE_COUNT_REFRESH_MS = 100;
const COPY_CONFIRMATION_MS = 2_000;
const UNAVAILABLE_LIFECYCLE: TraceRecorderLifecycleSnapshot = Object.freeze({
  isRecording: false,
  recordings: Object.freeze([]),
});
const noopUnsubscribe = (): void => {};

export type LogsCopyState =
  | { readonly status: "idle" }
  | { readonly status: "success" }
  | { readonly status: "error"; readonly message: string };

export interface LogsTabState {
  readonly available: boolean;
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
    : "Unable to copy trace JSON";
}

export function useLogsTab(isVisible: () => boolean): LogsTabState {
  const [recorder] = useState(() => {
    const store = getDevTraceStore();
    return store ? createTraceRecorder(store) : null;
  });
  const [selectedChannels, setSelectedChannels] = useState<
    readonly DevTraceChannel[]
  >(() => [...DEV_TRACE_CHANNELS]);
  const [activeCount, setActiveCount] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fullBackgroundSnapshot, setFullBackgroundSnapshot] =
    useState<BackgroundTraceSnapshot | null>(null);
  const [copyState, setCopyState] = useState<LogsCopyState>({ status: "idle" });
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

  useMountEffect(() => recorder?.attach());

  useMountEffect(() => {
    const interval = setInterval(() => {
      if (recorder?.getLifecycleSnapshot().isRecording && isVisible()) {
        setActiveCount(recorder.getActiveCount());
      }
    }, ACTIVE_COUNT_REFRESH_MS);
    return () => clearInterval(interval);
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
    setCopyState({ status: "idle" });

    let write: Promise<void>;
    try {
      const serialized = JSON.stringify(payload, null, 2);
      if (serialized === undefined) {
        throw new Error("Unable to serialize trace JSON");
      }
      const clipboard = navigator.clipboard;
      if (!clipboard) throw new Error("Clipboard is unavailable");
      write = Promise.resolve(clipboard.writeText(serialized));
    } catch (error: unknown) {
      if (copyAttemptRef.current === attempt) {
        setCopyState({ status: "error", message: copyErrorMessage(error) });
      }
      return;
    }

    void write.then(
      () => {
        if (copyAttemptRef.current !== attempt) return;
        setCopyState({ status: "success" });
        copyTimerRef.current = setTimeout(() => {
          if (copyAttemptRef.current !== attempt) return;
          copyTimerRef.current = null;
          setCopyState({ status: "idle" });
        }, COPY_CONFIRMATION_MS);
      },
      (error: unknown) => {
        if (copyAttemptRef.current !== attempt) return;
        setCopyState({ status: "error", message: copyErrorMessage(error) });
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
      kind: "crystal-dev-trace-history",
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
        kind: "crystal-dev-trace-recording",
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
    if (copyState.status === "error") setCopyState({ status: "idle" });
  }, [copyState.status]);

  return {
    available: recorder !== null,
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
