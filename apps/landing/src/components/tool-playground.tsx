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
import { panelHitAt, syncEditorPanels } from './editor-panel-sync';
import { HeroMesh } from './hero-mesh';

/** Selection accent — the product's own selection blue (`--selection`). */
const SELECTION = '#2F5BFF';
/** Default shape fill — the empty-canvas watermark tint. */
const SHAPE_FILL = '#F2F3F5';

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
 * inset(42px 0 6px 0) of its 1200×800 rendered viewport (42px titlebar row,
 * 6px bottom shell gutter; the side gutters are part of the canvas). The
 * floating panels and toolbar sit OVER this region inside the snapshot, so a
 * rect dragged under them slides beneath the real chrome exactly like on the
 * real canvas.
 */
const CANVAS_INSET_WITHIN_WINDOW = {
  left: '0%',
  top: '5.25%',
  right: '0%',
  bottom: '0.75%',
} as const;

/** The same canvas region in FIGURE space — for sibling layers (cursor).
    Identical to the within-window insets now that window == figure. */
const CANVAS_INSET = CANVAS_INSET_WITHIN_WINDOW;

/** The cursor glyph shapes (24×24 viewBox): the tool arrow (iconoir
    cursor-pointer, solid), the four-way move glyph, and the double-ended
    resize arrow. */
const GLYPH_PATHS = {
  arrow:
    'M7.92098 2.29951C6.93571 1.5331 5.5 2.23523 5.5 3.48349V20.4923C5.5 21.9145 7.2945 22.5382 8.17661 21.4226L12.3676 16.1224C12.6806 15.7267 13.1574 15.4958 13.6621 15.4958H20.5143C21.9425 15.4958 22.5626 13.6887 21.4353 12.8119L7.92098 2.29951Z',
  move: 'M12 1.5 L15.2 5.5 H13.2 V10.8 H18.5 V8.8 L22.5 12 L18.5 15.2 V13.2 H13.2 V18.5 H15.2 L12 22.5 L8.8 18.5 H10.8 V13.2 H5.5 V15.2 L1.5 12 L5.5 8.8 V10.8 H10.8 V5.5 H8.8 Z',
  resize: 'M1.5 12 L7 6.6 V9.8 H17 V6.6 L22.5 12 L17 17.4 V14.2 H7 V17.4 Z',
} as const;

/**
 * One cursor glyph, filled with the gradient BENEATH the page — a mask, not
 * a paint: the glyph's shape masks a copy of the hero gradient strip that is
 * kept aligned with the band's own viewport placement. The band paints the
 * 960×99 strip with cover+bottom over the full viewport, which is
 * height-dominant (`auto 100svh`, centered); repainting that exact placement
 * here, offset by the glyph's live viewport position (--cvx/--cvy from
 * moveCursor), makes the glyph read as a HOLE punched through to the
 * gradient. A white contour + soft shadow keep it legible on the canvas.
 */
