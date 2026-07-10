import type { ConstraintValue } from '@repo/engine/nodes';
import { constraintEdgeStates } from '../constraintEdgeStates';

const ACTIVE = 'var(--primary)';
// Cool-neutral idle tones, tiered so the glyph reads as arm < cap < dot. All
// three derive from the theme-aware `--constraint-idle` token (see index.css),
// so a single-level color-mix per tier flips correctly between light and dark.
const IDLE_ARM = 'color-mix(in srgb, var(--constraint-idle) 25%, transparent)';
const IDLE_CAP = 'color-mix(in srgb, var(--constraint-idle) 50%, transparent)';
const IDLE_DOT = 'color-mix(in srgb, var(--constraint-idle) 58%, transparent)';

/**
 * A live miniature of the constraints control — two crossing arms (centre → each
 * edge) with a perpendicular cap at every edge, plus a centre dot. Each edge is
 * painted `--primary` when pinned and the cool idle tone when not, so the
 * Position-header toggle shows the selection's current horizontal / vertical
 * constraints at a glance and updates as they change. Active state comes from
 * the shared `constraintEdgeStates`, so the glyph can't drift from the big
 * interactive widget. A pinned edge's cap also thickens slightly for emphasis.
 */
export function ConstraintsMiniIcon({
  horizontal,
  vertical,
  size = 13,
}: {
  horizontal: ConstraintValue | undefined;
  vertical: ConstraintValue | undefined;
  size?: number;
}) {
  const { startH, endH, startV, endV, center } = constraintEdgeStates(horizontal, vertical);
  const arm = (on: boolean) => (on ? ACTIVE : IDLE_ARM);
  const cap = (on: boolean) => (on ? ACTIVE : IDLE_CAP);
  const capW = (on: boolean) => (on ? 1.7 : 1.3);

  return (
    <svg width={size} height={size} viewBox='0 0 24 24' fill='none' strokeLinecap='round'>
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
