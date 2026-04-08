const loaded = new Set<string>();

export function loadGoogleFont(family: string, weights?: number[]): void {
  const key = `${family}:${(weights ?? [400]).join(',')}`;
  if (loaded.has(key)) return;
  loaded.add(key);

  const weightStr = (weights ?? [400]).join(';');
  const encoded = encodeURIComponent(family).replace(/%20/g, '+');
  const url = `https://fonts.googleapis.com/css2?family=${encoded}:wght@${weightStr}&display=swap`;

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  document.head.appendChild(link);
}

export function loadGoogleFontPreview(family: string): void {
  loadGoogleFont(family, [400]);
}
