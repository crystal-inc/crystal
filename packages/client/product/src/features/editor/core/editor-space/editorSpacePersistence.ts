/** UI checkpoint lifetime only; document, rendering and type-specific state remain with their owners. */
export function createEditorSpacePersistence(writeCheckpoint: () => void) {
  let active = true;
  const flush = () => {
    if (active) writeCheckpoint();
  };
  return {
    // Persist each UI change; explicit flush also checkpoints the final owner state.
    request: flush,
    flush,
    dispose() {
      active = false;
    },
  };
}
