import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type CSSProperties,
} from 'react';

interface GlassProps {
  children: ReactElement;
  style?: CSSProperties;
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
export function Glass({ children, style }: GlassProps) {
  if (!isValidElement(children)) return children;

  const childStyle = (children.props as { style?: CSSProperties }).style;

  return cloneElement(children, {
    style: { ...glassStyle, ...childStyle, ...style },
  } as Record<string, unknown>);
}
