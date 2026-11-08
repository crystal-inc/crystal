export type ResumeSignal = 'online' | 'offline' | 'visible' | 'pageshow';

/** Recovery hints only. The owning runtime still checks its account and authority. */
export function subscribeResumeSignals(
  listener: (signal: ResumeSignal) => void,
  input: {
    window: Window;
    document: Document;
    signals: readonly ResumeSignal[];
  },
): () => void {
  const cleanups: Array<() => void> = [];
  for (const signal of new Set(input.signals)) {
    const target = signal === 'visible' ? input.document : input.window;
    const event = signal === 'visible' ? 'visibilitychange' : signal;
    const handle = () => {
      if (signal !== 'visible' || input.document.visibilityState === 'visible')
        listener(signal);
    };
    target.addEventListener(event, handle);
    cleanups.push(() => target.removeEventListener(event, handle));
  }
  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}
