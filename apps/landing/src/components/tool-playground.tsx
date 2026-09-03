'use client';

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { CrystalMark } from './crystal-mark';

/** Selection accent — the landing's ink black, not the product blue. */
const SELECTION = '#0B0B0B';
/** Default shape fill — the engine's default rect fill (0.851 → #D9D9D9). */
const SHAPE_FILL = '#D9D9D9';

/** The saturated end of the hero gradient (mesh + intro mark stops). */
const PARTICLE_COLORS = [
  '#F79D6B',
  '#FDA191',
  '#F290A9',
  '#FDA6B9',
  '#F0C7E0',
  '#ECA36B',
] as const;
/** Over the gradient band the palette inverts to white, or it would vanish. */
const PARTICLE_COLORS_ON_GRADIENT = ['#FFFFFF'] as const;
/** Leaving the tool sprays ink — the inverse gesture of the colorful entry. */
const PARTICLE_COLORS_ON_EXIT = ['#0B0B0B'] as const;
const PARTICLES_PER_BURST = 13;
const BURST_LIFETIME_MS = 1100;
const BURST_COOLDOWN_MS = 250;
/** Entering this close to two edges at once counts as a corner (45° spray). */
const CORNER_ZONE_PX = 90;
/** Half-spread of a burst around its outward direction (±35°). */
const BURST_JITTER_RAD = (35 * Math.PI) / 180;

/** A click without a real drag places a 100×100 rect, like the product tool. */
const CLICK_SIZE = 100;
const DRAG_THRESHOLD = 4;
const MIN_RECT_SIZE = 2;

/** The canvas substrate the embedded snapshot leaves transparent — matches
    the snapshot's own surface color (`--app-surface-bg`, the page tab). */
const CANVAS_BG = '#FFFFFF';
/** The empty-canvas watermark tint (the product's `EmptyCanvasIntro`). */
const WATERMARK_COLOR = '#F2F3F5';

/**
 * Where the editor WINDOW sits inside the hero figure. The embedded snapshot
 * (public/editor-embed.html) fills the whole figure, so the window IS the
 * figure. This is the TOOL's boundary — crossing it sprays particles.
 */
const WINDOW_INSET = {
  left: '0%',
  top: '0%',
  right: '0%',
  bottom: '0%',
} as const;

/**
 * The CANVAS region inside that window — the snapshot's work surface:
 * inset(42px 6px 6px 6px) of its 1200×800 rendered viewport (42px titlebar
 * row, 6px shell gutters). The floating panels and toolbar sit OVER this
 * region inside the snapshot, so a rect dragged under them slides beneath
 * the real chrome exactly like on the real canvas.
 */
const CANVAS_INSET_WITHIN_WINDOW = {
  left: '0.5%',
  top: '5.25%',
  right: '0.5%',
  bottom: '0.75%',
} as const;

/** The same canvas region in FIGURE space — for sibling layers (cursor).
    Identical to the within-window insets now that window == figure. */
const CANVAS_INSET = CANVAS_INSET_WITHIN_WINDOW;

type HandleId = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se';

/** Corner + edge-midpoint handles, like the product's selection frame. */
const HANDLES: readonly { id: HandleId; className: string }[] = [
  { id: 'nw', className: '-top-1 -left-1' },
  { id: 'n', className: '-top-1 left-1/2 -translate-x-1/2' },
  { id: 'ne', className: '-top-1 -right-1' },
  { id: 'w', className: 'top-1/2 -left-1 -translate-y-1/2' },
  { id: 'e', className: 'top-1/2 -right-1 -translate-y-1/2' },
  { id: 'sw', className: '-bottom-1 -left-1' },
  { id: 's', className: '-bottom-1 left-1/2 -translate-x-1/2' },
  { id: 'se', className: '-bottom-1 -right-1' },
];

/** Which axes a handle drives: edges resize one axis, corners both. */
function handleAxis(handle: HandleId): 'both' | 'x' | 'y' {
  if (handle === 'n' || handle === 's') return 'y';
  if (handle === 'e' || handle === 'w') return 'x';
  return 'both';
}

/** What the tool cursor shows: the arrow, a move glyph, or a resize arrow. */
type CursorKind = 'default' | 'move' | 'ew' | 'ns' | 'nwse' | 'nesw';

