import type { RenderCorePresentedScene } from '@repo/renderer';
import type { NativeInvoke } from './NativeInvokeQueue';

type State = Readonly<{
  hostInstance: string;
  sceneGeneration: string;
  presentedSceneGeneration: string | null;
}>;
const integer = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^(0|[1-9][0-9]*)$/.test(value) &&
  value.length <= 20;
function parse(value: unknown): State | null {
  if (typeof value !== 'object' || value === null) return null;
  const state = value as Partial<State>;
  if (
    !integer(state.hostInstance) ||
    state.hostInstance === '0' ||
    !integer(state.sceneGeneration) ||
    !(
      state.presentedSceneGeneration === null ||
      integer(state.presentedSceneGeneration)
    )
  )
    return null;
  if (
    state.presentedSceneGeneration !== null &&
    BigInt(state.presentedSceneGeneration) > BigInt(state.sceneGeneration)
  )
    return null;
  return state as State;
}

/** How long the page waits for a complete frame before it uncovers the canvas anyway. */
const PRESENTATION_WAIT_MS = 5000;
/**
 * The renderer shows its partial frames again this long before the page gives up, so a scene
 * that takes longer uncovers on what is drawn of it, never on the page shown before it.
 */
const COVER_END_LEAD_MS = 250;

/** Short reads leave mutations unblocked; only the native presented callback can satisfy a capture. */
export function createNativePresentationReader(
  invoke: NativeInvoke,
  isAlive: () => boolean,
) {
  return async (
    signal: AbortSignal,
    visibility?: 'covered',
  ): Promise<RenderCorePresentedScene | null> => {
    if (signal.aborted || !isAlive()) return null;
    let covered = visibility === 'covered';
    // The host serializes these reads. End the grant before revealing on a
    // failed receipt, or before a replacement watcher can enqueue its grant.
    const releaseCover = async () => {
      if (!covered || !isAlive()) return;
      covered = false;
      await invoke('read_presentation_state', { coveredUntilMs: 0 });
    };
    let abort!: () => void;
    const cancelled = new Promise<null>((resolve) => {
      abort = () => {
        void releaseCover().catch(() => undefined);
        resolve(null);
      };
      signal.addEventListener('abort', abort, { once: true });
    });
    const deadline = Date.now() + PRESENTATION_WAIT_MS;
    let timedOut = false;
    let timeout: ReturnType<typeof setTimeout>;
    const expired = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, PRESENTATION_WAIT_MS);
    });
    let pause: ReturnType<typeof setTimeout> | undefined;
    let target: State | null = null;
    try {
      while (
        !signal.aborted &&
        !timedOut &&
        isAlive() &&
        Date.now() < deadline
      ) {
        const raw = await Promise.race([
          visibility === 'covered' && target === null
            ? invoke('read_presentation_state', {
                coveredUntilMs: deadline - COVER_END_LEAD_MS,
              })
            : invoke('read_presentation_state'),
          cancelled,
          expired,
        ]);
        if (signal.aborted || !isAlive()) return null;
        const state = parse(raw);
        if (!state) return null;
        target ??= state;
        if (
          state.hostInstance !== target.hostInstance ||
          BigInt(state.sceneGeneration) < BigInt(target.sceneGeneration)
        )
          return null;
        if (
          state.presentedSceneGeneration !== null &&
          BigInt(state.presentedSceneGeneration) >=
            BigInt(target.sceneGeneration) &&
          target.sceneGeneration !== '0'
        ) {
          // A Full receipt ends suppression on the render thread.
          covered = false;
          return {
            hostInstance: state.hostInstance,
            sceneGeneration: state.presentedSceneGeneration,
          };
        }
        await Promise.race([
          new Promise<void>((resolve) => {
            pause = setTimeout(resolve, 32);
          }),
          cancelled,
          expired,
        ]);
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(pause);
      if (covered && isAlive() && !timedOut) {
        // The original timeout still bounds a stalled or broken transport.
        await Promise.race([
          releaseCover().catch(() => expired),
          cancelled,
          expired,
        ]);
      }
      clearTimeout(timeout!);
      signal.removeEventListener('abort', abort);
    }
  };
}
