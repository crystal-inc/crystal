import type { ConstraintValue } from '@repo/engine/nodes';
import { constraintEdgeStates } from '../constraintEdgeStates';

const ACTIVE = 'var(--primary)';
// Idle ticks: a muted foreground grey. The glyph sits on the white gutter, so a
// fill-alpha grey (`--panel-input-bg`) is invisible here — the ticks need a real
// ink tone. Active ticks are the primary accent.
const IDLE = 'var(--foreground-muted)';

/**
 * A live miniature of the constraints pin widget — four edge ticks + a center
 * dot, each painted `--primary` when that edge/center is pinned and
 * `--panel-separator` when it isn't. Reflects the CURRENT horizontal / vertical
 * constraints, so the Position-header toggle shows the selection's constraints
 * at a glance and changes as they change (a smaller, read-only twin of the big
 * widget). Active state comes from the shared `constraintEdgeStates`, so the
 * glyph can't drift from the interactive widget.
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
  const fill = (on: boolean) => (on ? ACTIVE : IDLE);

  return (
    <svg width={size} height={size} viewBox='0 0 14 14' fill='none'>
      {/* top */}
      <rect x='6' y='1.5' width='2' height='3' rx='1' fill={fill(startV)} />
      {/* bottom */}
      <rect x='6' y='9.5' width='2' height='3' rx='1' fill={fill(endV)} />
      {/* left */}
      <rect x='1.5' y='6' width='3' height='2' rx='1' fill={fill(startH)} />
      {/* right */}
      <rect x='9.5' y='6' width='3' height='2' rx='1' fill={fill(endH)} />
      {/* center dot */}
      <circle cx='7' cy='7' r='1.4' fill={fill(center)} />
    </svg>
  );
}