const RESIZE_CURSOR_BY_HANDLE: Record<HandleId, CursorKind> = {
  e: 'ew',
  w: 'ew',
  n: 'ns',
  s: 'ns',
  nw: 'nwse',
  se: 'nwse',
  ne: 'nesw',
  sw: 'nesw',
};

/** The ↔ glyph turned to match its handle's direction. */
const RESIZE_CURSOR_ROTATION: Record<CursorKind, number> = {
  default: 0,
  move: 0,
  ew: 0,
  ns: 90,
  nwse: 45,
  nesw: 135,
};

interface RectState {
  /** Geometry in fractions of the surface, so it tracks responsive resizes. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Size in CSS px at last commit — what the size badge shows. */
  labelW: number;
  labelH: number;
}

interface Particle {
  dx: number;
  dy: number;
  size: number;
  color: string;
  durationMs: number;
  delayMs: number;
}

interface Burst {
  id: number;
  x: number;
  y: number;
  particles: readonly Particle[];
}

type Gesture =
  | { kind: 'create'; pointerId: number; startX: number; startY: number; lastX: number; lastY: number }
  | { kind: 'move'; pointerId: number; grabDX: number; grabDY: number }
  | {
      kind: 'resize';
      pointerId: number;
      axis: 'both' | 'x' | 'y';
      cursor: CursorKind;
      anchorX: number;
      anchorY: number;
      /** The box at gesture start — the fixed axis keeps these values. */
      startX: number;
      startY: number;
      startW: number;
      startH: number;
    };

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * The outward direction of the edge the cursor crossed, as an angle: a side
 * entry sprays sideways, a top entry upward — and an entry within the corner
 * zone of TWO edges averages their normals, i.e. a 45° spray. Averaged as
 * vectors so the left+top pair does not wrap around the ±π seam.
 */
function entryAngle(x: number, y: number, width: number, height: number): number {
  const edges = [
    { distance: y, angle: -Math.PI / 2 }, // top → up
    { distance: width - x, angle: 0 }, // right → right
    { distance: height - y, angle: Math.PI / 2 }, // bottom → down
    { distance: x, angle: Math.PI }, // left → left
  ].sort((a, b) => a.distance - b.distance);
  const [nearest, second] = edges as [typeof edges[0], typeof edges[0]];
  if (second.distance < CORNER_ZONE_PX) {
    const vx = Math.cos(nearest.angle) + Math.cos(second.angle);
    const vy = Math.sin(nearest.angle) + Math.sin(second.angle);
    return Math.atan2(vy, vx);
  }
  return nearest.angle;
}

/**
 * The hero's gradient band height, resolved by the CSS itself: a probe with
 * `height: var(--band-height)` measures whatever globals.css currently says,
 * so this never drifts from the stylesheet's clamp()s.
 */
function measureBandHeight(): number {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:absolute;visibility:hidden;height:var(--band-height)';
  document.body.appendChild(probe);
  const height = probe.getBoundingClientRect().height;
  probe.remove();
  return height;
}

function makeBurst(
  id: number,
  x: number,
  y: number,
  baseAngle: number,
  colors: readonly string[],
): Burst {
  return {
    id,
    x,
    y,
    particles: Array.from({ length: PARTICLES_PER_BURST }, (_, index) => {
      const angle = baseAngle + (Math.random() - 0.5) * 2 * BURST_JITTER_RAD;
      const speed = 30 + Math.random() * 66;
      return {
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed,
        size: 3 + Math.random() * 4,
        color: colors[index % colors.length]!,
        durationMs: 480 + Math.random() * 420,
        delayMs: Math.random() * 120,
      };
    }),
  };
}

/**
 * The hero easter egg, scoped to the pictured editor's CANVAS: over it the
 * native cursor hands over to the tool's black cursor, and the left button
 * behaves like the product's rect tool — drag (or click, for a centered
 * 100×100) creates ONE rectangle. From then on the canvas edits rather than
 * creates: drag the body to move it, drag a corner handle to resize it, click
 * empty canvas to deselect. Crossing the tool's edge sprays particles.
 */
