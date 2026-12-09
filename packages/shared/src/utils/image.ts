export function readFileAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target!.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function getImageDimensions(
  file: File,
): Promise<{ width: number; height: number }> {
  return createImageBitmap(file).then((bitmap) => {
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  });
}
