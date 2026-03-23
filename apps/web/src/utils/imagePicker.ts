let inputEl: HTMLInputElement | null = null;

export function registerImagePickerInput(el: HTMLInputElement | null) {
  inputEl = el;
}

export function openImagePicker() {
  inputEl?.click();
}
