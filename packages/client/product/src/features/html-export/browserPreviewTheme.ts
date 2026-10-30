export interface BrowserPreviewTheme {
  readonly scheme: 'light' | 'dark';
  readonly variables: string;
}

/** Copy only app chrome roles into the independent preview document. */
export function readBrowserPreviewTheme(): BrowserPreviewTheme | undefined {
  if (typeof document === 'undefined') return undefined;
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const properties = [
    '--app-surface-bg',
    '--app-shell-bg',
    '--panel-input-bg',
    '--app-control-hover-bg',
    '--app-ink',
    '--app-label-muted',
    '--panel-border',
    '--foreground',
    '--app-surface-shadow',
    '--font-sans',
    '--text-control',
    '--text-caption',
    '--spacing-control',
  ];
  return {
    scheme: root.classList.contains('dark') ? 'dark' : 'light',
    variables: properties
      .flatMap((property) => {
        const value = style.getPropertyValue(property).trim();
        return value ? [`${property}:${value};`] : [];
      })
      .join(''),
  };
}
