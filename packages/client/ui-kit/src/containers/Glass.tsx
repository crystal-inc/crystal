import { cloneElement, isValidElement, type ReactElement, type CSSProperties } from 'react';

type NativeGlassMarker = 'bar' | 'selection' | 'auxiliary' | 'content';

interface GlassProps {
  children: ReactElement;
  style?: CSSProperties;
  /** Marks this element for the macOS native toolbar-glass bridge. */
  nativeGlass?: NativeGlassMarker;
  /**
   * Overrides the surface alpha (0–1). When omitted, the theme's
   * `--glass-bg` default applies (current look). Pass a higher value to
   * make the glass look more solid / less see-through.
   *
   * Drives `background: rgb(var(--glass-surface-rgb) / <opacity>)`, so the
   * surface color still tracks the active theme via `--glass-surface-rgb`.
   */
  opacity?: number;
}

const glassStyle: CSSProperties = {
  background: 'var(--glass-bg)',
  backdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
  WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
  border: '0.5px solid var(--glass-border)',
  boxShadow: 'var(--glass-shadow)',
};

/**
 * Applies glass morphism styles to its single child element via cloneElement.
 * Does NOT render an extra DOM wrapper.
 */
export function Glass({ children, style, opacity, nativeGlass }: GlassProps) {
  if (!isValidElement(children)) return children;

  const childStyle = (children.props as { style?: CSSProperties }).style;
  const opacityOverride: CSSProperties | undefined =
    opacity !== undefined
      ? { background: `rgb(var(--glass-surface-rgb) / ${opacity})` }
      : undefined;

  return cloneElement(children, {
    style: { ...glassStyle, ...childStyle, ...style, ...opacityOverride },
    ...(nativeGlass ? { 'data-native-toolbar-glass': nativeGlass } : {}),
  } as Record<string, unknown>);
}
