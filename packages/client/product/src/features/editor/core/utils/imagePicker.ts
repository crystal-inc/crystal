let openRegisteredPicker: (() => void) | null = null;

export function registerImagePickerAction(open: () => void): () => void {
  openRegisteredPicker = open;
  return () => {
    if (openRegisteredPicker === open) openRegisteredPicker = null;
  };
}

export function openImagePicker() {
  openRegisteredPicker?.();
}
