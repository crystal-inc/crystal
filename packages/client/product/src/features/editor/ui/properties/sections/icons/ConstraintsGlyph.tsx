import type { ConstraintEdgeStates } from '../constraintEdgeStates';

const ACTIVE = 'var(--foreground)';
// Cool-neutral idle tones, tiered arm < cap < dot. All derive from the
// theme-aware `--constraint-idle` token (see index.css) via single-level
// color-mix, so they flip correctly between light and dark.
const IDLE_ARM = 'color-mix(in srgb, var(--constraint-idle) 25%, transparent)';
const IDLE_CAP = 'color-mix(in srgb, var(--constraint-idle) 50%, transparent)';
const IDLE_DOT = 'color-mix(in srgb, var(--constraint-idle) 58%, transparent)';

/**
 * The constraints glyph — two crossing arms (centre → each edge), a
 * perpendicular cap at every edge, and a centre dot. Each element paints
 * the panel foreground when that edge/centre is active, else the cool idle tone; a
 * pinned cap thickens slightly. Pure visual, driven entirely by the edge-active
 * flags, so every surface that shows constraints — the small Position-header
 * toggle and the big interactive widget — renders ONE geometry and can't drift.
 */
export function ConstraintsGlyph({
  startH,
  endH,
  startV,
  endV,
  center,
  size,
}: ConstraintEdgeStates & { size: number }) {
  const arm = (on: boolean) => (on ? ACTIVE : IDLE_ARM);
  const cap = (on: boolean) => (on ? ACTIVE : IDLE_CAP);
  const capW = (on: boolean) => (on ? 1.7 : 1.3);

  return (
    <svg width={size} height={size} viewBox='0 0 24 24' fill='none' strokeLinecap='round' aria-hidden='true'>
      {/* arms: centre → each edge */}
      <line x1='4' y1='12' x2='12' y2='12' stroke={arm(startH)} strokeWidth='1.7' />
      <line x1='12' y1='12' x2='20' y2='12' stroke={arm(endH)} strokeWidth='1.7' />
      <line x1='12' y1='4' x2='12' y2='12' stroke={arm(startV)} strokeWidth='1.7' />
      <line x1='12' y1='12' x2='12' y2='20' stroke={arm(endV)} strokeWidth='1.7' />
      {/* caps: perpendicular tick at each edge */}
      <line x1='4' y1='9.6' x2='4' y2='14.4' stroke={cap(startH)} strokeWidth={capW(startH)} />
      <line x1='20' y1='9.6' x2='20' y2='14.4' stroke={cap(endH)} strokeWidth={capW(endH)} />
      <line x1='9.6' y1='4' x2='14.4' y2='4' stroke={cap(startV)} strokeWidth={capW(startV)} />
      <line x1='9.6' y1='20' x2='14.4' y2='20' stroke={cap(endV)} strokeWidth={capW(endV)} />
      {/* centre dot */}
      <circle cx='12' cy='12' r='1.7' fill={center ? ACTIVE : IDLE_DOT} />
    </svg>
  );
}
