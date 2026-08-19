import type { ReactNode } from "react";
import type { TraceRecording } from "../traceRecorder";

interface RecordingListProps {
  readonly isRecording: boolean;
  readonly activeCount: number;
  readonly recordings: readonly TraceRecording[];
  readonly beforeCompletedList: ReactNode;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onCopy: (recording: TraceRecording) => void;
  readonly onDelete: (id: string) => void;
  readonly onClear: () => void;
}

function eventsLabel(count: number): string {
  return `${count} ${count === 1 ? "event" : "events"}`;
}

export function RecordingList({
  isRecording,
  activeCount,
  recordings,
  beforeCompletedList,
  onStart,
  onStop,
  onCopy,
  onDelete,
  onClear,
}: RecordingListProps) {
  return (
    <>
      <section className="border-b border-border py-3">
        <div className="flex items-center justify-between">
          <span
            className={isRecording ? "text-red-400" : "text-foreground-muted"}
          >
            {isRecording
              ? `Recording · ${eventsLabel(activeCount)}`
              : "Not recording"}
          </span>
          <button
            type="button"
            onClick={isRecording ? onStop : onStart}
            className="rounded-md bg-black/30 px-3 py-0.5 hover:bg-black/50"
          >
            {isRecording ? "Stop" : "Start"}
          </button>
        </div>
      </section>
      {beforeCompletedList}
      <section className="pt-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="font-semibold">recordings</div>
          <button
            type="button"
            disabled={recordings.length === 0}
            onClick={onClear}
            className="rounded-md bg-black/30 px-2 py-0.5 enabled:hover:bg-black/50 disabled:opacity-50"
          >
            Clear recordings
          </button>
        </div>
        <ul aria-label="Completed recordings" className="space-y-2">
          {recordings.length === 0 ? (
            <li className="text-foreground-muted">no recordings</li>
          ) : (
            recordings.map((recording) => (
              <li
                key={recording.id}
                aria-label="Completed recording"
                className="rounded-md bg-black/20 p-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div>
                      {eventsLabel(recording.entries.length)} ·{" "}
                      {recording.durationMs} ms · {recording.channels.length}{" "}
                      {recording.channels.length === 1 ? "channel" : "channels"}
                    </div>
                    <div className="text-caption text-foreground-muted">
                      {new Date(recording.startedAt).toISOString()}
                    </div>
                    <div className="max-w-56 truncate text-caption text-foreground-muted">
                      {recording.channels.length > 0
                        ? recording.channels.join(", ")
                        : "no channels"}
                    </div>
                    {recording.droppedEvents > 0 ? (
                      <div className="text-amber-400">
                        {recording.droppedEvents} dropped
                      </div>
                    ) : null}
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      aria-label="Copy recording JSON"
                      onClick={() => onCopy(recording)}
                      className="rounded-md bg-black/30 px-2 py-0.5 hover:bg-black/50"
                    >
                      Copy JSON
                    </button>
                    <button
                      type="button"
                      aria-label="Delete recording"
                      onClick={() => onDelete(recording.id)}
                      className="rounded-md bg-black/30 px-2 py-0.5 hover:bg-black/50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </li>
            ))
          )}
        </ul>
      </section>
    </>
  );
}
