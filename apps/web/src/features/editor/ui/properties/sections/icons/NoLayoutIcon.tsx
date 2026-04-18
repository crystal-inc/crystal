import type { LucideProps } from 'lucide-react';

/**
 * Frame with 4 floating dots — represents "frame without auto-layout".
 * Mirrors Figma's Layout panel icon for the "no layout" mode.
 *
 * Accepts the Lucide-compatible prop shape so it slots into anywhere a
 * `LucideIcon` is expected (notably `<Icon size={…} />`).
 */
export function NoLayoutIcon({ size = 14, ...rest }: LucideProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 14 14'
      fill='none'
      stroke='currentColor'
      strokeWidth='1'
      {...rest}
    >
      <rect x='1.5' y='1.5' width='11' height='11' rx='1.5' />
      <circle cx='4.5' cy='4.5' r='0.7' fill='currentColor' stroke='none' />
      <circle cx='9.5' cy='4.5' r='0.7' fill='currentColor' stroke='none' />
      <circle cx='4.5' cy='9.5' r='0.7' fill='currentColor' stroke='none' />
      <circle cx='9.5' cy='9.5' r='0.7' fill='currentColor' stroke='none' />
    </svg>
  );
}
