import { Tooltip } from '@repo/ui-kit/overlays';
import { DEV_TRACE_CHANNELS, type DevTraceChannel } from "@repo/shared";

interface ChannelSelectorProps {
  readonly selectedChannels: readonly DevTraceChannel[];
  readonly disabled: boolean;
  readonly onChannelChange: (
    channel: DevTraceChannel,
    selected: boolean,
  ) => void;
  readonly onAll: () => void;
  readonly onNone: () => void;
}

export function ChannelSelector({
  selectedChannels,
  disabled,
  onChannelChange,
  onAll,
  onNone,
}: ChannelSelectorProps) {
  return (
    <fieldset className="border-b border-border pb-3">
      <legend className="sr-only">Trace channels</legend>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold">channels</span>
        <div className="flex gap-1">
          <button
            type="button"
            disabled={disabled}
            onClick={onAll}
            className="rounded bg-black/30 px-2 py-0.5 enabled:hover:bg-black/50 disabled:opacity-50"
          >
            All
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onNone}
            className="rounded bg-black/30 px-2 py-0.5 enabled:hover:bg-black/50 disabled:opacity-50"
          >
            None
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        {DEV_TRACE_CHANNELS.map((channel) => (
          <label
            key={channel}
            className="flex min-w-0 items-center gap-1 text-foreground-muted"
          >
            <input
              type="checkbox"
              checked={selectedChannels.includes(channel)}
              disabled={disabled}
              onChange={(event) =>
                onChannelChange(channel, event.target.checked)
              }
            />
            <Tooltip text={channel}>
              <span className="truncate">
                {channel}
              </span>
            </Tooltip>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
