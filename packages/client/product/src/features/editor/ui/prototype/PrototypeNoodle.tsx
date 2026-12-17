import type { ReactNode } from 'react';
import type { Point } from '@repo/engine/geometry';
import type { ConnectionRoute } from '@/features/editor/core/prototype/connectionRoute';

/** How a noodle reads: at rest it recedes; tied to the selection it is full; focused it is the one in hand. */
export type NoodleState = 'rest' | 'emphasized' | 'focused';

/** How a noodle ends. */
export type NoodleEnd = 'arrow' | 'hollow-arrow' | 'broken';

const STROKE_WIDTH: Record<NoodleState, number> = {
  rest: 1.5,
  emphasized: 2,
  focused: 2.5,
};
const REST_OPACITY = 0.4;
/** Halo of a focused noodle: this many px either side, at 20 %. */
const HALO = 4;
/** Width of the band along the curve that takes a click. */
const HIT_WIDTH = 10;

/**
 * One prototype connection on the canvas: the curve, a dot where it leaves,
 * and its end — a full arrowhead (navigate), a hollow one (an overlay), or
 * nothing on a dashed danger line when its screen is gone. Only the band
 * along the curve takes the pointer: a click focuses the interaction.
 */
export function PrototypeNoodle({
  route,
  state,
  end,
  hovered,
  strokeWidth,
  label,
  onFocus,
  onHover,
}: {
  route: ConnectionRoute;
  state: NoodleState;
  end: NoodleEnd;
  hovered: boolean;
  /** Overrides the state's width (a merged screen-to-screen link is thicker). */
  strokeWidth?: number;
  /** What the noodle is called to assistive technology. */
  label: string;
  onFocus(): void;
  onHover(hovered: boolean): void;
}) {
  const broken = end === 'broken';
  const color = broken ? 'var(--danger)' : 'var(--prototype)';
  const width =
    strokeWidth ??
    Math.max(STROKE_WIDTH[state], hovered ? STROKE_WIDTH.emphasized : 0);
  const full = state !== 'rest' || hovered || broken;
  return (
    <g>
      <g aria-hidden='true' opacity={full ? 1 : REST_OPACITY}>
        {state === 'focused' && (
          <path
            d={route.path}
            fill='none'
            stroke={color}
            strokeOpacity={0.2}
            strokeWidth={width + HALO * 2}
            strokeLinecap='round'
          />
        )}
        <path
          d={route.path}
          fill='none'
          stroke={color}
          strokeWidth={width}
          strokeDasharray={broken ? '4 3' : undefined}
          strokeLinecap='round'
        />
        <circle cx={route.start.x} cy={route.start.y} r={3} fill={color} />
        {end === 'arrow' && <polygon points={route.arrow} fill={color} />}
        {end === 'hollow-arrow' && (
          <polygon
            points={route.arrow}
            fill='var(--bg, transparent)'
            stroke={color}
            strokeWidth={1.5}
            strokeLinejoin='round'
          />
        )}
      </g>
      <path
        role='button'
        aria-label={label}
        d={route.path}
        fill='none'
        stroke='transparent'
        strokeWidth={HIT_WIDTH}
        style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
        onClick={(event) => {
          event.stopPropagation();
          onFocus();
        }}
        onPointerEnter={() => onHover(true)}
        onPointerLeave={() => onHover(false)}
      />
    </g>
  );
}

/** A small pill on a noodle: overlay placement, a delay, a missing frame, a count. */
export function NoodleChip({
  at,
  danger = false,
  children,
}: {
  /** Surface px; the chip is centred on it. */
  at: Point;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className='absolute flex items-center gap-1 rounded-md px-1.5 py-0.5 text-caption font-medium whitespace-nowrap'
      style={{
        left: at.x,
        top: at.y,
        transform: 'translate(-50%, -50%)',
        background: danger ? 'var(--danger)' : 'var(--prototype)',
        color: danger ? 'var(--white)' : 'var(--prototype-foreground)',
      }}
    >
      {children}
    </div>
  );
}
