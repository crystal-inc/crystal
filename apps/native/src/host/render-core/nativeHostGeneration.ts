const REACHED_KEY = 'crystal:canvas-host-generation';

/** The number the pages before this one, in the same web view, had come to. */
function reachedBefore(): number {
  try {
    return Number(sessionStorage.getItem(REACHED_KEY)) || 0;
  } catch {
    return 0;
  }
}

// The web view's time origin keeps the hosts of a reloaded page newer than
// those of the page before it, whose requests can still be on the way. The
// kept number does so when the computer's clock was set back between the two:
// the shell refuses every request of a host older than the one it knows.
let latest = Math.max(
  Math.ceil(performance.timeOrigin * 1000),
  reachedBefore(),
);

/** A number for a canvas host, higher than that of every host before it. */
export function nextHostGeneration(): number {
  latest += 1;
  try {
    sessionStorage.setItem(REACHED_KEY, String(latest));
  } catch {
    // Without the store the clock alone orders the pages.
  }
  return latest;
}
