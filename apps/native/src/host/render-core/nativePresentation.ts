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

/** Short reads leave mutations unblocked; only the native presented callback can satisfy a capture. */
export function createNativePresentationReader(
  invoke: NativeInvoke,
  isAlive: () => boolean,
) {
  return async (
    signal: AbortSignal,
  ): Promise<RenderCorePresentedScene | null> => {
    if (signal.aborted || !isAlive()) return null;
    let abort!: () => void;
    const cancelled = new Promise<null>((resolve) => {
      abort = () => resolve(null);
      signal.addEventListener('abort', abort, { once: true });
    });
    const deadline = Date.now() + 5000;
    let timeout: ReturnType<typeof setTimeout>;
    const expired = new Promise<null>((resolve) => {
      timeout = setTimeout(() => resolve(null), 5000);
    });
    let target: State | null = null;
    try {
      while (!signal.aborted && isAlive() && Date.now() < deadline) {
        const raw = await Promise.race([
          invoke('read_presentation_state'),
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
        )
          return {
            hostInstance: state.hostInstance,
            sceneGeneration: state.presentedSceneGeneration,
          };
        await Promise.race([
          new Promise((resolve) => setTimeout(resolve, 32)),
          cancelled,
        ]);
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout!);
      signal.removeEventListener('abort', abort);
    }
  };
}
