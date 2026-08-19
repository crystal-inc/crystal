import { memo } from "react";
import type { BackgroundTraceSnapshot } from "../traceRecorder";

export const BACKGROUND_HISTORY_RENDER_LIMIT = 200;
const EMPTY_RENDERED_ENTRIES: BackgroundTraceSnapshot["entries"] =
  Object.freeze([]);

interface BackgroundHistoryProps {
  readonly open: boolean;
  readonly snapshot: BackgroundTraceSnapshot | null;
  readonly onOpen: () => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
  readonly onCopy: () => void;
}

function sequenceRange(snapshot: BackgroundTraceSnapshot): string {
  if (snapshot.firstSequence === null) return "empty";
  return `${snapshot.firstSequence}–${snapshot.lastSequence}`;
}

export const BackgroundHistory = memo(function BackgroundHistory({
  open,
  snapshot,
  onOpen,
  onRefresh,
  onClose,
  onCopy,
}: BackgroundHistoryProps) {
  if (!open) {
    return (
      <section className="border-b border-border py-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-semibold">background history</div>
            <p className="text-foreground-muted">
              Open an immutable snapshot of the bounded trace history.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpen}
            className="rounded-md bg-black/30 px-2 py-0.5 hover:bg-black/50"
          >
            Open history
          </button>
        </div>
      </section>
    );
  }

  const renderedEntries =
    snapshot && snapshot.entries.length > BACKGROUND_HISTORY_RENDER_LIMIT
      ? snapshot.entries.slice(-BACKGROUND_HISTORY_RENDER_LIMIT)
      : (snapshot?.entries ?? EMPTY_RENDERED_ENTRIES);

  return (
    <section
      role="region"
      aria-label="Background trace history"
      className="border-b border-border py-3"
    >
      <div className="flex items-center justify-between">
        <div className="font-semibold">background history</div>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-md bg-black/30 px-2 py-0.5 hover:bg-black/50"
          >
            Refresh history
          </button>
          <button
            type="button"
            onClick={onCopy}
            disabled={!snapshot}
            className="rounded-md bg-black/30 px-2 py-0.5 enabled:hover:bg-black/50 disabled:opacity-50"
          >
            Copy history JSON
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-black/30 px-2 py-0.5 hover:bg-black/50"
          >
            Close history
          </button>
        </div>
      </div>
      {snapshot ? (
        <>
          <p className="mt-1 text-foreground-muted">
            {snapshot.entries.length}{" "}
            {snapshot.entries.length === 1 ? "entry" : "entries"} · sequences{" "}
            {sequenceRange(snapshot)} · source dropped{" "}
            {snapshot.sourceDroppedEntries} · captured{" "}
            {new Date(snapshot.capturedAt).toISOString()}
          </p>
          {snapshot.entries.length > BACKGROUND_HISTORY_RENDER_LIMIT ? (
            <p className="mt-1 text-foreground-muted">
              Showing newest {renderedEntries.length} of{" "}
              {snapshot.entries.length} entries.
            </p>
          ) : null}
          <ol
            aria-label="Background trace entries"
            className="mt-2 max-h-48 space-y-1 overflow-y-auto overscroll-contain rounded-md bg-black/20 p-2"
          >
            {snapshot.entries.length === 0 ? (
              <li className="text-foreground-muted">no matching entries</li>
            ) : (
              renderedEntries.map((entry) => (
                <li key={entry.sequence} className="break-words">
                  <span className="text-foreground-muted">
                    #{entry.sequence} +{entry.elapsedMs}ms
                  </span>{" "}
                  {entry.event}
                  <pre className="whitespace-pre-wrap text-caption text-foreground-muted">
                    {JSON.stringify(entry.details)}
                  </pre>
                </li>
              ))
            )}
          </ol>
        </>
      ) : null}
    </section>
  );
});
