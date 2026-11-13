import { useSyncExternalStore } from 'react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Pause, Play, Volume, VolumeOff } from '@repo/ui-kit/icons';
import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';

import type { VideoPlayback } from './videoPlayback';

function formatTime(seconds: number) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Playback updates stay here, outside the chat and the zoom/pan owner. */
export function VideoControls({ playback }: { playback: VideoPlayback }) {
  const { paused, currentTime, duration, muted, playFailed } =
    useSyncExternalStore(playback.subscribe, playback.getSnapshot);
  const seekable = Number.isFinite(duration) && duration > 0;
  const togglePlayback = () => {
    void playback.toggle();
  };
  return (
    <div
      role='toolbar'
      aria-label='Video playback controls'
      style={PANEL_SURFACE_STYLE}
      className='absolute bottom-4 left-1/2 z-10 flex w-[min(480px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-xl p-2'
    >
      <IconButton
        icon={paused ? Play : Pause}
        ariaLabel={paused ? 'Play' : 'Pause'}
        tooltip={
          playFailed ? 'Playback failed. Try again' : paused ? 'Play' : 'Pause'
        }
        onClick={togglePlayback}
      />
      <span className='shrink-0 text-label tabular-nums text-foreground-secondary'>
        {formatTime(currentTime)}
      </span>
      <input
        type='range'
        aria-label='Video position'
        min={0}
        max={seekable ? duration : 0}
        step={0.1}
        value={seekable ? Math.min(currentTime, duration) : 0}
        disabled={!seekable}
        aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
        className='min-w-0 flex-1 cursor-pointer accent-foreground disabled:cursor-default disabled:opacity-40'
        onChange={(event) => {
          playback.seek(Number(event.currentTarget.value));
        }}
      />
      <span className='shrink-0 text-label tabular-nums text-foreground-secondary'>
        {formatTime(duration)}
      </span>
      <IconButton
        icon={muted ? VolumeOff : Volume}
        ariaLabel={muted ? 'Unmute' : 'Mute'}
        tooltip={muted ? 'Unmute' : 'Mute'}
        onClick={playback.toggleMute}
      />
      {playFailed ? (
        <span role='status' className='sr-only'>
          Playback failed. Try again.
        </span>
      ) : null}
    </div>
  );
}