export function ToolPlayground(): JSX.Element {
  const boundaryRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLDivElement>(null);
  const draftBadgeRef = useRef<HTMLSpanElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const nextIdRef = useRef(1);
  const lastBurstAtRef = useRef(0);
  const burstTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const [rect, setRect] = useState<RectState | null>(null);
  const [selected, setSelected] = useState(false);
  const [bursts, setBursts] = useState<readonly Burst[]>([]);
  const [cursorKind, setCursorKind] = useState<CursorKind>('default');

  useEffect(() => {
    const timers = burstTimersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  const boundsOf = (element: HTMLElement | null) => {
    const bounds = element?.getBoundingClientRect();
    if (!bounds || bounds.width === 0 || bounds.height === 0) return null;
    return bounds;
  };

  const surfaceBounds = () => boundsOf(surfaceRef.current);

  const localPointIn = (element: HTMLElement | null, event: ReactPointerEvent) => {
    const bounds = boundsOf(element);
    if (!bounds) return null;
    return {
      x: clamp(event.clientX - bounds.left, 0, bounds.width),
      y: clamp(event.clientY - bounds.top, 0, bounds.height),
      width: bounds.width,
      height: bounds.height,
    };
  };

  const localPoint = (event: ReactPointerEvent) =>
    localPointIn(surfaceRef.current, event);

  const moveCursor = (event: ReactPointerEvent) => {
    const point = localPoint(event);
    const cursor = cursorRef.current;
    if (!point || !cursor) return;
    cursor.style.opacity = '1';
    // The glyph's own hotspot offset (arrow tip / crosshair centre) is
    // applied per glyph in render; this wrapper rides the raw pointer.
    cursor.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;

    // What the cursor shows follows the gesture in flight, else whatever the
    // pointer is over — a handle, the rect's body, or empty canvas.
    const gesture = gestureRef.current;
    let kind: CursorKind = 'default';
    if (gesture?.kind === 'move') {
      kind = 'move';
    } else if (gesture?.kind === 'resize') {
      kind = gesture.cursor;
    } else {
      const target = event.target as HTMLElement;
      const handle = target.closest?.('[data-handle]')?.getAttribute('data-handle') as
        | HandleId
        | null
        | undefined;
      if (handle) kind = RESIZE_CURSOR_BY_HANDLE[handle];
      else if (rect && target.closest?.('[data-playground-rect]')) kind = 'move';
    }
    setCursorKind(kind);
  };

  /**
   * A spray of particles shooting outward from the point where the cursor
   * crossed the TOOL WINDOW's edge (not the canvas — the window is what the
   * user sees themselves entering). Shared by entering and leaving — only
   * the palette differs.
   */
  const spawnBurst = (
    event: ReactPointerEvent<HTMLDivElement>,
    colors: readonly string[],
  ) => {
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = Date.now();
    if (reduceMotion || now - lastBurstAtRef.current < BURST_COOLDOWN_MS) return;
    lastBurstAtRef.current = now;
    const point = localPointIn(boundaryRef.current, event);
    if (!point) return;
    const burst = makeBurst(
      nextIdRef.current++,
      point.x,
      point.y,
      entryAngle(point.x, point.y, point.width, point.height),
      colors,
    );
    setBursts((existing) => [...existing, burst]);
    const timer = setTimeout(() => {
      burstTimersRef.current.delete(timer);
      setBursts((existing) => existing.filter((b) => b.id !== burst.id));
    }, BURST_LIFETIME_MS);
    burstTimersRef.current.add(timer);
  };

  /** The cursor crossing INTO the tool: gradient colors (white on the band).
      Fires on the WINDOW boundary; moving deeper into the canvas (a child)
      does not re-fire enter/leave. */
  const handleToolEnter = (event: ReactPointerEvent<HTMLDivElement>) => {
    const overGradient =
      event.clientY >= window.innerHeight - measureBandHeight();
    spawnBurst(
      event,
      overGradient ? PARTICLE_COLORS_ON_GRADIENT : PARTICLE_COLORS,
    );
  };

  /** …and crossing OUT of the window: the same spray, in ink black. */
  const handleToolLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    spawnBurst(event, PARTICLE_COLORS_ON_EXIT);
  };

  const handleCanvasLeave = () => {
    if (cursorRef.current) cursorRef.current.style.opacity = '0';
  };

  const paintDraft = (gesture: Extract<Gesture, { kind: 'create' }>) => {
    const draft = draftRef.current;
    const badge = draftBadgeRef.current;
    if (!draft) return;
    const x = Math.min(gesture.startX, gesture.lastX);
    const y = Math.min(gesture.startY, gesture.lastY);
    const w = Math.abs(gesture.lastX - gesture.startX);
    const h = Math.abs(gesture.lastY - gesture.startY);
    const visible = w >= DRAG_THRESHOLD || h >= DRAG_THRESHOLD;
    draft.style.display = visible ? 'block' : 'none';
    draft.style.left = `${x}px`;
    draft.style.top = `${y}px`;
    draft.style.width = `${w}px`;
    draft.style.height = `${h}px`;
    if (badge) badge.textContent = `${Math.round(w)} × ${Math.round(h)}`;
  };

  const commitRect = (x: number, y: number, w: number, h: number, bounds: DOMRect) => {
    setRect({
      x: x / bounds.width,
      y: y / bounds.height,
      w: w / bounds.width,
      h: h / bounds.height,
      labelW: Math.round(w),
      labelH: Math.round(h),
    });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const point = localPoint(event);
    const bounds = surfaceBounds();
    if (!point || !bounds) return;
    // jsdom has no pointer capture; browsers do, and it keeps the drag alive
    // outside the surface.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* unsupported environment */
    }

    const target = event.target as HTMLElement;

    if (rect) {
      const px = {
        x: rect.x * bounds.width,
        y: rect.y * bounds.height,
        w: rect.w * bounds.width,
        h: rect.h * bounds.height,
      };
      const handle = target.closest?.('[data-handle]')?.getAttribute('data-handle') as
        | HandleId
        | null
        | undefined;
      if (handle) {
        // Resize about the opposite corner/edge.
        const anchorX = handle.includes('w') ? px.x + px.w : px.x;
        const anchorY = handle.includes('n') ? px.y + px.h : px.y;
        gestureRef.current = {
          kind: 'resize',
          pointerId: event.pointerId,
          axis: handleAxis(handle),
          cursor: RESIZE_CURSOR_BY_HANDLE[handle],
          anchorX,
          anchorY,
          startX: px.x,
          startY: px.y,
          startW: px.w,
          startH: px.h,
        };
        setSelected(true);
        return;
      }
      if (target.closest?.('[data-playground-rect]')) {
        gestureRef.current = {
          kind: 'move',
          pointerId: event.pointerId,
          grabDX: point.x - px.x,
          grabDY: point.y - px.y,
        };
        setSelected(true);
        return;
      }
      // Empty canvas with the rect already placed: a normal canvas deselects
      // instead of creating another shape.
      setSelected(false);
      return;
    }

    gestureRef.current = {
      kind: 'create',
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      lastX: point.x,
      lastY: point.y,
    };
    paintDraft(gestureRef.current);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    moveCursor(event);
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = localPoint(event);
    const bounds = surfaceBounds();
    if (!point || !bounds) return;

    if (gesture.kind === 'create') {
      gesture.lastX = point.x;
      gesture.lastY = point.y;
      paintDraft(gesture);
      return;
    }

    if (gesture.kind === 'move' && rect) {
      const w = rect.w * bounds.width;
      const h = rect.h * bounds.height;
      const x = clamp(point.x - gesture.grabDX, 0, bounds.width - w);
      const y = clamp(point.y - gesture.grabDY, 0, bounds.height - h);
      setRect({ ...rect, x: x / bounds.width, y: y / bounds.height });
      return;
    }

    if (gesture.kind === 'resize') {
      const alongX = gesture.axis !== 'y';
      const alongY = gesture.axis !== 'x';
      const x = alongX ? Math.min(point.x, gesture.anchorX) : gesture.startX;
      const w = alongX
        ? Math.max(Math.abs(point.x - gesture.anchorX), MIN_RECT_SIZE)
        : gesture.startW;
      const y = alongY ? Math.min(point.y, gesture.anchorY) : gesture.startY;
      const h = alongY
        ? Math.max(Math.abs(point.y - gesture.anchorY), MIN_RECT_SIZE)
        : gesture.startH;
      commitRect(x, y, w, h, bounds);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.kind !== 'create') return;
    if (draftRef.current) draftRef.current.style.display = 'none';

    const bounds = surfaceBounds();
    if (!bounds) return;

    let x = Math.min(gesture.startX, gesture.lastX);
    let y = Math.min(gesture.startY, gesture.lastY);
    let w = Math.abs(gesture.lastX - gesture.startX);
    let h = Math.abs(gesture.lastY - gesture.startY);
    if (w < DRAG_THRESHOLD && h < DRAG_THRESHOLD) {
      // Click creation: a centered 100×100, clamped into the canvas.
      w = Math.min(CLICK_SIZE, bounds.width);
      h = Math.min(CLICK_SIZE, bounds.height);
      x = clamp(gesture.startX - w / 2, 0, bounds.width - w);
      y = clamp(gesture.startY - h / 2, 0, bounds.height - h);
    }
    commitRect(x, y, w, h, bounds);
    setSelected(true);
  };

  const selectionChrome = (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px border"
        style={{ borderColor: SELECTION }}
      />
      {HANDLES.map((handle) => (
        <span
          aria-hidden="true"
          className={`absolute ${handle.className} size-2 rounded-[2px] border bg-white`}
          data-handle={handle.id}
          key={handle.id}
          style={{ borderColor: SELECTION }}
        />
      ))}
    </>
  );

  /** Plain blue size readout above the top-right corner, like the product. */
  const sizeBadge = (label: string, ref?: React.Ref<HTMLSpanElement>) => (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -top-5 right-0 text-[12px] leading-none font-semibold whitespace-nowrap"
      ref={ref}
      style={{ color: SELECTION }}
    >
      {label}
    </span>
  );

  const windowInsetStyle: CSSProperties = {
    left: WINDOW_INSET.left,
    top: WINDOW_INSET.top,
    right: WINDOW_INSET.right,
    bottom: WINDOW_INSET.bottom,
  };

  const canvasInsetStyle: CSSProperties = {
    left: CANVAS_INSET.left,
    top: CANVAS_INSET.top,
    right: CANVAS_INSET.right,
    bottom: CANVAS_INSET.bottom,
  };

  return (
    <>
    {/* The TOOL's boundary — the pictured window. Crossing it sprays the
        particles; the drawable canvas is a child, so chrome→canvas moves
        never re-fire enter/leave. */}
    <div
      aria-hidden="true"
      className="absolute z-[3]"
      data-tool-playground=""
      onPointerEnter={handleToolEnter}
      onPointerLeave={handleToolLeave}
      ref={boundaryRef}
      style={windowInsetStyle}
    >
    <div
      className="absolute touch-none overflow-hidden [cursor:none] select-none"
      data-playground-canvas=""
      onPointerDown={handlePointerDown}
      onPointerEnter={moveCursor}
      onPointerLeave={handleCanvasLeave}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      ref={surfaceRef}
      style={{
        left: CANVAS_INSET_WITHIN_WINDOW.left,
        top: CANVAS_INSET_WITHIN_WINDOW.top,
        right: CANVAS_INSET_WITHIN_WINDOW.right,
        bottom: CANVAS_INSET_WITHIN_WINDOW.bottom,
        backgroundColor: CANVAS_BG,
        /* The snapshot's work surface rounds at 12px of its 1200px design
           width — 1cqw of the figure container tracks that exactly. */
        borderRadius: '1cqw',
      }}
    >
      {/* The empty-canvas watermark, exactly as the product draws it —
          UNDER the drawn rect, like real canvas content. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
        style={{
          color: WATERMARK_COLOR,
          filter:
            'drop-shadow(-1px -1px 1.5px rgba(255,255,255,0.92)) drop-shadow(1.5px 2px 2.5px rgba(31,36,48,0.055))',
        }}
      >
        <CrystalMark className="h-auto w-[17%]" solid />
      </div>
      {rect ? (
        <div
          className="absolute"
          data-playground-rect=""
          style={{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.w * 100}%`,
            height: `${rect.h * 100}%`,
            backgroundColor: SHAPE_FILL,
          }}
        >
          {selected ? (
            <>
              {selectionChrome}
              {sizeBadge(`${rect.labelW} × ${rect.labelH}`)}
            </>
          ) : null}
        </div>
      ) : null}

      {/* The live rect while the first one is being drawn — driven
          imperatively so a drag never re-renders the tree per pointer move. */}
      <div
        className="absolute hidden"
        data-playground-draft=""
        ref={draftRef}
        style={{ backgroundColor: SHAPE_FILL }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px border"
          style={{ borderColor: SELECTION }}
        />
        {sizeBadge('', draftBadgeRef)}
      </div>
    </div>
    </div>

    {/* The tool cursor (iconoir cursor-pointer, solid) — its own topmost
        layer, so it never dips under the floating panels. Coordinates come
        from the surface's box, which shares this layer's insets. */}
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-[5]"
      style={canvasInsetStyle}
    >
      <div
        className="pointer-events-none absolute top-0 left-0 opacity-0"
        data-cursor-kind={cursorKind}
        data-playground-cursor=""
        ref={cursorRef}
      >
        {cursorKind === 'default' ? (
          // The tool arrow (iconoir cursor-pointer, solid); tip on the pointer.
          <svg
            fill="none"
            height="22"
            style={{ marginLeft: -5, marginTop: -2 }}
            viewBox="0 0 24 24"
            width="22"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M7.92098 2.29951C6.93571 1.5331 5.5 2.23523 5.5 3.48349V20.4923C5.5 21.9145 7.2945 22.5382 8.17661 21.4226L12.3676 16.1224C12.6806 15.7267 13.1574 15.4958 13.6621 15.4958H20.5143C21.9425 15.4958 22.5626 13.6887 21.4353 12.8119L7.92098 2.29951Z"
              fill="#0B0B0B"
              stroke="#ffffff"
              strokeWidth="1.2"
            />
          </svg>
        ) : cursorKind === 'move' ? (
          // Four-way move glyph, centred on the pointer.
          <svg
            fill="none"
            height="22"
            style={{ marginLeft: -11, marginTop: -11 }}
            viewBox="0 0 24 24"
            width="22"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M12 1.5 L15.2 5.5 H13.2 V10.8 H18.5 V8.8 L22.5 12 L18.5 15.2 V13.2 H13.2 V18.5 H15.2 L12 22.5 L8.8 18.5 H10.8 V13.2 H5.5 V15.2 L1.5 12 L5.5 8.8 V10.8 H10.8 V5.5 H8.8 Z"
              fill="#0B0B0B"
              stroke="#ffffff"
              strokeWidth="1.2"
            />
          </svg>
        ) : (
          // Double-ended resize arrow, turned to its handle's direction.
          <svg
            fill="none"
            height="22"
            style={{
              marginLeft: -11,
              marginTop: -11,
              transform: `rotate(${RESIZE_CURSOR_ROTATION[cursorKind]}deg)`,
            }}
            viewBox="0 0 24 24"
            width="22"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M1.5 12 L7 6.6 V9.8 H17 V6.6 L22.5 12 L17 17.4 V14.2 H7 V17.4 Z"
              fill="#0B0B0B"
              stroke="#ffffff"
              strokeWidth="1.2"
            />
          </svg>
        )}
      </div>
    </div>

    {/* Entry-burst particles sit UNDER the screenshot (negative z inside the
        figure's stacking context), so the spray peeks out from behind the
        tool's edge instead of drawing over the window. */}
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -z-10"
      data-playground-particles=""
      style={windowInsetStyle}
    >
      {bursts.flatMap((burst) =>
        burst.particles.map((particle, index) => (
          <span
            className="absolute rounded-full"
            data-playground-particle=""
            key={`${burst.id}:${index}`}
            style={
              {
                left: `${burst.x}px`,
                top: `${burst.y}px`,
                width: `${particle.size}px`,
                height: `${particle.size}px`,
                backgroundColor: particle.color,
                '--particle-x': `${particle.dx}px`,
                '--particle-y': `${particle.dy}px`,
                animation: `playground-particle ${particle.durationMs}ms cubic-bezier(0.15, 0.65, 0.3, 1) ${particle.delayMs}ms both`,
              } as CSSProperties
            }
          />
        )),
      )}
    </div>
    </>
  );
}