function GradientGlyph({
  shape,
  hotspot,
  rotation = 0,
  live,
}: {
  shape: keyof typeof GLYPH_PATHS;
  hotspot: { x: number; y: number };
  rotation?: number;
  /** Mount the live shader copy only once the cursor has actually appeared —
      a WebGL init at page load would land inside the intro's formation. */
  live: boolean;
}): JSX.Element {
  const d = GLYPH_PATHS[shape];
  const mask = `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='${d}'/></svg>`,
  )}")`;
  return (
    <div
      className="relative"
      style={{
        width: 22,
        height: 22,
        marginLeft: -hotspot.x,
        marginTop: -hotspot.y,
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
        filter: 'drop-shadow(0 1px 2px rgba(11, 11, 11, 0.28))',
      }}
    >
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: "url('/gradient-strip.jpg')",
          backgroundSize: 'auto 100svh',
          // 969.7svh = 100svh × (960 / 99): the strip's drawn width when its
          // 99px height covers the viewport, as the band draws it. Static
          // FALLBACK under the live layer below (no-WebGL2, first frame).
          backgroundPosition: `calc((100vw - 969.7svh) / 2 - var(--cvx, 50vw) + ${hotspot.x}px) calc(${hotspot.y}px - var(--cvy, 50svh))`,
          maskImage: mask,
          WebkitMaskImage: mask,
          maskSize: '100% 100%',
          WebkitMaskSize: '100% 100%',
        }}
      >
        {/* The LIVE gradient — the same animated shader the band runs, as a
            viewport-sized layer counter-positioned by the glyph's live
            viewport coords, so it stays screen-aligned while the glyph
            moves. The mask above clips it to the glyph's shape. Runs at a
            fraction of the band's resolution (soft noise upscaled into a
            22px glyph is indistinguishable), so the second instance costs
            little. */}
        {live ? (
          <div
            className="absolute"
            style={{
              width: '100vw',
              height: '100svh',
              left: `calc(${hotspot.x}px - var(--cvx, 50vw))`,
              top: `calc(${hotspot.y}px - var(--cvy, 50svh))`,
            }}
          >
            <HeroMesh maxPixelCount={100_000} />
          </div>
        ) : null}
      </div>
      <svg
        className="absolute inset-0"
        fill="none"
        height="22"
        viewBox="0 0 24 24"
        width="22"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={d} stroke="#ffffff" strokeWidth="1.2" />
      </svg>
    </div>
  );
}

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
  id: number;
  /** Geometry in fractions of the surface, so it tracks responsive resizes. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Box in CSS px at last commit — what the badge and inspector show. */
  labelX: number;
  labelY: number;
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
  | {
      kind: 'create';
      pointerId: number;
      /** A plain CLICK that started with a selection only deselects. */
      hadSelection: boolean;
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
    }
  | { kind: 'move'; pointerId: number; rectId: number; grabDX: number; grabDY: number }
  | {
      kind: 'resize';
      pointerId: number;
      rectId: number;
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
 * native cursor hands over to the tool's cursor, and the left button behaves
 * like the product's rect tool — drag (or click, for a centered 100×100)
 * creates a rectangle, and MORE of them: every empty-canvas drag adds
 * another. Drag a body to move that rect, drag a handle to resize the
 * selected one; a plain click on empty canvas first deselects, and creates
 * only when nothing was selected. Crossing the tool's edge sprays particles.
 */
export function ToolPlayground(): JSX.Element {
  const boundaryRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLDivElement>(null);
  const draftBadgeRef = useRef<HTMLSpanElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const nextIdRef = useRef(1);
  const nextRectIdRef = useRef(1);
  const lastBurstAtRef = useRef(0);
  const burstTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const [rects, setRects] = useState<readonly RectState[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [bursts, setBursts] = useState<readonly Burst[]>([]);
  const [cursorKind, setCursorKind] = useState<CursorKind>('default');
  /** Flips on the first real pointer move over the canvas — gates the
      cursor's live-shader copy so its WebGL init never lands at page load. */
  const [cursorLive, setCursorLive] = useState(false);

  useEffect(() => {
    const timers = burstTimersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  /** The snapshot iframe next to us in the figure — the REAL editor panels
      live inside it, and the playground drives them (same-origin, static
      document, scripts stripped). */
  const embedFrame = () =>
    boundaryRef.current
      ?.closest('figure')
      ?.querySelector<HTMLIFrameElement>('iframe[data-editor-chrome]') ?? null;

  const embedDocument = () => {
    try {
      return embedFrame()?.contentDocument ?? null;
    } catch {
      return null;
    }
  };

  /** Mirror the rects into the embed's own Layers panel + Inspector — on
      every state change, and again when the iframe (re)loads. */
  useEffect(() => {
    const apply = () => {
      const doc = embedDocument();
      if (doc) syncEditorPanels(doc, rects, selectedId, SHAPE_FILL);
    };
    apply();
    const frame = embedFrame();
    frame?.addEventListener('load', apply);
    return () => frame?.removeEventListener('load', apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rects, selectedId]);

  /** Where the pointer sits in the embed's DESIGN space (the iframe lays out
      unscaled at 1200px wide), for hit-testing the real panels. */
  const panelHit = (event: ReactPointerEvent) => {
    const doc = embedDocument();
    const figure = boundaryRef.current?.getBoundingClientRect();
    if (!doc || !figure || figure.width === 0) return null;
    const scale = figure.width / 1200;
    return panelHitAt(
      doc,
      (event.clientX - figure.left) / scale,
      (event.clientY - figure.top) / scale,
    );
  };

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
    if (!cursorLive) setCursorLive(true);
    cursor.style.opacity = '1';
    // The glyph's own hotspot offset (arrow tip / crosshair centre) is
    // applied per glyph in render; this wrapper rides the raw pointer.
    cursor.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
    // The glyph's VIEWPORT position, for the see-through gradient fill: the
    // masked copy of the gradient strip inside the glyph is repositioned so
    // it stays aligned with the band painted beneath the page.
    cursor.style.setProperty('--cvx', `${event.clientX}px`);
    cursor.style.setProperty('--cvy', `${event.clientY}px`);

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
      else if (target.closest?.('[data-playground-rect]')) kind = 'move';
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

  /** px box → the fractional fields every commit writes. */
  const rectFields = (x: number, y: number, w: number, h: number, bounds: DOMRect) => ({
    x: x / bounds.width,
    y: y / bounds.height,
    w: w / bounds.width,
    h: h / bounds.height,
    labelX: Math.round(x),
    labelY: Math.round(y),
    labelW: Math.round(w),
    labelH: Math.round(h),
  });

  const addRect = (x: number, y: number, w: number, h: number, bounds: DOMRect) => {
    const id = nextRectIdRef.current++;
    setRects((list) => [...list, { id, ...rectFields(x, y, w, h, bounds) }]);
    setSelectedId(id);
  };

  const patchRect = (id: number, patch: Partial<RectState>) => {
    setRects((list) =>
      list.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // The real panels float OVER the canvas (inside the pointer-transparent
    // iframe), so the surface routes their region itself: a layer row click
    // selects that rect; anywhere else on a panel is chrome, not canvas.
    const panel = panelHit(event);
    if (panel) {
      if (panel.kind === 'layer-row') setSelectedId(panel.rectId);
      return;
    }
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
    const rectElement = target.closest?.('[data-playground-rect]') as HTMLElement | null;

    if (rectElement) {
      const id = Number(rectElement.dataset.rectId);
      const hit = rects.find((entry) => entry.id === id);
      if (hit) {
        const px = {
          x: hit.x * bounds.width,
          y: hit.y * bounds.height,
          w: hit.w * bounds.width,
          h: hit.h * bounds.height,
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
            rectId: id,
            axis: handleAxis(handle),
            cursor: RESIZE_CURSOR_BY_HANDLE[handle],
            anchorX,
            anchorY,
            startX: px.x,
            startY: px.y,
            startW: px.w,
            startH: px.h,
          };
        } else {
          gestureRef.current = {
            kind: 'move',
            pointerId: event.pointerId,
            rectId: id,
            grabDX: point.x - px.x,
            grabDY: point.y - px.y,
          };
        }
        setSelectedId(id);
        return;
      }
    }

    // Empty canvas: like the product's rect tool, a drag DRAWS another rect.
    // Deselect right away; whether the gesture also creates is decided at
    // pointerup — a plain click that started with a selection only deselects.
    const hadSelection = selectedId !== null;
    setSelectedId(null);
    gestureRef.current = {
      kind: 'create',
      pointerId: event.pointerId,
      hadSelection,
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

    if (gesture.kind === 'move') {
      const moving = rects.find((entry) => entry.id === gesture.rectId);
      if (!moving) return;
      const w = moving.w * bounds.width;
      const h = moving.h * bounds.height;
      const x = clamp(point.x - gesture.grabDX, 0, bounds.width - w);
      const y = clamp(point.y - gesture.grabDY, 0, bounds.height - h);
      patchRect(gesture.rectId, {
        x: x / bounds.width,
        y: y / bounds.height,
        labelX: Math.round(x),
        labelY: Math.round(y),
      });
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
      patchRect(gesture.rectId, rectFields(x, y, w, h, bounds));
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
      // A plain click that began with a selection has done its job at
      // pointerdown: deselect only, no new shape.
      if (gesture.hadSelection) return;
      // Click creation: a centered 100×100, clamped into the canvas.
      w = Math.min(CLICK_SIZE, bounds.width);
      h = Math.min(CLICK_SIZE, bounds.height);
      x = clamp(gesture.startX - w / 2, 0, bounds.width - w);
      y = clamp(gesture.startY - h / 2, 0, bounds.height - h);
    }
    addRect(x, y, w, h, bounds);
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
           width — the figure's measured `--embed-scale` (width ÷ 1200)
           carries that into screen px on every browser. */
        borderRadius: 'calc(var(--embed-scale, 1) * 12px)',
      }}
    >
      {/* The empty-canvas watermark, exactly as the product draws it — only
          while the canvas IS empty; the first rect replaces it as content. */}
      {rects.length === 0 ? (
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
      ) : null}
      {rects.map((entry) => (
        <div
          className="absolute"
          data-playground-rect=""
          data-rect-id={entry.id}
          key={entry.id}
          style={{
            left: `${entry.x * 100}%`,
            top: `${entry.y * 100}%`,
            width: `${entry.w * 100}%`,
            height: `${entry.h * 100}%`,
            backgroundColor: SHAPE_FILL,
          }}
        >
          {entry.id === selectedId ? (
            <>
              {selectionChrome}
              {sizeBadge(`${entry.labelW} × ${entry.labelH}`)}
            </>
          ) : null}
        </div>
      ))}

      {/* The live rect while a new one is being drawn — driven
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
          // The tool arrow; tip on the pointer.
          <GradientGlyph hotspot={{ x: 5, y: 2 }} live={cursorLive} shape="arrow" />
        ) : cursorKind === 'move' ? (
          // Four-way move glyph, centred on the pointer.
          <GradientGlyph hotspot={{ x: 11, y: 11 }} live={cursorLive} shape="move" />
        ) : (
          // Double-ended resize arrow, turned to its handle's direction.
          <GradientGlyph
            hotspot={{ x: 11, y: 11 }}
            live={cursorLive}
            rotation={RESIZE_CURSOR_ROTATION[cursorKind]}
            shape="resize"
          />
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
