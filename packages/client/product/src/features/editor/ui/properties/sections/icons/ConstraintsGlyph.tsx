import type { ConstraintEdgeStates } from '../constraintEdgeStates';

// Both tones follow the surrounding text colour, so the glyph reads on any
// surface it sits on — the foreground in the widget, white on an active toggle.
// The idle parts are faded as ONE group, so the glyph reads flat: crossing
// arms, caps and the dot do not darken where they overlap.
const ACTIVE = 'currentColor';
const IDLE = 'currentColor';
const IDLE_OPACITY = 0.3;
const STROKE = 1.7;

type Part =
  | { readonly kind: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { readonly kind: 'dot' };

/**
 * The constraints glyph — two crossing arms (centre → each edge), a
 * perpendicular cap at every edge, and a centre dot. A part is the panel
 * foreground when its edge/centre is active, else one flat idle tone, all at
 * one stroke width. Pure visual, driven entirely by the edge-active flags, so
 * every surface that shows constraints — the small toggle and the big
 * interactive widget — renders ONE geometry and can't drift.
 */
export function ConstraintsGlyph({
  startH,
  endH,
  startV,
  endV,
  center,
  size,
}: ConstraintEdgeStates & { size: number }) {
  const parts: ReadonlyArray<{ readonly on: boolean; readonly part: Part }> = [
    // arms: centre → each edge
    { on: startH, part: { kind: 'line', x1: 4, y1: 12, x2: 12, y2: 12 } },
    { on: endH, part: { kind: 'line', x1: 12, y1: 12, x2: 20, y2: 12 } },
    { on: startV, part: { kind: 'line', x1: 12, y1: 4, x2: 12, y2: 12 } },
    { on: endV, part: { kind: 'line', x1: 12, y1: 12, x2: 12, y2: 20 } },
    // caps: perpendicular tick at each edge
    { on: startH, part: { kind: 'line', x1: 4, y1: 9.6, x2: 4, y2: 14.4 } },
    { on: endH, part: { kind: 'line', x1: 20, y1: 9.6, x2: 20, y2: 14.4 } },
    { on: startV, part: { kind: 'line', x1: 9.6, y1: 4, x2: 14.4, y2: 4 } },
    { on: endV, part: { kind: 'line', x1: 9.6, y1: 20, x2: 14.4, y2: 20 } },
    // centre dot
    { on: center, part: { kind: 'dot' } },
  ];
  const draw = (part: Part, color: string, key: number) =>
    part.kind === 'dot' ? (
      <circle key={key} cx='12' cy='12' r={STROKE} fill={color} />
    ) : (
      <line
        key={key}
        x1={part.x1}
        y1={part.y1}
        x2={part.x2}
        y2={part.y2}
        stroke={color}
        strokeWidth={STROKE}
      />
    );

  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 24 24'
      fill='none'
      strokeLinecap='round'
      aria-hidden='true'
    >
      <g opacity={IDLE_OPACITY}>
        {parts.map(({ on, part }, i) => (on ? null : draw(part, IDLE, i)))}
      </g>
      {parts.map(({ on, part }, i) => (on ? draw(part, ACTIVE, i) : null))}
    </svg>
  );
}
