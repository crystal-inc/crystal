import { BackgroundHistory } from "./components/BackgroundHistory";
import { ChannelSelector } from "./components/ChannelSelector";
import { RecordingList } from "./components/RecordingList";
import type { LogsTabState } from "./useLogsTab";

interface LogsTabProps {
  readonly state: LogsTabState;
}

export function LogsTab({ state }: LogsTabProps) {
  if (!state.available) {
    return (
      <div className="p-3 text-foreground-muted">
        <div className="font-semibold text-foreground">Trace unavailable</div>
        <p>The development trace store is not installed.</p>
      </div>
    );
  }

  return (
    <div className="max-h-[80vh] overflow-y-auto overscroll-contain p-3">
      <ChannelSelector
        selectedChannels={state.selectedChannels}
        disabled={state.isRecording}
        onChannelChange={state.setChannelSelected}
        onAll={state.selectAllChannels}
        onNone={state.selectNoChannels}
      />
      <RecordingList
        isRecording={state.isRecording}
        activeCount={state.activeCount}
        recordings={state.recordings}
        beforeCompletedList={
          <BackgroundHistory
            open={state.historyOpen}
            snapshot={state.backgroundSnapshot}
            onOpen={state.openHistory}
            onRefresh={state.refreshHistory}
            onClose={state.closeHistory}
            onCopy={state.copyHistory}
          />
        }
        onStart={state.startRecording}
        onStop={state.stopRecording}
        onCopy={state.copyRecording}
        onDelete={state.deleteRecording}
        onClear={state.clearRecordings}
      />
      {state.copyState.status === "success" ? (
        <div role="status" className="mt-2 text-green-400">
          Copied
        </div>
      ) : null}
      {state.copyState.status === "error" ? (
        <div
          role="alert"
          className="mt-2 flex items-center justify-between gap-2 text-red-400"
        >
          <span>Copy failed: {state.copyState.message}</span>
          <button
            type="button"
            onClick={state.dismissCopyError}
            className="rounded-md bg-black/30 px-2 py-0.5 hover:bg-black/50"
          >
            Dismiss
          </button>
        </div>
      ) : null}
    </div>
  );
}
