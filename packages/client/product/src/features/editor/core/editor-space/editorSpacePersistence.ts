/**
 * Quiet time after the last UI change before the checkpoint is written. A
 * checkpoint validates and serializes every open view into localStorage on the
 * editor's thread, so a pan or zoom, which changes the camera every frame, is
 * written once it stops, never during it. A crash loses at most this much.
 */
export const EDITOR_SPACE_CHECKPOINT_DELAY_MS = 1000;

/** UI checkpoint lifetime only; document, rendering and type-specific state remain with their owners. */
export function createEditorSpacePersistence(writeCheckpoint: () => void) {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };
  const flush = () => {
    cancel();
    if (active) writeCheckpoint();
  };
  return {
    /** Persist a UI change once changes stop; `flush` writes the latest at once. */
    request() {
      if (!active) return;
      cancel();
      timer = setTimeout(flush, EDITOR_SPACE_CHECKPOINT_DELAY_MS);
    },
    flush,
    dispose() {
      active = false;
      cancel();
    },
  };
}
