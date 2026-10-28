const PLAYBACK_EVENTS = [
  'loadedmetadata',
  'durationchange',
  'timeupdate',
  'play',
  'pause',
  'ended',
  'volumechange',
  'emptied',
] as const;

/** One subscription owner for a mounted video; no polling or frame loop. */
export function createVideoPlayback(video: HTMLVideoElement) {
  let playFailed = false;
  const read = () => ({
    playFailed,
    paused: video.paused || video.ended,
    currentTime: video.currentTime,
    duration: video.duration,
    muted: video.muted || video.volume === 0,
  });
  let snapshot = read();
  const listeners = new Set<() => void>();
  const publish = () => {
    const next = read();
    if (
      next.playFailed === snapshot.playFailed &&
      next.paused === snapshot.paused &&
      next.currentTime === snapshot.currentTime &&
      Object.is(next.duration, snapshot.duration) &&
      next.muted === snapshot.muted
    )
      return;
    snapshot = next;
    for (const notify of listeners) notify();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      listeners.add(notify);
      if (listeners.size === 1)
        for (const event of PLAYBACK_EVENTS)
          video.addEventListener(event, publish);
      publish();
      return () => {
        listeners.delete(notify);
        if (listeners.size === 0)
          for (const event of PLAYBACK_EVENTS)
            video.removeEventListener(event, publish);
      };
    },
    async toggle() {
      playFailed = false;
      try {
        if (!video.paused && !video.ended) video.pause();
        else {
          if (video.ended) video.currentTime = 0;
          await video.play();
        }
      } catch {
        playFailed = true;
      }
      publish();
    },
    seek(seconds: number) {
      if (
        Number.isFinite(seconds) &&
        Number.isFinite(video.duration) &&
        video.duration > 0
      ) {
        video.currentTime = Math.max(0, Math.min(video.duration, seconds));
        publish();
      }
    },
    toggleMute() {
      if (video.muted || video.volume === 0) {
        if (video.volume === 0) video.volume = 1;
        video.muted = false;
      } else video.muted = true;
      publish();
    },
  };
}

export type VideoPlayback = ReturnType<typeof createVideoPlayback>;
